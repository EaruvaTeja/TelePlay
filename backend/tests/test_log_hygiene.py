"""U1.1.7 — no login code, guest PIN or token ever reaches the logs.

The test drives a full login run through the real routes (wrong and right family codes, wrong
and right guest PIN, refresh, logout-all) and then scans everything the process logged: every
log record (message, args and exception text) and anything written to stdout or stderr.

Constant-time note: the guest PIN is compared with hmac.compare_digest (app/auth.py verify_pin).
The family code is consumed by one atomic database DELETE ... WHERE code = ?, so there is no
Python-side comparison to make constant-time. This is recorded in docs/v2/PROGRESS.md.

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.7-01 (and the scanner sanity check -02).
"""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.auth as auth_module
from app import database, ratelimit
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, GuestCredential, LoginCode, User

ADMIN_TG_ID = 555000777
GOOD_CODE = "24681357"
WRONG_CODE = "90807060"
GUEST_PIN = "482913"
WRONG_PIN = "000111"


def _now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


@pytest.fixture(autouse=True)
def _fresh_state():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()


@pytest.fixture
def env(monkeypatch, tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'logs.db'}", poolclass=NullPool)
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def seed():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(FamilyMember(telegram_id=ADMIN_TG_ID, is_owner=True, active=True))
            db.add(User(telegram_id=ADMIN_TG_ID, role="admin", auth_version=0))
            db.add(
                LoginCode(
                    code=GOOD_CODE,
                    telegram_id=ADMIN_TG_ID,
                    expires_at=_now_naive() + timedelta(minutes=5),
                )
            )
            db.add(
                GuestCredential(
                    id=1,
                    pin_hash=auth_module.hash_pin(GUEST_PIN),
                    expires_at=_now_naive() + timedelta(days=1),
                    version=0,
                )
            )
            await db.commit()

    asyncio.run(seed())
    monkeypatch.setattr(database, "async_session", sessions)
    monkeypatch.setattr(auth_module, "async_session", sessions)

    async def override_get_db():
        async with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    auth_module.invalidate_guest_cache()
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)
        auth_module.invalidate_guest_cache()
        asyncio.run(engine.dispose())


def _everything_logged(caplog, capsys) -> str:
    """All text the process emitted: log messages, args, exception text, stdout and stderr."""
    parts: list[str] = []
    for rec in caplog.records:
        parts.append(rec.getMessage())
        parts.append(repr(rec.args))
        parts.append(rec.name)
        if rec.exc_info:
            import traceback

            parts.append("".join(traceback.format_exception(*rec.exc_info)))
    captured = capsys.readouterr()
    parts.extend([captured.out, captured.err])
    return "\n".join(parts)


def test_t_u1_1_7_01_full_login_run_leaks_no_code_pin_or_token(env, caplog, capsys):
    caplog.set_level(logging.DEBUG)
    secrets: list[str] = [GOOD_CODE, WRONG_CODE, GUEST_PIN, WRONG_PIN]

    # Failed attempts first: these are where careless logging usually leaks values.
    assert env.post("/api/auth/verify-code", json={"code": WRONG_CODE}).status_code == 400
    assert env.post("/api/auth/guest/login", json={"pin": WRONG_PIN}).status_code == 401

    # Successful family login, then the token-bearing routes.
    login = env.post("/api/auth/verify-code", json={"code": GOOD_CODE})
    assert login.status_code == 200, login.text
    body = login.json()
    access = body["access_token"]
    refresh = body["refresh_token"]
    secrets += [access, refresh]

    assert env.get("/api/auth/me", headers={"Authorization": f"Bearer {access}"}).status_code == 200
    refreshed = env.post("/api/auth/refresh", json={"refresh_token": refresh})
    assert refreshed.status_code == 200, refreshed.text
    secrets.append(refreshed.json()["access_token"])
    assert env.post(
        "/api/auth/logout-all", headers={"Authorization": f"Bearer {access}"}
    ).status_code in (200, 204)

    # Guest login with the right PIN (its token is a secret too).
    guest = env.post("/api/auth/guest/login", json={"pin": GUEST_PIN})
    assert guest.status_code == 200, guest.text
    secrets.append(guest.json()["access_token"])

    emitted = _everything_logged(caplog, capsys)
    leaked = [s for s in secrets if s and s in emitted]
    assert not leaked, f"{len(leaked)} secret value(s) found in logs or output"


def test_t_u1_1_7_02_scanner_detects_a_leaked_code(caplog, capsys):
    """Guard against a scanner that always passes: a deliberately leaked value must be found."""
    caplog.set_level(logging.DEBUG)
    logging.getLogger("hearth.test").warning("canary code %s", GOOD_CODE)
    assert GOOD_CODE in _everything_logged(caplog, capsys)

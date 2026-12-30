"""U1.3.6 — login verification cost: database round trips per sign-in.

Neon is a remote database on the VPS path, so each statement costs a network round trip.
- T-U1.3.6-01: a steady-state family sign-in runs at most 4 statements and 2 commits.
- T-U1.3.6-02: a steady-state guest sign-in runs at most 2 statements and no commit (guard).
- T-U1.3.6-03: expired refresh sessions are removed by the periodic purge (for every account), not
  on each sign-in, and an expired session is still refused by /auth/refresh.
- T-U1.3.6-04: a membership that is missing or inactive is still refused.
"""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.auth as auth_module
import app.routers.auth as auth_router
from app import database, ratelimit
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, GuestCredential, LoginCode, RefreshToken, User

ADMIN = 555000444
OTHER = 555000999
PIN = "135790"


def _now(minutes: int = 0) -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=minutes)


@pytest.fixture
def env(monkeypatch, tmp_path):
    ratelimit.reset_all()
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'budget.db'}", poolclass=NullPool)
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    statements: list[str] = []
    commits: list[int] = []
    event.listen(engine.sync_engine, "before_cursor_execute", lambda *a: statements.append(a[2].split()[0]))
    event.listen(engine.sync_engine, "commit", lambda conn: commits.append(1))

    async def seed():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(FamilyMember(telegram_id=ADMIN, is_owner=True, active=True))
            db.add(User(telegram_id=ADMIN, role="admin", auth_version=0))
            db.add(GuestCredential(id=1, pin_hash=auth_module.hash_pin(PIN), expires_at=_now(1440), version=0))
            await db.commit()

    asyncio.run(seed())
    monkeypatch.setattr(database, "async_session", sessions)
    monkeypatch.setattr(auth_module, "async_session", sessions)

    async def override_get_db():
        async with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    auth_module.invalidate_guest_cache()
    # None means the purge is due now (see app/routers/auth.py; 0.0 wrongly skipped it on a host up < 5 min)
    monkeypatch.setattr(auth_router, "_last_purge", None)
    try:
        yield TestClient(app), sessions, statements, commits, monkeypatch
    finally:
        app.dependency_overrides.pop(get_db, None)
        auth_module.invalidate_guest_cache()
        asyncio.run(engine.dispose())


def _issue_code(sessions, code: str, telegram_id: int = ADMIN) -> None:
    async def go():
        async with sessions() as db:
            db.add(LoginCode(code=code, telegram_id=telegram_id, expires_at=_now(5)))
            await db.commit()

    asyncio.run(go())


def test_u136_01_family_sign_in_steady_state_budget(env):
    client, sessions, statements, commits, _ = env
    _issue_code(sessions, "12121212")
    assert client.post("/api/auth/verify-code", json={"code": "12121212"}).status_code == 200
    _issue_code(sessions, "34343434")
    statements.clear()
    commits.clear()
    res = client.post("/api/auth/verify-code", json={"code": "34343434"})
    assert res.status_code == 200, res.text
    # The membership lock and subsequent user lookup need separate snapshots in PostgreSQL.
    assert len(statements) <= 4, statements
    assert len(commits) == 2


def test_u136_02_guest_sign_in_steady_state_budget(env):
    client, _, statements, commits, _ = env
    assert client.post("/api/auth/guest/login", json={"pin": PIN}).status_code == 200
    statements.clear()
    commits.clear()
    assert client.post("/api/auth/guest/login", json={"pin": PIN}).status_code == 200
    assert len(statements) <= 2, statements
    assert len(commits) == 0


def test_u136_03_expired_sessions_purged_periodically_and_still_refused(env):
    client, sessions, _, _, _ = env

    async def seed_expired():
        async with sessions() as db:
            db.add(RefreshToken(jti="expired-admin", telegram_id=ADMIN, expires_at=_now(-60)))
            db.add(RefreshToken(jti="expired-other", telegram_id=OTHER, expires_at=_now(-60)))
            await db.commit()

    asyncio.run(seed_expired())
    _issue_code(sessions, "56565656")
    assert client.post("/api/auth/verify-code", json={"code": "56565656"}).status_code == 200

    async def remaining():
        async with sessions() as db:
            rows = (await db.execute(select(RefreshToken.jti).where(RefreshToken.jti.like("expired-%")))).scalars().all()
            return sorted(rows)

    # The periodic purge removes expired sessions of every account, not only the signing-in account.
    assert asyncio.run(remaining()) == []

    # An expired session is still refused, whether or not the row has been purged yet.
    from app.auth import create_refresh_token

    token = create_refresh_token(ADMIN, version=0, jti="expired-admin", device_id=None)
    res = client.post("/api/auth/refresh", json={"refresh_token": token})
    assert res.status_code == 401
    assert res.json()["detail"]["code"] == "REFRESH_INVALID"


def test_u136_04_missing_or_inactive_membership_is_refused(env):
    client, sessions, _, _, _ = env
    _issue_code(sessions, "78787878", telegram_id=OTHER)  # not a member at all
    res = client.post("/api/auth/verify-code", json={"code": "78787878"})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "INVALID_CODE"


    async def deactivate():
        async with sessions() as db:
            member = await db.get(FamilyMember, 1)
            member.active = False
            await db.commit()

    asyncio.run(deactivate())
    _issue_code(sessions, "89898989")
    res = client.post("/api/auth/verify-code", json={"code": "89898989"})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "INVALID_CODE"


@pytest.mark.parametrize("membership_missing", [False, True])
def test_family_credentials_require_active_membership(env, membership_missing):
    client, sessions, _, _, _ = env
    _issue_code(sessions, "45454545")
    login = client.post("/api/auth/verify-code", json={"code": "45454545"})
    assert login.status_code == 200
    tokens = login.json()
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    refresh = {"refresh_token": tokens["refresh_token"]}
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert client.post("/api/auth/refresh", json=refresh).status_code == 200

    async def change_membership():
        async with sessions() as db:
            member = (await db.execute(select(FamilyMember).where(FamilyMember.telegram_id == ADMIN))).scalar_one()
            if membership_missing:
                await db.delete(member)
            else:
                member.active = False
            # Leave the user role, version and refresh session unchanged.
            await db.commit()

    asyncio.run(change_membership())
    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 401
    assert me.json()["detail"]["code"] == "SESSION_REVOKED"
    renewed = client.post("/api/auth/refresh", json=refresh)
    assert renewed.status_code == 401
    assert renewed.json()["detail"]["code"] == "REFRESH_INVALID"

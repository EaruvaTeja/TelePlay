"""U1.1.6 — /auth/* never hangs and never leaks internals.

Every /api/auth/* request has an overall budget (AUTH_REQUEST_TIMEOUT_SECONDS, default 10). When
the budget runs out, or the database is down, the response is 503 SERVICE_UNAVAILABLE in the
documented error shape. Internal error text never reaches the body.

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.6-01 to T-U1.1.6-04.
"""

import asyncio
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.auth as auth_module
from app import database, ratelimit, telegram
from app.config import get_settings, reset_settings_cache
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, LoginCode, User

ADMIN_TG_ID = 555000555
GOOD_CODE = "98989898"
BUDGET = 1  # seconds, shortened for the test
SERVICE_MESSAGE = "Service is temporarily unavailable. Please try again in a moment."


@pytest.fixture(autouse=True)
def _fresh_state():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()


@pytest.fixture
def env(monkeypatch, tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'timeouts.db'}", poolclass=NullPool)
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
                    expires_at=datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=5),
                )
            )
            await db.commit()

    asyncio.run(seed())
    monkeypatch.setattr(database, "async_session", sessions)
    monkeypatch.setattr(auth_module, "async_session", sessions)
    # The budget comes from the environment, so the tests run quickly without changing the default.
    monkeypatch.setenv("AUTH_REQUEST_TIMEOUT_SECONDS", str(BUDGET))
    reset_settings_cache()

    async def override_get_db():
        async with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    try:
        yield sessions
    finally:
        app.dependency_overrides.pop(get_db, None)
        asyncio.run(engine.dispose())
        monkeypatch.undo()  # restore the environment before rebuilding the cached settings
        reset_settings_cache()


def _hanging_db(seconds: float):
    async def hang():
        await asyncio.sleep(seconds)
        yield  # pragma: no cover

    return hang


# ─── T-U1.1.6-01 ─────────────────────────────────────────────────────────────

def test_t_u1_1_6_01_database_down_returns_503_fast_without_internals(env):
    async def broken_db():
        raise OperationalError("SELECT 1", {}, Exception("connect to db-internal.example:5432 refused"))
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = broken_db
    client = TestClient(app, raise_server_exceptions=False)
    started = time.monotonic()
    res = client.post("/api/auth/verify-code", json={"code": GOOD_CODE}, headers={"X-Device-Id": "dev-db-down-01"})
    elapsed = time.monotonic() - started

    assert res.status_code == 503
    assert res.json() == {"detail": {"code": "SERVICE_UNAVAILABLE", "message": SERVICE_MESSAGE}}
    assert elapsed < 10
    assert "db-internal" not in res.text


# ─── T-U1.1.6-02 ─────────────────────────────────────────────────────────────

def test_t_u1_1_6_02_hanging_database_is_cut_off_at_the_budget(env):
    app.dependency_overrides[get_db] = _hanging_db(seconds=5)
    client = TestClient(app, raise_server_exceptions=False)
    started = time.monotonic()
    res = client.post("/api/auth/verify-code", json={"code": GOOD_CODE}, headers={"X-Device-Id": "dev-hang-db-01"})
    elapsed = time.monotonic() - started

    assert res.status_code == 503, res.text
    assert res.json() == {"detail": {"code": "SERVICE_UNAVAILABLE", "message": SERVICE_MESSAGE}}
    assert elapsed < BUDGET + 2, f"request hung for {elapsed:.1f}s with a {BUDGET}s budget"


# ─── T-U1.1.6-03 ─────────────────────────────────────────────────────────────

def test_t_u1_1_6_03_hanging_telegram_call_on_bot_info_is_cut_off(env, monkeypatch):
    class HangingBot:
        async def get_me(self):
            await asyncio.sleep(5)

    monkeypatch.setattr(telegram, "tg_client", HangingBot(), raising=False)
    client = TestClient(app, raise_server_exceptions=False)
    started = time.monotonic()
    res = client.get("/api/auth/bot/info")
    elapsed = time.monotonic() - started

    assert res.status_code == 503, res.text
    assert res.json()["detail"]["code"] == "SERVICE_UNAVAILABLE"
    assert elapsed < BUDGET + 2, f"bot/info hung for {elapsed:.1f}s with a {BUDGET}s budget"


# ─── T-U1.1.6-04 ─────────────────────────────────────────────────────────────

def test_t_u1_1_6_04_unexpected_error_leaks_no_internals(env):
    async def exploding_db():
        raise RuntimeError("secret path /opt/hearth/app/internal-token-xyz")
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = exploding_db
    client = TestClient(app, raise_server_exceptions=False)
    res = client.post("/api/auth/verify-code", json={"code": GOOD_CODE}, headers={"X-Device-Id": "dev-boom-0001"})

    assert res.status_code == 500
    assert "internal-token-xyz" not in res.text
    assert "/opt/hearth" not in res.text


def test_timeout_budget_defaults_to_ten_seconds():
    assert get_settings().auth_request_timeout_seconds == 10


# ─── T-U1.1.6-05 ─────────────────────────────────────────────────────────────

def test_t_u1_1_6_05_budget_503_keeps_cors_headers_for_the_web_client(env):
    """A browser shows the message only if the 503 carries the CORS header."""
    app.dependency_overrides[get_db] = _hanging_db(seconds=5)
    client = TestClient(app, raise_server_exceptions=False)
    res = client.post(
        "/api/auth/verify-code",
        json={"code": GOOD_CODE},
        headers={"X-Device-Id": "dev-cors-503-01", "Origin": "http://localhost:3000"},
    )
    assert res.status_code == 503
    assert res.headers.get("access-control-allow-origin") == "http://localhost:3000"

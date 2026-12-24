"""U1.1.5 — one documented error shape with stable codes for the auth surface.

Every error on the auth surface returns:   {"detail": {"code": "<STABLE_CODE>", "message": "<text>"}}
(429 also carries retry_after_seconds, 409 DEVICE_LIMIT carries its active list; both keep their
own fields). The frontend shows `message`, so the user-facing text is unchanged.

The codes below are the contract. Changing a code is a breaking change; add a code, do not rename.
Documented in docs/v2/ERROR_CODES.md. Test IDs: T-U1.1.5-01 (docs/v2/TEST_PLAN.md section 5.1).
"""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.auth as auth_module
from app import database, ratelimit
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, GuestCredential, LoginCode, User

ADMIN_TG_ID = 555000444
GOOD_CODE = "12121212"
WRONG_CODE = "00000000"
GUEST_PIN = "135790"

@pytest.fixture(autouse=True)
def _fresh_state():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()

@pytest.fixture
def env(monkeypatch, tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'errors.db'}", poolclass=NullPool)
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
            db.add(
                GuestCredential(
                    id=1,
                    pin_hash=auth_module.hash_pin(GUEST_PIN),
                    expires_at=datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1),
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
        yield TestClient(app), sessions
    finally:
        app.dependency_overrides.pop(get_db, None)
        auth_module.invalidate_guest_cache()
        asyncio.run(engine.dispose())

def _assert_shape(res, status: int, code: str, message: str) -> dict:
    assert res.status_code == status, res.text
    body = res.json()
    assert set(body) == {"detail"}, f"error body must be {{'detail': {{...}}}}, got {body}"
    assert body["detail"]["code"] == code
    assert body["detail"]["message"] == message
    return body["detail"]

def _set_guest(sessions, *, pin_hash, version=0):
    async def go():
        async with sessions() as db:
            cred = await db.get(GuestCredential, 1)
            cred.pin_hash = pin_hash
            cred.version = version
            await db.commit()

    asyncio.run(go())
    auth_module.invalidate_guest_cache()

def _guest_token(client) -> str:
    res = client.post("/api/auth/guest/login", json={"pin": GUEST_PIN})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]

def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}

# ─── T-U1.1.5-01: one case per documented code ───────────────────────────────

def test_invalid_code(env):
    client, _ = env
    res = client.post("/api/auth/verify-code", json={"code": WRONG_CODE}, headers={"X-Device-Id": "dev-invalid-01"})
    _assert_shape(res, 400, "INVALID_CODE", "Invalid or expired code")

def test_guest_disabled(env):
    client, sessions = env
    _set_guest(sessions, pin_hash=None)
    res = client.post("/api/auth/guest/login", json={"pin": GUEST_PIN})
    _assert_shape(res, 401, "GUEST_DISABLED", "Guest access is currently off")

def test_wrong_pin(env):
    client, _ = env
    res = client.post("/api/auth/guest/login", json={"pin": "000001"})
    _assert_shape(res, 401, "WRONG_PIN", "Wrong PIN")

def test_rate_limited_keeps_retry_fields(env):
    client, _ = env
    for _ in range(5):
        client.post("/api/auth/verify-code", json={"code": WRONG_CODE}, headers={"X-Device-Id": "dev-rate-0001"})
    res = client.post("/api/auth/verify-code", json={"code": WRONG_CODE}, headers={"X-Device-Id": "dev-rate-0001"})
    detail = _assert_shape(res, 429, "RATE_LIMITED", res.json()["detail"]["message"])
    assert detail["retry_after_seconds"] >= 1
    assert int(res.headers["Retry-After"]) == detail["retry_after_seconds"]

def test_service_unavailable_when_database_is_down(env):
    client, _ = env

    async def broken_db():
        raise OperationalError("SELECT 1", {}, Exception("database down"))
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = broken_db
    res = client.get("/api/auth/me", headers=_bearer("x" * 20))
    _assert_shape(
        res,
        503,
        "SERVICE_UNAVAILABLE",
        "Service is temporarily unavailable. Please try again in a moment.",
    )

def test_token_missing(env):
    client, _ = env
    _assert_shape(client.get("/api/auth/me"), 401, "TOKEN_MISSING", "Missing authentication token")

def test_token_invalid(env):
    client, _ = env
    _assert_shape(
        client.get("/api/auth/me", headers=_bearer("not-a-real-token")),
        401,
        "TOKEN_INVALID",
        "Invalid or expired token",
    )

def test_refresh_invalid(env):
    client, _ = env
    _assert_shape(
        client.post("/api/auth/refresh", json={"refresh_token": "a-well-formed-but-unsigned-token"}),
        401,
        "REFRESH_INVALID",
        "Invalid refresh token",
    )

def test_validation_failed_reports_fields_not_values(env):
    client, _ = env
    res = client.post("/api/auth/verify-code", json={"code": "123"}, headers={"X-Device-Id": "dev-valid-0001"})
    detail = _assert_shape(res, 422, "VALIDATION_FAILED", "That value was rejected. Check it and try again.")
    assert detail["fields"] and detail["fields"][0]["field"] == "code"
    assert "123" not in res.text, "the submitted value must not be echoed back"

def test_session_revoked_after_logout_all(env):
    client, _ = env
    family = client.post("/api/auth/verify-code", json={"code": GOOD_CODE}, headers={"X-Device-Id": "dev-revoke-01"})
    assert family.status_code == 200, family.text
    token = family.json()["access_token"]
    assert client.post("/api/auth/logout-all", headers=_bearer(token)).status_code == 200
    _assert_shape(client.get("/api/auth/me", headers=_bearer(token)), 401, "SESSION_REVOKED", "Session has been invalidated")

def test_guest_ended_when_the_credential_version_changes(env):
    client, sessions = env
    token = _guest_token(client)
    _set_guest(sessions, pin_hash=auth_module.hash_pin(GUEST_PIN), version=1)  # owner ran /guest off then /guest
    _assert_shape(client.get("/api/auth/me", headers=_bearer(token)), 401, "GUEST_ENDED", "Guest access has ended")

def test_admin_required_for_guest_writes(env):
    client, _ = env
    token = _guest_token(client)
    _assert_shape(
        client.post("/api/auth/logout-all", headers=_bearer(token)),
        403,
        "ADMIN_REQUIRED",
        "Guests cannot modify the library",
    )

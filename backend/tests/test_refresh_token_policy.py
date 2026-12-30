"""U1.1.3 — refresh token policy (decision O-4 option b: reuse-safe logout).

Rules tested:
  * a refresh token works only while it is unexpired AND has a stored, unrevoked session row;
  * /auth/logout revokes the refresh tokens of THIS device only (other devices keep working);
  * a refreshed token stays bound to the device it was issued to;
  * /auth/logout-all revokes every refresh token of the account;
  * no rotation in V2 (old refresh tokens stay valid until logout or expiry); rotation with
    reuse detection is planned for V2.1 (O-4).

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.3-01 to T-U1.1.3-06.
"""

import asyncio
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.auth as auth_module
from app import database, ratelimit
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, LoginCode, User

ADMIN_TG_ID = 555000333
CODE_D1 = "11112222"   # device D
CODE_E1 = "33334444"   # device E
CODE_D2 = "55556666"   # device D, second login
CODE_D3 = "77778888"   # device D, third login
DEVICE_D = "device-delta-0001"
DEVICE_E = "device-echo-00002"


@pytest.fixture(autouse=True)
def _fresh_buckets():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()


@pytest.fixture
def token_db(monkeypatch, tmp_path):
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{tmp_path / 'refresh-policy.db'}",
        poolclass=NullPool,
    )
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def seed():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(FamilyMember(telegram_id=ADMIN_TG_ID, is_owner=True, active=True))
            db.add(User(telegram_id=ADMIN_TG_ID, role="admin", auth_version=0))
            expires = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=10)
            for code in (CODE_D1, CODE_E1, CODE_D2, CODE_D3):
                db.add(LoginCode(code=code, telegram_id=ADMIN_TG_ID, expires_at=expires))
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


def _login(client: TestClient, code: str, device: str) -> dict:
    res = client.post("/api/auth/verify-code", json={"code": code}, headers={"X-Device-Id": device})
    assert res.status_code == 200, res.text
    return res.json()


def _refresh(client: TestClient, refresh_token: str):
    return client.post("/api/auth/refresh", json={"refresh_token": refresh_token})


def _logout(client: TestClient, access_token: str, device: str):
    return client.post(
        "/api/auth/logout",
        headers={"Authorization": f"Bearer {access_token}", "X-Device-Id": device},
    )


# ─── T-U1.1.3-01 ─────────────────────────────────────────────────────────────

def test_t_u1_1_3_01_refresh_token_expiry(token_db):
    client = token_db
    fresh = _login(client, CODE_D1, DEVICE_D)
    assert _refresh(client, fresh["refresh_token"]).status_code == 200  # positive control

    now = int(time.time())
    expired = auth_module._encode({
        "sub": str(ADMIN_TG_ID),
        "type": auth_module.TOKEN_TYPE_REFRESH,
        "ver": 0,
        "jti": "expired-token-jti",
        "did": DEVICE_D,
        "iat": now - 3600,
        "exp": now - 60,
    })
    assert _refresh(client, expired).status_code == 401


# ─── T-U1.1.3-02 ─────────────────────────────────────────────────────────────

def test_t_u1_1_3_02_refresh_token_is_dead_after_its_device_logs_out(token_db):
    client = token_db
    session = _login(client, CODE_D1, DEVICE_D)
    old_refresh = session["refresh_token"]
    assert _refresh(client, old_refresh).status_code == 200

    assert _logout(client, session["access_token"], DEVICE_D).status_code == 204

    assert _refresh(client, old_refresh).status_code == 401, "refresh token must not survive logout"


# ─── T-U1.1.3-03 ─────────────────────────────────────────────────────────────

def test_t_u1_1_3_03_logout_leaves_other_devices_signed_in(token_db):
    client = token_db
    phone = _login(client, CODE_D1, DEVICE_D)
    tv = _login(client, CODE_E1, DEVICE_E)

    assert _logout(client, phone["access_token"], DEVICE_D).status_code == 204

    assert _refresh(client, tv["refresh_token"]).status_code == 200, "other device was signed out"


# ─── T-U1.1.3-04 ─────────────────────────────────────────────────────────────

def test_t_u1_1_3_04_refreshed_token_stays_bound_to_the_device(token_db):
    client = token_db
    session = _login(client, CODE_D1, DEVICE_D)
    refreshed = _refresh(client, session["refresh_token"])
    assert refreshed.status_code == 200
    second = refreshed.json()["refresh_token"]

    assert _logout(client, session["access_token"], DEVICE_D).status_code == 204

    assert _refresh(client, second).status_code == 401, "refreshed token escaped the logout"


# ─── T-U1.1.3-05 ─────────────────────────────────────────────────────────────

def test_t_u1_1_3_05_signed_token_without_a_stored_session_is_rejected(token_db):
    """Fail closed: a validly signed refresh token with no session row (for example one
    issued before this table existed) cannot be used. Those users sign in once again."""
    client = token_db
    now = int(time.time())
    orphan = auth_module._encode({
        "sub": str(ADMIN_TG_ID),
        "type": auth_module.TOKEN_TYPE_REFRESH,
        "ver": 0,
        "jti": "never-stored-jti",
        "did": DEVICE_D,
        "iat": now,
        "exp": now + 3600,
    })
    assert _refresh(client, orphan).status_code == 401


# ─── T-U1.1.3-06 ─────────────────────────────────────────────────────────────

def test_t_u1_1_3_06_logout_all_revokes_every_refresh_token_of_the_account(token_db):
    client = token_db
    admin_d = _login(client, CODE_D1, DEVICE_D)
    admin_e = _login(client, CODE_E1, DEVICE_E)

    res = client.post("/api/auth/logout-all", headers={"Authorization": f"Bearer {admin_d['access_token']}"})
    assert res.status_code == 200, res.text

    assert _refresh(client, admin_d["refresh_token"]).status_code == 401
    assert _refresh(client, admin_e["refresh_token"]).status_code == 401


def test_t_u1_1_3_07_logout_with_expired_access_requires_matching_refresh_device(token_db):
    client = token_db
    phone = _login(client, CODE_D1, DEVICE_D)
    tv = _login(client, CODE_E1, DEVICE_E)
    renewed = _refresh(client, phone["refresh_token"])
    assert renewed.status_code == 200
    expired_access = auth_module.create_access_token(ADMIN_TG_ID, role="admin")
    claims = auth_module.verify_token_payload(expired_access)
    claims["exp"] = int(time.time()) - 60
    headers = {"Authorization": f"Bearer {auth_module._encode(claims)}"}

    assert client.post("/api/auth/logout", headers={**headers, "X-Device-Id": DEVICE_D}).status_code == 401
    body = {"refresh_token": phone["refresh_token"]}
    assert client.post(
        "/api/auth/logout", headers={**headers, "X-Device-Id": DEVICE_E}, json=body,
    ).status_code == 401
    assert _refresh(client, phone["refresh_token"]).status_code == 200

    assert client.post(
        "/api/auth/logout", headers={**headers, "X-Device-Id": DEVICE_D}, json=body,
    ).status_code == 204
    assert _refresh(client, phone["refresh_token"]).status_code == 401
    assert _refresh(client, renewed.json()["refresh_token"]).status_code == 401
    assert _refresh(client, tv["refresh_token"]).status_code == 200

"""U1.1.1 — guest `logout-all` must not sign out other guests (bug B-1).

Every guest shares one User row (telegram_id -1). Before the fix, a guest calling
POST /api/auth/logout-all bumped that shared row's auth_version and stopped its playback,
which invalidated every other guest's token. Guests are view-only (`O-…` / `B-1`), so the
endpoint is admin-only: a guest gets 403 and nothing changes.

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.1-01, T-U1.1.1-02.
"""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.auth as auth_module
from app import database
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, GuestCredential, LoginCode, User
from app.playback import PlaybackLimiter
from app.routers import auth as auth_router

GUEST_PIN = "246810"
FAMILY_CODE = "13579246"
ADMIN_TG_ID = 555000111


@pytest.fixture
def auth_client(monkeypatch, tmp_path):
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{tmp_path / 'guest-logout.db'}",
        poolclass=NullPool,
    )
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def seed():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(FamilyMember(telegram_id=ADMIN_TG_ID, is_owner=True, active=True))
            db.add(User(telegram_id=ADMIN_TG_ID, role="admin", auth_version=0))
            db.add(
                LoginCode(
                    code=FAMILY_CODE,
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
    monkeypatch.setattr(auth_router, "limiter", PlaybackLimiter(max_devices=5))
    auth_module.invalidate_guest_cache()

    client = TestClient(app)
    try:
        yield client
    finally:
        client.close()
        auth_module.invalidate_guest_cache()
        app.dependency_overrides.pop(get_db, None)
        asyncio.run(engine.dispose())


def _guest_token(client: TestClient, device: str) -> str:
    res = client.post(
        "/api/auth/guest/login",
        json={"pin": GUEST_PIN},
        headers={"X-Device-ID": device},
    )
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def _me(client: TestClient, token: str) -> int:
    return client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code


def test_t_u1_1_1_01_guest_cannot_sign_out_other_guests(auth_client):
    guest_a = _guest_token(auth_client, "guest-device-a")
    guest_b = _guest_token(auth_client, "guest-device-b")
    assert _me(auth_client, guest_a) == 200
    assert _me(auth_client, guest_b) == 200

    res = auth_client.post(
        "/api/auth/logout-all",
        headers={"Authorization": f"Bearer {guest_a}"},
    )

    assert res.status_code == 403, res.text
    assert _me(auth_client, guest_b) == 200, "guest B was signed out by guest A"
    assert _me(auth_client, guest_a) == 200, "guest A's own token should be unchanged"


def test_t_u1_1_1_02_admin_logout_all_leaves_guests_signed_in(auth_client):
    guest = _guest_token(auth_client, "guest-device-c")

    family = auth_client.post("/api/auth/verify-code", json={"code": FAMILY_CODE})
    assert family.status_code == 200, family.text
    admin_token = family.json()["access_token"]

    res = auth_client.post(
        "/api/auth/logout-all",
        headers={"Authorization": f"Bearer {admin_token}"},
    )

    assert res.status_code == 200, res.text
    assert _me(auth_client, guest) == 200, "admin logout-all must not sign out guests"
    assert _me(auth_client, admin_token) == 401, "admin's own tokens should be revoked"

"""U1.1.2 — login rate limits: device and IP buckets, reset on success, window reset.

Documented limits (README, docs/v2/PLAN.md U1.1.2, bug B-10):
  * 5 family-code attempts per device (X-Device-Id) per hour;
  * a per-IP ceiling of max(device_limit * 4, 20) = 20 per hour, so rotating device ids
    from one address does not multiply attempts;
  * a successful login clears the device and IP buckets;
  * buckets are sliding windows: attempts older than the window stop counting.
Lockout policy (decided in U1.1.2): no permanent account lock, only device and IP windows.

Test IDs (docs/v2/TEST_PLAN.md section 5.1): T-U1.1.2-01 to T-U1.1.2-05.
"""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app import database, ratelimit
from app.database import get_db
from app.main import app
from app.models import Base, FamilyMember, LoginCode, User

ADMIN_TG_ID = 555000222
WRONG_CODE = "00000000"
GOOD_CODE = "24681357"
PROXY_PEER = ("127.0.0.1", 40000)     # Caddy on the same host (trusted local proxy)


@pytest.fixture(autouse=True)
def _fresh_buckets():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()


@pytest.fixture
def login_db(monkeypatch, tmp_path):
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{tmp_path / 'rate-limits.db'}",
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
                    code=GOOD_CODE,
                    telegram_id=ADMIN_TG_ID,
                    expires_at=datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=5),
                )
            )
            await db.commit()

    asyncio.run(seed())
    monkeypatch.setattr(database, "async_session", sessions)

    async def override_get_db():
        async with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    try:
        yield
    finally:
        app.dependency_overrides.pop(get_db, None)
        asyncio.run(engine.dispose())


class _PeerApp:
    """ASGI wrapper that sets the TCP peer address (this Starlette TestClient has no
    `client=` argument). Only used to choose which address the request appears to come from."""

    def __init__(self, peer: tuple[str, int], inner=None) -> None:
        self.peer = peer
        self.inner = inner if inner is not None else app

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket"):
            scope = {**scope, "client": self.peer}
        await self.inner(scope, receive, send)


def _client(peer=PROXY_PEER) -> TestClient:
    return TestClient(_PeerApp(peer))


def _verify(client: TestClient, code: str, device: str, **headers):
    return client.post(
        "/api/auth/verify-code",
        json={"code": code},
        headers={"X-Device-Id": device, **headers},
    )


# ─── T-U1.1.2-01 ─────────────────────────────────────────────────────────────

def test_t_u1_1_2_01_five_wrong_codes_then_429_with_retry_after(login_db):
    client = _client()
    for _ in range(5):
        assert _verify(client, WRONG_CODE, "device-alpha-01").status_code == 400

    blocked = _verify(client, WRONG_CODE, "device-alpha-01")
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0
    assert blocked.json()["detail"]["code"] == "RATE_LIMITED"


# ─── T-U1.1.2-02 ─────────────────────────────────────────────────────────────

def test_t_u1_1_2_02_device_id_rotation_hits_the_ip_ceiling(login_db):
    client = _client()
    ip_limit = ratelimit.stats()["ip_limit"]
    assert ip_limit == 20

    for n in range(ip_limit):
        res = _verify(client, WRONG_CODE, f"rotating-device-{n:03d}")
        assert res.status_code == 400, f"attempt {n + 1} should be allowed"

    blocked = _verify(client, WRONG_CODE, "rotating-device-fresh")
    assert blocked.status_code == 429, "fresh device ids must not multiply the IP budget"

    other_household = _client(peer=("8.8.4.4", 40000))
    assert _verify(other_household, WRONG_CODE, "other-network-01").status_code == 400


# ─── T-U1.1.2-03 ─────────────────────────────────────────────────────────────

def test_t_u1_1_2_03_success_resets_the_device_bucket(login_db):
    client = _client()
    device = "device-bravo-03"
    for _ in range(4):
        assert _verify(client, WRONG_CODE, device).status_code == 400

    ok = _verify(client, GOOD_CODE, device)
    assert ok.status_code == 200, ok.text

    # Full budget is back: five more wrong attempts are allowed, the sixth is not.
    for _ in range(5):
        assert _verify(client, WRONG_CODE, device).status_code == 400
    assert _verify(client, WRONG_CODE, device).status_code == 429


# ─── T-U1.1.2-04 ─────────────────────────────────────────────────────────────

def test_t_u1_1_2_04_window_expiry_allows_attempts_again(login_db, monkeypatch):
    fake_now = [1_000_000.0]
    monkeypatch.setattr(ratelimit, "_now", lambda: fake_now[0])

    client = _client()
    device = "device-charlie-04"
    for _ in range(5):
        _verify(client, WRONG_CODE, device)
    assert _verify(client, WRONG_CODE, device).status_code == 429

    fake_now[0] += ratelimit._window() + 1
    assert _verify(client, WRONG_CODE, device).status_code == 400


# ─── T-U1.1.2-05 ─────────────────────────────────────────────────────────────

def test_t_u1_1_2_05_spoofed_forwarded_for_cannot_rotate_the_ip_bucket(login_db):
    """Caddy (trusted peer) appends the real client to X-Forwarded-For and sets X-Real-IP.
    A client can send any X-Forwarded-For it likes; the limiter must still key on the real
    address, so 20 attempts from one real IP are the most allowed, whatever is spoofed."""
    client = _client()
    real_ip = "81.2.69.142"
    ip_limit = ratelimit.stats()["ip_limit"]

    for n in range(ip_limit):
        res = _verify(
            client,
            WRONG_CODE,
            f"spoof-device-{n:03d}",
            **{
                "X-Forwarded-For": f"10.{n}.{n}.1",   # spoofed by the client
                "X-Real-IP": real_ip,                 # set by Caddy, overwrites the client's value
            },
        )
        assert res.status_code == 400, f"attempt {n + 1} should be allowed"

    blocked = _verify(
        client,
        WRONG_CODE,
        "spoof-device-final",
        **{"X-Forwarded-For": "10.99.99.1", "X-Real-IP": real_ip},
    )
    assert blocked.status_code == 429, "spoofed X-Forwarded-For must not reset the IP budget"


# ─── T-U1.1.2-06 (unit) ──────────────────────────────────────────────────────

def _request(headers: dict[str, str], peer: str = "127.0.0.1"):
    from starlette.requests import Request

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/auth/verify-code",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": (peer, 40000),
        "server": ("testserver", 80),
        "scheme": "http",
        "query_string": b"",
    }
    return Request(scope)


def test_t_u1_1_2_06_client_ip_prefers_caddy_real_ip_over_forwarded_for():
    req = _request({"X-Forwarded-For": "10.1.1.1, 81.2.69.9", "X-Real-IP": "81.2.69.9"})
    assert ratelimit.client_ip(req) == "81.2.69.9"


def test_t_u1_1_2_06_client_ip_uses_rightmost_forwarded_for_without_real_ip():
    # The rightmost entry is the one the trusted proxy appended; the leftmost is client-supplied.
    req = _request({"X-Forwarded-For": "10.1.1.1, 81.2.69.9"})
    assert ratelimit.client_ip(req) == "81.2.69.9"


def test_t_u1_1_2_06_untrusted_peer_ignores_forwarded_headers():
    req = _request({"X-Forwarded-For": "10.1.1.1", "X-Real-IP": "10.2.2.2"}, peer="8.8.8.8")
    assert ratelimit.client_ip(req) == "8.8.8.8"


# ─── T-U1.1.2-07 ─────────────────────────────────────────────────────────────

def test_t_u1_1_2_07_production_proxy_chain_cannot_be_spoofed(login_db):
    """Production runs uvicorn --proxy-headers in front of the app, behind Caddy. Uvicorn first
    rewrites the client address from X-Forwarded-For; the limiter then reads X-Real-IP. Spoofed
    X-Forwarded-For values must not reset the budget through that chain either."""
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

    # Order matters: the TCP peer (Caddy, 127.0.0.1) is set first, then uvicorn's middleware
    # runs exactly as in production, then the app.
    proxied = TestClient(
        _PeerApp(PROXY_PEER, inner=ProxyHeadersMiddleware(app, trusted_hosts="127.0.0.1"))
    )
    real_ip = "81.2.69.143"
    ip_limit = ratelimit.stats()["ip_limit"]
    for n in range(ip_limit):
        res = _verify(
            proxied,
            WRONG_CODE,
            f"chain-device-{n:03d}",
            **{"X-Forwarded-For": f"10.{n}.0.9, {real_ip}", "X-Real-IP": real_ip},
        )
        assert res.status_code == 400, f"attempt {n + 1} should be allowed"

    blocked = _verify(
        proxied,
        WRONG_CODE,
        "chain-device-final",
        **{"X-Forwarded-For": f"10.99.0.9, {real_ip}", "X-Real-IP": real_ip},
    )
    assert blocked.status_code == 429


def test_t_u1_1_2_08_private_non_loopback_peer_is_not_a_trusted_proxy():
    """Only Caddy on loopback is a trusted proxy. A private-range peer (LAN, container bridge)
    must not have its forwarded headers believed."""
    req = _request({"X-Forwarded-For": "10.1.1.1", "X-Real-IP": "10.2.2.2"}, peer="10.0.0.5")
    assert ratelimit.client_ip(req) == "10.0.0.5"

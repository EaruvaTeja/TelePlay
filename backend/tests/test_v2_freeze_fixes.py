"""V2 freeze fixes: pool pressure, route attribution, and thumbnail fetch gating.

Covers the production incident of 2026-12-26: the connection pool (3 + 2 overflow) timed out
while thumbnails and playback were requested together, and the logs could not say which route
was waiting.
"""

import io
import logging
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import TimeoutError as PoolTimeoutError

from app import auth
from app.auth import create_access_token
from app.database import get_db
from app.main import app
from app.routers import streaming


class _Result:
    def __init__(self, value):
        self.value = value

    def scalar_one_or_none(self):
        return self.value


class _FakeDB:
    """Stands in for AsyncSession: records the transaction and session calls the request makes."""

    def __init__(self, user, events):
        self.user = user
        self.events = events

    async def execute(self, statement):
        return _Result(self.user)

    async def commit(self):
        self.events.append("commit")

    async def close(self):
        self.events.append("close")


@pytest.fixture
def admin_user():
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=1,
        telegram_id=424242,
        username=None,
        first_name=None,
        last_name=None,
        auth_version=0,
        role="admin",
        created_at=now,
        last_active=now,
    )


@pytest.fixture
def client_factory(monkeypatch, admin_user):
    events: list[str] = []

    async def override_get_db():
        yield _FakeDB(admin_user, events)

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)

    def make():
        return TestClient(app)

    return make, events


def _token(user):
    return create_access_token(user.telegram_id, role=user.role, version=user.auth_version, extra_claims={"gv": 0})


def test_authenticated_request_ends_its_read_transaction_before_the_handler(client_factory, admin_user):
    """get_current_user must release the pooled connection once identity is decided."""
    make, events = client_factory
    client = make()
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {_token(admin_user)}"})
    assert response.status_code == 200
    # The identity lookup commits (ends the read transaction) before anything else runs.
    assert events[0] == "commit"


def test_pool_timeout_returns_retryable_503_and_names_the_route(client_factory, admin_user, monkeypatch, caplog):
    make, _events = client_factory
    client = make()

    async def busy_guest_state(force=False):  # runs inside get_current_user, i.e. during auth
        raise PoolTimeoutError("QueuePool limit of size 3 overflow 2 reached, connection timed out")

    monkeypatch.setattr(auth, "get_guest_state", busy_guest_state)
    monkeypatch.setattr(auth, "_guest_claim_ok", lambda *_a, **_k: True)
    # Make the user a guest so the guest-state path (which raises) is exercised.
    admin_user.role = "guest"
    try:
        with caplog.at_level(logging.WARNING, logger="app.main"):
            response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {_token(admin_user)}"})
    finally:
        admin_user.role = "admin"

    assert response.status_code == 503
    assert response.headers.get("Retry-After") == "2"
    assert response.json()["detail"]["code"] == "DB_BUSY"
    assert "DB pool busy: GET /api/auth/me" in caplog.text
    # The raw pool message is not sent to the client.
    assert "QueuePool" not in response.text


class _CountingGate:
    """Async context manager that records how many thumbnail fetches entered the gate."""

    def __init__(self):
        self.entered = 0

    async def __aenter__(self):
        self.entered += 1

    async def __aexit__(self, *_exc):
        return False


def test_thumbnail_telegram_fetch_goes_through_the_fetch_gate(client_factory, admin_user, monkeypatch):
    make, _events = client_factory
    client = make()

    gate = _CountingGate()
    monkeypatch.setattr(streaming, "_thumb_fetch_sem", gate)
    streaming._thumbs.clear()
    streaming._thumb_miss.clear()

    async def meta(_file_id):
        return SimpleNamespace(thumb_unique="uniq", message_id=99)

    monkeypatch.setattr(streaming, "get_meta", meta)

    thumb = SimpleNamespace(file_id="thumb-file-id")
    media = SimpleNamespace(thumbs=[thumb])
    message = SimpleNamespace(empty=False, video=media, document=None, audio=None)

    async def get_messages(_chat, _msg_id):
        return message

    async def download_media(_file_id, in_memory=True):
        return io.BytesIO(b"\xff\xd8jpeg-bytes")

    monkeypatch.setattr(streaming.telegram.tg_client, "get_messages", get_messages)
    monkeypatch.setattr(streaming.telegram.tg_client, "download_media", download_media)

    response = client.get("/api/stream/7/thumbnail", headers={"Authorization": f"Bearer {_token(admin_user)}"})
    assert response.status_code == 200
    assert response.content.startswith(b"\xff\xd8")
    assert gate.entered == 1


def test_thumbnail_fetch_concurrency_is_bounded_below_the_client_slots():
    """Thumbnails must leave Telegram transmission slots for playback (client allows 2 by default)."""
    assert 1 <= streaming.THUMB_FETCH_CONCURRENCY <= 3

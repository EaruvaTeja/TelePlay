"""U2.5.5 — guests cannot delete. Family only (require_admin), before any handler or Telegram call.

Calls the real routes over HTTP with a guest user. The database and the Telegram helper are
replaced with objects that fail the test if they are touched, so a guest that reaches the
handler or the channel fails the test, not just the status code.
"""
import pytest
from fastapi.testclient import TestClient
from unittest.mock import patch

from app.auth import get_current_user
from app.database import get_db
from app.main import app
from app.models import User


def _guest() -> User:
    return User(id=7, telegram_id=7, username="guest", first_name="Guest", role="guest")


class _Untouchable:
    def __getattr__(self, name):
        raise AssertionError(f"a guest reached the database ({name})")


async def _no_db():
    yield _Untouchable()


async def _channel_untouched(*args, **kwargs):
    raise AssertionError("a guest reached the storage channel")


@pytest.fixture
def guest_client():
    app.dependency_overrides[get_current_user] = _guest
    app.dependency_overrides[get_db] = _no_db
    try:
        with patch("app.routers.files.delete_from_storage_channel_with_reason", _channel_untouched):
            yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def _assert_forbidden(response):
    assert response.status_code == 403, response.text
    body = response.json()
    assert "ADMIN_REQUIRED" in response.text


def test_guest_single_delete_is_forbidden(guest_client):
    _assert_forbidden(guest_client.delete("/api/files/1"))


def test_guest_batch_delete_is_forbidden(guest_client):
    _assert_forbidden(guest_client.post("/api/files/batch-delete", json=[1, 2]))


def test_guest_batch_delete_with_no_ids_is_still_forbidden(guest_client):
    _assert_forbidden(guest_client.post("/api/files/batch-delete", json=[]))

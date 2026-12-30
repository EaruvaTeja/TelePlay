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

    def one_or_none(self):
        return (self.value, True if self.value.role == "admin" else None)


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


# ── Streaming: a paused player must not hold a Telegram slot ─────────────────────────────────────

def test_paused_consumer_does_not_hold_a_client_slot():
    """The producer takes the client slot only to read from Telegram, never while the queue is full."""
    import asyncio as aio

    from app import streaming as stream_engine

    class _Client:
        def stream_media(self, _msg, offset=0):
            async def parts():
                for _ in range(20):
                    yield b"x" * 10
            return parts()

    async def scenario():
        sem = aio.Semaphore(1)
        queue = aio.Queue(maxsize=2)  # small: the producer will block on put
        done = object()
        task = aio.create_task(stream_engine.produce(_Client(), None, 0, sem, queue, done))
        await aio.sleep(0.05)  # producer has filled the queue and is blocked on put
        assert not task.done()
        assert sem._value == 1  # slot released while the consumer is paused
        task.cancel()
        await aio.gather(task, return_exceptions=True)

    aio.run(scenario())


# ── Streaming: a Telegram failure before the first byte is a 503, not an aborted 206 ─────────────

def test_stream_failure_before_first_byte_is_503_not_an_aborted_body(monkeypatch):
    import asyncio as aio

    from fastapi import HTTPException

    from app.routers import streaming as sr

    async def boom_stream(ctx, start, end):
        raise RuntimeError("telegram unreachable")
        yield b""  # pragma: no cover - makes this an async generator

    async def meta(_file_id):
        return SimpleNamespace(size=100, mime="video/mp4", file_name="a.mp4", message_id=1, thumb_unique=None)

    async def allow(*_a, **_k):
        return {}

    async def resolved(_request, _file_id, _download):
        # Stream context resolved (no Telegram client needed); the failure is the first chunk read.
        return await meta(_file_id), [], 0, 99, 206

    monkeypatch.setattr(sr, "stream_file_generator", boom_stream)
    monkeypatch.setattr(sr, "get_meta", meta)
    monkeypatch.setattr(sr, "_resolve_media", resolved)
    monkeypatch.setattr(sr, "_auth_stream", allow)
    monkeypatch.setattr(sr, "ensure_stream_authorized", allow)

    async def scenario():
        request = SimpleNamespace(headers={"range": "bytes=0-"}, method="GET", url=SimpleNamespace(path="/x"))
        return await sr.stream_file(7, request, t="token", download=0)

    with pytest.raises(HTTPException) as caught:
        aio.run(scenario())
    assert caught.value.status_code == 503
    assert caught.value.detail["code"] == "STREAM_UNAVAILABLE"


# ── Login codes: exactly one Telegram account can claim a code ──────────────────────────────────

def test_login_code_is_claimed_by_exactly_one_account(tmp_path):
    import asyncio as aio
    from datetime import datetime, timedelta

    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app import bot
    from app.database import Base
    from app.models import LoginCode

    async def scenario():
        engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'codes.db'}")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions() as db:
            db.add(LoginCode(code="ABC123", expires_at=datetime.utcnow() + timedelta(minutes=5)))
            await db.commit()

        async with sessions() as first:
            claimed_first = await bot._bind_login_code(first, "ABC123", 111)
        async with sessions() as second:
            claimed_second = await bot._bind_login_code(second, "ABC123", 222)
        await engine.dispose()
        return claimed_first, claimed_second

    first, second = aio.run(scenario())
    assert (first, second) == (True, False)


# ── Auth: the connection is released before the guest-state lookup opens its own session ────────

def test_authenticated_request_commits_before_guest_state_lookup(monkeypatch):
    from app import auth

    events: list[str] = []

    class _DB(_FakeDB):
        async def commit(self):
            events.append("commit")

    now = datetime.now(timezone.utc)
    guest = SimpleNamespace(
        id=2, telegram_id=555, username=None, first_name=None, last_name=None,
        auth_version=0, role="guest", created_at=now, last_active=now,
    )

    async def override_get_db():
        yield _DB(guest, events)

    async def guest_state(force=False):
        events.append("guest_state")
        return SimpleNamespace(version=0, enabled=True)

    monkeypatch.setitem(app.dependency_overrides, get_db, override_get_db)
    monkeypatch.setattr(auth, "get_guest_state", guest_state)
    monkeypatch.setattr(auth, "_guest_claim_ok", lambda *_a, **_k: True)
    token = create_access_token(guest.telegram_id, role="guest", version=0, extra_claims={"gv": 0})
    response = TestClient(app).get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert events.index("commit") < events.index("guest_state")


# ── Stream admission: a full gate answers 503 before any Telegram work ─────────────────────────

def test_full_stream_gate_answers_busy_before_any_telegram_work(monkeypatch):
    import asyncio as aio

    from fastapi import HTTPException

    from app.routers import streaming as sr

    touched = []

    async def meta(_file_id):
        touched.append("meta")
        return SimpleNamespace(size=100, mime="video/mp4", file_name="a.mp4", message_id=1, thumb_unique=None)

    async def allow(*_a, **_k):
        return {}

    monkeypatch.setattr(sr, "get_meta", meta)
    monkeypatch.setattr(sr, "_auth_stream", allow)
    monkeypatch.setattr(sr, "ensure_stream_authorized", allow)
    monkeypatch.setattr(sr, "_stream_responses", aio.Semaphore(0))  # every slot taken

    async def scenario():
        request = SimpleNamespace(headers={"range": "bytes=0-"}, method="GET", url=SimpleNamespace(path="/x"))
        return await sr.stream_file(7, request, t="token", download=0)

    with pytest.raises(HTTPException) as caught:
        aio.run(scenario())
    assert caught.value.status_code == 503
    assert caught.value.detail["code"] == "STREAM_BUSY"
    assert caught.value.headers["Retry-After"] == "3"


def test_failed_stream_start_gives_its_slot_back(monkeypatch):
    import asyncio as aio

    from fastapi import HTTPException

    from app.routers import streaming as sr

    async def boom(ctx, start, end):
        raise RuntimeError("telegram unreachable")
        yield b""  # pragma: no cover

    async def resolved(_request, file_id, _download):
        meta = SimpleNamespace(size=100, mime="video/mp4", file_name="a.mp4", message_id=1, thumb_unique=None)
        return meta, [], 0, 99, 206

    async def meta(_file_id):
        return SimpleNamespace(size=100, mime="video/mp4", file_name="a.mp4", message_id=1, thumb_unique=None)

    async def allow(*_a, **_k):
        return {}

    gate = aio.Semaphore(1)
    monkeypatch.setattr(sr, "stream_file_generator", boom)
    monkeypatch.setattr(sr, "_resolve_media", resolved)
    monkeypatch.setattr(sr, "get_meta", meta)
    monkeypatch.setattr(sr, "_auth_stream", allow)
    monkeypatch.setattr(sr, "ensure_stream_authorized", allow)
    monkeypatch.setattr(sr, "_stream_responses", gate)

    async def scenario():
        request = SimpleNamespace(headers={"range": "bytes=0-"}, method="GET", url=SimpleNamespace(path="/x"))
        return await sr.stream_file(7, request, t="token", download=0)

    with pytest.raises(HTTPException):
        aio.run(scenario())
    assert gate._value == 1  # the slot was returned on the failure path


# ── Playback: audio switching needs both ffmpeg and ffprobe ───────────────────────────────────

def test_audio_switch_needs_ffprobe_as_well_as_ffmpeg(monkeypatch):
    from app.routers import playback

    found = {"ffmpeg": "/usr/bin/ffmpeg", "ffprobe": "/usr/bin/ffprobe"}
    monkeypatch.setattr(playback.shutil, "which", lambda name: found.get(name))
    assert playback.audio_switch_available() is True

    found.pop("ffprobe")  # ffmpeg present, ffprobe missing: switching would fail, so report it unavailable
    assert playback.audio_switch_available() is False

    found.pop("ffmpeg")
    found["ffprobe"] = "/usr/bin/ffprobe"
    assert playback.audio_switch_available() is False


# ── Cleanup: a failed statement is rolled back so the sign-in can continue ─────────────────────

def test_failed_login_code_cleanup_rolls_back(monkeypatch):
    import asyncio as aio

    from app.routers import auth as auth_router

    class _FailingDB:
        def __init__(self):
            self.rolled_back = False

        async def execute(self, _statement):
            raise RuntimeError("statement failed inside the transaction")

        async def rollback(self):
            self.rolled_back = True

    monkeypatch.setattr(auth_router, "_last_purge", None)
    db = _FailingDB()
    aio.run(auth_router._purge_expired_codes(db))  # must not raise: cleanup never blocks a login
    assert db.rolled_back is True


# ── Config: startup errors name the environment variable, never the rejected value ────────────

def test_model_level_config_error_names_the_variable_not_the_value():
    from pydantic import BaseModel, ValidationError, model_validator

    from app import config

    class Probe(BaseModel):
        auth_users_str: str = ""

        @model_validator(mode="after")
        def _check(self):
            raise ValueError("AUTH_USERS must list at least one account (got 'hunter2-secret')")

    try:
        Probe()
    except ValidationError as exc:
        names = config._env_names_for_errors(exc)
    assert names == ["AUTH_USERS"]
    assert "hunter2-secret" not in " ".join(names)

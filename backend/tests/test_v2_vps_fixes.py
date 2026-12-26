"""Regression tests for the defects found in the production VPS audit (Dec 2026).

1. A suspended stream producer that is closed (GeneratorExit) must not await.
2. HTTP errors must not be logged as database faults.
3. Thumbnail requests must release their DB connection before calling Telegram.
4. A permanent storage-delete refusal is reported once, without retries.
5. Readiness reuses a recent successful Telegram check, and never caches failures.
"""
import asyncio
import logging
import types

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pyrogram.errors import MessageDeleteForbidden

from app import main, streaming, telegram
from app.database import get_db
from app.routers import streaming as streaming_router


# 1 ── producer closed while suspended on a full queue ─────────────────────────
class _Forever:
    def stream_media(self, message, offset):
        async def chunks():
            while True:
                yield b"x" * streaming.CHUNK_SIZE

        return chunks()


def test_closing_a_suspended_producer_does_not_raise_generatorexit_error():
    async def main_():
        errors = []
        asyncio.get_running_loop().set_exception_handler(
            lambda loop, ctx: errors.append(repr(ctx.get("exception") or ctx.get("message")))
        )
        queue = asyncio.Queue(maxsize=1)
        coro = streaming.produce(
            _Forever(), object(), 0, asyncio.Semaphore(1), queue, object()
        )
        coro.send(None)  # first chunk goes in; the second put() suspends on the full queue
        coro.send(None)
        coro.close()  # what garbage collection does to an unreferenced suspended coroutine
        await asyncio.sleep(0.05)
        return errors

    assert asyncio.run(main_()) == []


# 2 ── get_db logging ──────────────────────────────────────────────────────────
def _run_get_db_with(exc, caplog):
    async def run():
        agen = get_db()
        await agen.__anext__()
        with pytest.raises(type(exc)):
            await agen.athrow(exc)

    with caplog.at_level(logging.DEBUG, logger="app.database"):
        asyncio.run(run())


def test_http_error_is_not_logged_as_database_error(caplog):
    _run_get_db_with(HTTPException(404, "Thumbnail empty"), caplog)
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]
    assert not any("Database session error" in r.getMessage() for r in caplog.records)


def test_real_failure_is_logged_with_its_type(caplog):
    _run_get_db_with(TimeoutError("pool"), caplog)
    messages = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert any("TimeoutError" in m for m in messages)


# 3 ── thumbnail releases the session before the Telegram call ───────────────
class _FakeSession:
    def __init__(self):
        self.closed = False

    async def close(self):
        self.closed = True


class _FailingTelegram:
    def __init__(self, session):
        self.session = session
        self.calls = 0

    async def get_messages(self, channel_id, message_id):
        self.calls += 1
        assert self.session.closed, "DB connection still held during the Telegram call"
        raise RuntimeError("telegram unreachable")


def test_thumbnail_releases_db_before_telegram(monkeypatch):
    file_id = 880_001
    session = _FakeSession()
    fake_tg = _FailingTelegram(session)
    monkeypatch.setattr(telegram, "tg_client", fake_tg)

    async def fake_meta(_file_id):
        return types.SimpleNamespace(thumb_unique="u", message_id=1)

    monkeypatch.setattr(streaming_router, "get_meta", fake_meta)
    streaming_router._thumbs.pop(file_id, None)
    streaming_router._thumb_miss.pop(file_id, None)

    with pytest.raises(HTTPException) as info:
        asyncio.run(
            streaming_router.get_thumbnail(file_id=file_id, current_user=None, db=session)
        )
    assert info.value.status_code == 503
    assert fake_tg.calls == 1
    assert session.closed


# 4 ── permanent delete refusal ──────────────────────────────────────────────
def test_permanent_storage_delete_refusal_is_not_retried(monkeypatch):
    calls = {"delete": 0, "verify": 0}

    class _Refusing:
        async def delete_messages(self, channel_id, ids):
            calls["delete"] += 1
            raise MessageDeleteForbidden(value="refused", rpc_name="channels.DeleteMessages")

        async def get_messages(self, channel_id, message_id):
            calls["verify"] += 1
            raise AssertionError("verification must not run for a permanent refusal")

    monkeypatch.setattr(telegram, "tg_client", _Refusing())
    ok, reason = asyncio.run(telegram.delete_from_storage_channel_with_reason([23]))
    assert (ok, reason) == (False, "PERMISSION_DENIED")
    assert calls == {"delete": 1, "verify": 0}


# 5 ── readiness reuses a recent success, never a failure ─────────────────────
class _CountingBot:
    def __init__(self, answers):
        self.answers = list(answers)
        self.calls = 0

    async def get_me(self):
        self.calls += 1
        return self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]


def test_readiness_caches_success_but_not_failure(monkeypatch):
    monkeypatch.setattr(main, "get_telegram_health_failure", lambda: None)
    monkeypatch.setattr(main, "_telegram_ready_until", 0.0)
    bot = _CountingBot([{"id": 1}])  # always answers "me"
    monkeypatch.setattr(main, "tg_client", bot)
    client = TestClient(main.app)

    assert client.get("/health/ready").json()["checks"]["telegram"] is True
    assert client.get("/health/ready").json()["checks"]["telegram"] is True
    assert bot.calls == 1, "a success must be reused within the cache window"

    monkeypatch.setattr(main, "_telegram_ready_until", 0.0)
    failing = _CountingBot([None])  # Telegram answers "no me"
    monkeypatch.setattr(main, "tg_client", failing)
    assert client.get("/health/ready").status_code == 503
    assert client.get("/health/ready").status_code == 503
    assert failing.calls == 2, "a failure must never be cached"

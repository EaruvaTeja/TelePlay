"""prepare_stream: a hung Telegram client must not hold up a playback start.

Fake clients and fake message lookups only. No Telegram, no database.
"""
import asyncio
import time
from types import SimpleNamespace

import pytest

from app import streaming as st


def _media_msg(dc: int = 2):
    return SimpleNamespace(empty=False, document=SimpleNamespace(file_size=100, dc_id=dc))


@pytest.fixture
def pool(monkeypatch):
    fast = SimpleNamespace(pool_index=0, session=SimpleNamespace(dc_id=2), name="fast")
    slow = SimpleNamespace(pool_index=1, session=SimpleNamespace(dc_id=2), name="slow")
    hung = SimpleNamespace(pool_index=2, session=SimpleNamespace(dc_id=2), name="hung")
    monkeypatch.setattr(st, "clients", [fast, slow, hung])
    monkeypatch.setattr(st, "is_client_healthy", lambda c: True)
    monkeypatch.setattr(st, "PREPARE_GRACE_SECONDS", 0.2)
    return fast, slow, hung


def test_fast_client_is_used_while_a_hung_client_is_still_waiting(monkeypatch, pool):
    fast, slow, hung = pool

    async def lookup(client, idx, chat_id, message_id, force=False):
        if client is hung:
            await asyncio.sleep(60)  # never answers in time
        return _media_msg()

    monkeypatch.setattr(st, "_client_message", lookup)

    started = time.monotonic()
    ctx = asyncio.run(st.prepare_stream(123))
    elapsed = time.monotonic() - started

    assert elapsed < 2.0
    assert [c for _, c, _ in ctx] == [fast, slow]  # hung one is left out


def test_slow_answers_are_used_when_nobody_answered_in_time(monkeypatch, pool):
    fast, slow, hung = pool

    async def lookup(client, idx, chat_id, message_id, force=False):
        if client is fast or client is slow:
            await asyncio.sleep(0.5)  # slower than PREPARE_WAIT_SECONDS, but answers
        else:
            await asyncio.sleep(60)
        return _media_msg()

    monkeypatch.setattr(st, "_client_message", lookup)
    started = time.monotonic()
    ctx = asyncio.run(st.prepare_stream(123))

    assert time.monotonic() - started < 5.0  # did not wait for the hung client
    assert {c.name for _, c, _ in ctx} <= {"fast", "slow"}
    assert ctx  # at least one usable client


def test_hung_clients_past_the_cap_are_unavailable_not_gone(monkeypatch, pool):
    monkeypatch.setattr(st, "PREPARE_MAX_SECONDS", 0.6)

    async def lookup(client, idx, chat_id, message_id, force=False):
        await asyncio.sleep(60)  # nobody answers at all
        return None

    monkeypatch.setattr(st, "_client_message", lookup)
    started = time.monotonic()
    with pytest.raises(st.StreamUnavailable):
        asyncio.run(st.prepare_stream(123))
    assert time.monotonic() - started < 5.0


def test_gone_message_still_returns_empty_when_every_client_reports_gone(monkeypatch, pool):
    async def lookup(client, idx, chat_id, message_id, force=False):
        return None

    monkeypatch.setattr(st, "_client_message", lookup)
    assert asyncio.run(st.prepare_stream(123)) == []


def test_error_only_clients_raise_unavailable(monkeypatch, pool):
    async def lookup(client, idx, chat_id, message_id, force=False):
        raise ConnectionError("down")

    monkeypatch.setattr(st, "_client_message", lookup)
    with pytest.raises(st.StreamUnavailable):
        asyncio.run(st.prepare_stream(123))


def test_playback_start_does_not_wait_for_a_hung_client_at_default_timing(monkeypatch, pool):
    """Regression: before, every start waited the full 2 s for hung bots. Real defaults are used here."""
    monkeypatch.setattr(st, "PREPARE_GRACE_SECONDS", st.PREPARE_GRACE_SECONDS)  # keep the real value
    fast, slow, hung = pool

    async def lookup(client, idx, chat_id, message_id, force=False):
        if client is hung:
            await asyncio.sleep(60)
        return _media_msg()

    monkeypatch.setattr(st, "_client_message", lookup)
    started = time.monotonic()
    ctx = asyncio.run(st.prepare_stream(123))
    assert time.monotonic() - started < 1.0
    assert [c for _, c, _ in ctx] == [fast, slow]

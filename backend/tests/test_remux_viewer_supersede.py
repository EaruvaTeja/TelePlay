"""A device's new audio switch replaces its own earlier ffmpeg session; other devices still get BUSY."""

import asyncio

import pytest

from app.remux import RemuxLimiter
from app.routers import streaming as st


class FakeSession:
    def __init__(self, limiter: RemuxLimiter, name: str):
        self.limiter = limiter
        self.name = name
        self.closed = False

    async def close(self) -> None:
        if not self.closed:
            self.closed = True
            self.limiter.release()  # the real close() releases the slot before it returns


@pytest.fixture
def one_slot(monkeypatch):
    limiter = RemuxLimiter(1)
    monkeypatch.setattr(st, "remux_limiter", limiter)
    monkeypatch.setattr(st, "_viewer_sessions", {})
    return limiter


def _run(coro):
    return asyncio.run(coro)


def test_same_device_switch_replaces_its_own_session(one_slot):
    key = ("device-a", 7)

    async def scenario():
        assert await st._take_viewer_slot(key) is True
        first = FakeSession(one_slot, "first")
        st._viewer_sessions[key] = first
        # The device picks another track while the first ffmpeg still runs: no BUSY.
        assert await st._take_viewer_slot(key) is True
        return first

    first = _run(scenario())
    assert first.closed is True


def test_other_device_still_gets_busy_while_a_session_runs(one_slot):
    async def scenario():
        assert await st._take_viewer_slot(("device-a", 7)) is True
        st._viewer_sessions[("device-a", 7)] = FakeSession(one_slot, "a")
        return await st._take_viewer_slot(("device-b", 7))

    assert _run(scenario()) is False


def test_session_removes_itself_from_the_registry_when_it_ends(one_slot):
    key = ("device-a", 7)

    async def scenario():
        assert await st._take_viewer_slot(key) is True
        session = FakeSession(one_slot, "a")
        st._viewer_sessions[key] = session
        await st._close_viewer_session(key, session)
        return key in st._viewer_sessions

    assert _run(scenario()) is False


def test_a_newer_session_is_not_removed_by_an_older_one_closing(one_slot):
    key = ("device-a", 7)

    async def scenario():
        old = FakeSession(one_slot, "old")
        new = FakeSession(one_slot, "new")
        st._viewer_sessions[key] = new
        await st._close_viewer_session(key, old)
        return st._viewer_sessions.get(key) is new

    assert _run(scenario()) is True


def test_viewer_key_uses_the_device_id_and_falls_back_to_the_token():
    assert st._viewer_key({"did": "dev-1"}, 9, "tok") == ("dev-1", 9)
    assert st._viewer_key({}, 9, "tok") == ("tok", 9)

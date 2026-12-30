"""Audio-switch fixes (V2.2 logs, 28-12-2026): family-token auth check cached for a short time, a longer
seek-point probe limit, and subtitle extraction not stopped when a second ffmpeg slot is free."""
import asyncio
import inspect

import pytest
from fastapi import HTTPException

from app import family_auth_cache, remux
from app.auth import create_stream_token
from app.playback import limiter
from app.remux import RemuxLimiter
from app.routers import streaming as sr

FILE_ID = 515151
DEVICE = "audio-switch-device-01"
UID = 7
VER = 0


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    family_auth_cache.clear()
    limiter.stop(DEVICE)
    yield
    family_auth_cache.clear()
    limiter.stop(DEVICE)


def _token():
    return create_stream_token(FILE_ID, DEVICE, "admin", "Test", uid=UID, ver=VER)


def _count_db_checks(monkeypatch, fail=False):
    calls = []

    async def fake_check(uid, ver):
        calls.append((uid, ver))
        if fail:
            raise HTTPException(401, "Session has been invalidated")

    monkeypatch.setattr(sr, "_check_family_db", fake_check)
    return calls


def test_second_stream_request_within_ttl_skips_the_database(monkeypatch):
    calls = _count_db_checks(monkeypatch)
    asyncio.run(sr._auth_stream(FILE_ID, _token()))
    asyncio.run(sr._auth_stream(FILE_ID, _token()))
    assert calls == [(UID, VER)]


def test_cached_check_expires_after_the_ttl(monkeypatch):
    calls = _count_db_checks(monkeypatch)
    asyncio.run(sr._auth_stream(FILE_ID, _token()))
    family_auth_cache._expiry[(UID, VER)] = 0.0  # the entry has run out
    asyncio.run(sr._auth_stream(FILE_ID, _token()))
    assert len(calls) == 2


def test_a_refused_check_is_never_cached(monkeypatch):
    calls = _count_db_checks(monkeypatch, fail=True)
    for _ in range(2):
        with pytest.raises(HTTPException) as ei:
            asyncio.run(sr._auth_stream(FILE_ID, _token()))
        assert ei.value.status_code == 401
    assert len(calls) == 2
    assert not family_auth_cache.is_fresh(UID, VER)


def test_cache_size_is_bounded():
    for uid in range(family_auth_cache.MAX_ENTRIES + 20):
        family_auth_cache.remember(uid + 1000, 0)
    assert len(family_auth_cache._expiry) <= family_auth_cache.MAX_ENTRIES


def test_server_side_revocation_takes_effect_at_once(monkeypatch):
    calls = _count_db_checks(monkeypatch)
    asyncio.run(sr._auth_stream(FILE_ID, _token()))
    family_auth_cache.forget_user(UID)  # logout-all or membership removal in this process
    asyncio.run(sr._auth_stream(FILE_ID, _token()))
    assert len(calls) == 2


def test_check_overlapping_invalidation_is_repeated_before_caching(monkeypatch):
    calls = []

    async def check(uid, ver):
        calls.append((uid, ver))
        if len(calls) == 1:
            family_auth_cache.forget_user(uid)

    monkeypatch.setattr(sr, "_check_family_db", check)
    asyncio.run(sr._auth_stream(FILE_ID, _token()))

    assert calls == [(UID, VER), (UID, VER)]
    assert family_auth_cache.is_fresh(UID, VER)


def test_seek_point_probe_has_the_longer_limit():
    assert remux.START_PROBE_TIMEOUT_S == 60.0
    assert remux.START_PROBE_TIMEOUT_S > remux.FFPROBE_TIMEOUT_S
    assert "START_PROBE_TIMEOUT_S" in inspect.getsource(remux.measure_start)


def test_background_extraction_is_not_stopped_when_a_second_slot_is_free():
    async def scenario():
        lim = RemuxLimiter(2)
        stopped = []
        token = await lim.acquire_background(1.0)  # the subtitle extraction
        lim.set_stop(token, lambda: stopped.append(True))
        got = await lim.acquire_viewer(wait_s=0.5)  # a viewer switches audio
        return got, stopped

    got, stopped = asyncio.run(scenario())
    assert got is True
    assert stopped == []


def test_extraction_is_still_stopped_when_the_slots_are_full():
    # Unchanged behaviour: with one slot, a viewer still takes it from the background job.
    async def scenario():
        lim = RemuxLimiter(1)
        stopped = []
        token = await lim.acquire_background(1.0)
        lim.set_stop(token, lambda: stopped.append(True))
        await lim.acquire_viewer(wait_s=0.1)
        return stopped

    assert asyncio.run(scenario()) == [True]

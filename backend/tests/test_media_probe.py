"""W3.3.3 — audio-track probe (app/media_probe.py) without Telegram.

Fetch and ffprobe are injected, so these run offline. A real ffprobe test runs
only when ffmpeg and ffprobe are installed.
"""

import asyncio
import shutil
import subprocess

import pytest

from app import media_probe
from app.media_probe import (
    CHUNK_SIZE,
    HEAD_CHUNKS,
    TAIL_CHUNKS,
    parse_audio_tracks,
    probe_with_fetch,
    run_audio_probe,
)

MIB = 1024 * 1024

FFPROBE_JSON = {
    "streams": [
        {"index": 0, "codec_type": "video", "codec_name": "h264"},
        {
            "index": 1, "codec_type": "audio", "codec_name": "aac", "channels": 2,
            "tags": {"language": "eng", "title": "Commentary"},
            "disposition": {"default": 1},
        },
        {
            "index": 2, "codec_type": "audio", "codec_name": "ac3", "channels": 6,
            "tags": {"language": "hin"},
            "disposition": {"default": 0},
        },
        {
            "index": 3, "codec_type": "audio", "codec_name": "opus", "channels": 2,
            "tags": {"language": "und"},
            "disposition": {"default": 0},
        },
    ],
    "format": {"duration": "600.0"},
}


def test_parse_audio_tracks_fields_and_labels():
    tracks = parse_audio_tracks(FFPROBE_JSON)
    assert [t["index"] for t in tracks] == [0, 1, 2]  # index among AUDIO streams
    assert tracks[0] == {
        "index": 0, "label": "Commentary", "language": "eng",
        "codec": "aac", "channels": 2, "default": True,
    }
    assert tracks[1]["label"] == "Hindi"  # no title -> language name
    assert tracks[1]["language"] == "hin"  # the tag itself is kept for the record
    assert tracks[2]["language"] is None  # 'und' is not a language
    assert tracks[2]["label"] == "Track 3"  # no title, no language -> Track N


def test_parse_audio_tracks_no_audio_is_empty_list():
    assert parse_audio_tracks({"streams": [{"codec_type": "video"}]}) == []
    assert parse_audio_tracks({}) == []


def _pattern(start_byte: int, length: int) -> bytes:
    return bytes((start_byte + i) % 251 for i in range(length))


def test_small_file_is_fetched_whole_once():
    size = 5 * MIB + 7
    calls = []

    async def fetch(start, limit):
        calls.append((start, limit))
        return _pattern(0, size)

    seen = {}

    async def runner(path):
        with open(path, "rb") as fh:
            seen["data"] = fh.read()
        return FFPROBE_JSON

    tracks = asyncio.run(probe_with_fetch(size, fetch, runner))
    assert calls == [(0, 0)]
    assert len(tracks) == 3
    assert seen["data"] == _pattern(0, size)


def test_large_file_reads_only_head_and_tail():
    size = 100 * MIB + 333
    calls = []

    async def fetch(start, limit):
        calls.append((start, limit))
        if start == 0:
            return _pattern(0, HEAD_CHUNKS * CHUNK_SIZE)
        return _pattern(start * CHUNK_SIZE, size - start * CHUNK_SIZE)

    seen = {}

    async def runner(path):
        with open(path, "rb") as fh:
            seen["size"] = fh.seek(0, 2) or fh.tell()
            fh.seek(0)
            seen["head"] = fh.read(HEAD_CHUNKS * CHUNK_SIZE)
            tail_start = (size - TAIL_CHUNKS * CHUNK_SIZE) // CHUNK_SIZE
            fh.seek(tail_start * CHUNK_SIZE)
            seen["tail"] = fh.read()
            fh.seek(50 * MIB)
            seen["middle"] = fh.read(1024)
        return FFPROBE_JSON

    tracks = asyncio.run(probe_with_fetch(size, fetch, runner))
    assert len(tracks) == 3
    tail_start = (size - TAIL_CHUNKS * CHUNK_SIZE) // CHUNK_SIZE
    assert calls == [(0, HEAD_CHUNKS), (tail_start, 0)]  # no middle reads
    assert seen["size"] == size
    assert seen["head"] == _pattern(0, HEAD_CHUNKS * CHUNK_SIZE)
    assert seen["tail"] == _pattern(tail_start * CHUNK_SIZE, size - tail_start * CHUNK_SIZE)
    assert seen["middle"] == b"\x00" * 1024  # hole, never downloaded


def test_ffprobe_failure_stores_empty_list():
    async def fetch(start, limit):
        return b"x" * 10

    async def runner(path):
        return None

    assert asyncio.run(probe_with_fetch(10, fetch, runner)) == []


def test_fetch_error_propagates_and_run_audio_probe_stores_empty(monkeypatch):
    stored = {}

    async def fake_store(file_id, tracks):
        stored[file_id] = tracks

    monkeypatch.setattr(media_probe, "store_audio_tracks", fake_store)

    async def broken():
        raise ConnectionError("telegram went away")

    result = asyncio.run(run_audio_probe(7, broken))
    assert result == []
    assert stored == {7: []}


def test_timeout_stores_empty_list(monkeypatch):
    stored = {}

    async def fake_store(file_id, tracks):
        stored[file_id] = tracks

    monkeypatch.setattr(media_probe, "store_audio_tracks", fake_store)
    monkeypatch.setattr(media_probe, "TOTAL_TIMEOUT_S", 0.05)

    async def slow():
        await asyncio.sleep(5)
        return FFPROBE_JSON

    assert asyncio.run(run_audio_probe(9, slow)) == []
    assert stored == {9: []}


def test_successful_probe_is_stored(monkeypatch):
    stored = {}

    async def fake_store(file_id, tracks):
        stored[file_id] = tracks

    monkeypatch.setattr(media_probe, "store_audio_tracks", fake_store)

    async def ok():
        return parse_audio_tracks(FFPROBE_JSON)

    asyncio.run(run_audio_probe(3, ok))
    assert len(stored[3]) == 3


def test_missing_ffprobe_binary_returns_none(monkeypatch):
    monkeypatch.setattr(media_probe, "find_ffprobe", lambda: None)
    assert asyncio.run(media_probe.run_ffprobe("/nonexistent")) is None


@pytest.mark.skipif(
    not (shutil.which("ffmpeg") and shutil.which("ffprobe")),
    reason="ffmpeg/ffprobe not installed",
)
def test_real_ffprobe_lists_two_named_audio_tracks(tmp_path):
    out = tmp_path / "two-audio.mkv"
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
            "-f", "lavfi", "-i", "sine=frequency=660:duration=1",
            "-map", "0:a", "-map", "1:a",
            "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=hin",
            "-c:a", "aac", str(out),
        ],
        check=True,
    )
    data = out.read_bytes()
    size = len(data)

    async def fetch(start, limit):
        begin = start * CHUNK_SIZE
        end = size if limit == 0 else min(size, begin + limit * CHUNK_SIZE)
        return data[begin:end]

    tracks = asyncio.run(probe_with_fetch(size, fetch))
    assert [t["language"] for t in tracks] == ["eng", "hin"]
    assert all(t["codec"] == "aac" for t in tracks)

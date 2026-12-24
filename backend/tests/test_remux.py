"""U3.2.1 — audio-track remux: argv, codec strings, real ffmpeg output, limits, cleanup, endpoint.

Real ffmpeg runs on small generated files. Skipped when ffmpeg or ffprobe is missing.
"""

import asyncio
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.responses import StreamingResponse
from unittest.mock import AsyncMock

from app import remux
from app.remux import (
    RemuxLimiter,
    RemuxUnavailable,
    audio_mode,
    build_remux_argv,
    h264_codec_string,
    measure_start,
    mse_audio_codec,
    probe_source,
    stream_remux,
)

needs_ffmpeg = pytest.mark.skipif(
    not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="ffmpeg/ffprobe not installed"
)


def test_h264_codec_strings():
    assert h264_codec_string("High", 31) == "avc1.64001f"
    assert h264_codec_string("Main", 40) == "avc1.4d0028"
    assert h264_codec_string("Constrained Baseline", 30) == "avc1.42001e"
    assert h264_codec_string("High 10", 41) is None  # 10-bit: not offered to MSE
    assert h264_codec_string("High", None) is None
    assert h264_codec_string("High", 0) is None


def test_audio_mode_copies_aac_and_mp3_only():
    assert audio_mode("aac") == "copy"
    assert audio_mode("mp3") == "copy"
    assert audio_mode("ac3") == "aac"
    assert audio_mode("eac3") == "aac"
    assert audio_mode("dts") == "aac"
    assert mse_audio_codec("mp3", "copy") == "mp4a.6b"
    assert mse_audio_codec("aac", "copy") == "mp4a.40.2"
    assert mse_audio_codec("ac3", "aac") == "mp4a.40.2"


def test_argv_copy_from_start_has_no_ss():
    argv, mode = build_remux_argv("ffmpeg", "http://src", 1, 0.0, "aac")
    assert mode == "copy"
    assert "-ss" not in argv
    assert argv[argv.index("-map") + 1] == "0:v:0"
    assert argv[argv.index("-map", argv.index("-map") + 1) + 1] == "0:a:1"
    assert argv[argv.index("-c:a") + 1] == "copy"
    assert argv[argv.index("-c:v") + 1] == "copy"
    assert "-sn" in argv and "-dn" in argv
    assert argv[-1] == "pipe:1"


def test_argv_seek_and_transcode():
    argv, mode = build_remux_argv("ffmpeg", "http://src", 2, 12.5, "ac3")
    assert mode == "aac"
    assert argv[argv.index("-ss") + 1] == "12.500"
    assert argv.index("-ss") < argv.index("-i")  # input seek
    assert argv[argv.index("-c:a") + 1] == "aac"
    assert argv[argv.index("-ac") + 1] == "2"


def test_limiter_counts_and_releases():
    lim = RemuxLimiter(2)
    assert lim.try_acquire() and lim.try_acquire()
    assert lim.try_acquire() is False
    lim.release()
    assert lim.try_acquire() is True
    for _ in range(3):
        lim.release()
    assert lim.active == 0  # never negative


def test_sanitize_log_hides_urls():
    assert "t=secret" not in remux.sanitize_log("failed http://127.0.0.1:8000/api/stream/1?t=secret now")


@pytest.fixture
def media(tmp_path) -> Path:
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        pytest.skip("ffmpeg missing")
    path = tmp_path / "two_audio.mkv"
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=8",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=8",
            "-f", "lavfi", "-i", "sine=frequency=660:duration=8",
            "-map", "0:v", "-map", "1:a", "-map", "2:a",
            "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-pix_fmt", "yuv420p",
            "-c:a:0", "aac", "-c:a:1", "ac3", str(path),
        ],
        check=True,
    )
    return path


@needs_ffmpeg
def test_probe_reads_video_and_audio_layout(media):
    info = asyncio.run(probe_source(str(media)))
    assert info.video_string and info.video_string.startswith("avc1.")
    assert info.audio == ((0, "aac"), (1, "ac3"))


@needs_ffmpeg
def test_remux_produces_fragmented_mp4_with_the_chosen_track(media, tmp_path):
    async def run():
        lim = RemuxLimiter(2)
        assert lim.try_acquire()
        argv, _ = build_remux_argv("ffmpeg", str(media), 1, 3.0, "ac3")
        data = b"".join([c async for c in stream_remux(argv, lim)])
        return data, lim.active

    data, active = asyncio.run(run())
    assert active == 0
    out = tmp_path / "out.mp4"
    out.write_bytes(data)
    meta = json.loads(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(out)]))
    kinds = [s["codec_type"] for s in meta["streams"]]
    assert kinds == ["video", "audio"]
    assert meta["streams"][1]["codec_name"] == "aac"  # AC-3 was re-encoded for MSE
    # Requested 3.0 s: the output starts at the keyframe before it (2.0 s, audio preroll), so ~6 s remain.
    assert 5.8 <= float(meta["format"]["duration"]) <= 6.3


@needs_ffmpeg
@pytest.mark.parametrize("track,codec", [(0, "aac"), (1, "ac3")])
@pytest.mark.parametrize("start", [0.0, 3.0, 3.5])
def test_measured_start_matches_real_output_duration(media, tmp_path, track, codec, start):
    """The offset we send is the real start: output duration must equal source length minus it."""
    async def run():
        abs_start = await measure_start("ffmpeg", str(media), track, start, codec)
        lim = RemuxLimiter(1)
        assert lim.try_acquire()
        argv, _ = build_remux_argv("ffmpeg", str(media), track, start, codec)
        data = b"".join([c async for c in stream_remux(argv, lim)])
        return abs_start, data

    abs_start, data = asyncio.run(run())
    out = tmp_path / "real.mp4"
    out.write_bytes(data)
    duration = float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)]))
    # The output never starts after the request, and at most about one GOP (plus audio preroll) before it.
    assert -0.05 <= start - abs_start <= 1.5
    assert duration == pytest.approx(8.0 - abs_start, abs=0.25)


@needs_ffmpeg
def test_early_close_kills_ffmpeg_and_releases_slot(media):
    async def run():
        lim = RemuxLimiter(1)
        assert lim.try_acquire()
        argv, _ = build_remux_argv("ffmpeg", str(media), 0, 0.0, "aac")
        gen = stream_remux(argv, lim)
        first = await gen.__anext__()
        assert first
        await gen.aclose()
        return lim.active

    assert asyncio.run(run()) == 0


@needs_ffmpeg
def test_probe_failure_is_unavailable_not_a_crash(tmp_path):
    bogus = tmp_path / "not-media.mkv"
    bogus.write_bytes(b"garbage" * 100)
    with pytest.raises(RemuxUnavailable):
        asyncio.run(probe_source(str(bogus)))


# ─── endpoint ────────────────────────────────────────────────────────────────

def _endpoint(monkeypatch, source: Path, *, track=1, start=0.0, limiter=None, token="tok"):
    from app.routers import streaming as s

    monkeypatch.setattr(s, "_auth_stream", AsyncMock(return_value={"role": "admin"}))
    monkeypatch.setattr(s, "ensure_stream_authorized", AsyncMock(return_value=None))
    monkeypatch.setattr(s, "_remux_source_url", lambda file_id, t: str(source))
    s._source_cache.clear()
    monkeypatch.setattr(s, "remux_limiter", limiter or RemuxLimiter(2))
    return s, asyncio.run(s.remux_file(file_id=1, t=token, track=track, start=start))


@needs_ffmpeg
def test_endpoint_success_sets_codecs_header(monkeypatch, media):
    s, resp = _endpoint(monkeypatch, media, track=0)
    assert isinstance(resp, StreamingResponse)
    assert resp.headers["x-remux-codecs"].endswith(",mp4a.40.2")
    assert resp.headers["cache-control"] == "no-store"
    assert resp.media_type == "video/mp4"


@needs_ffmpeg
def test_endpoint_unknown_track_is_404(monkeypatch, media):
    with pytest.raises(HTTPException) as exc:
        _endpoint(monkeypatch, media, track=5)
    assert exc.value.status_code == 404


@needs_ffmpeg
def test_endpoint_reports_the_measured_start(monkeypatch, media):
    s, resp = _endpoint(monkeypatch, media, track=1, start=3.5)
    assert 2.9 <= float(resp.headers["x-remux-start"]) <= 3.5


@needs_ffmpeg
def test_endpoint_busy_is_503_with_retry_after(monkeypatch, media):
    lim = RemuxLimiter(1)
    assert lim.try_acquire()
    with pytest.raises(HTTPException) as exc:
        _endpoint(monkeypatch, media, track=1, limiter=lim)
    assert exc.value.status_code == 503
    assert exc.value.detail["code"] == "REMUX_BUSY"
    assert exc.value.headers == {"Retry-After": "5"}


def test_endpoint_without_token_is_401_before_any_probe(monkeypatch, tmp_path):
    from app.routers import streaming as s

    probe = AsyncMock(side_effect=AssertionError("must not probe before auth"))
    monkeypatch.setattr(s, "probe_source", probe)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(s.remux_file(file_id=1, t=None, track=0, start=0.0))
    assert exc.value.status_code == 401
    probe.assert_not_called()


@needs_ffmpeg
def test_endpoint_unsupported_video_is_422(monkeypatch, tmp_path):
    from app.routers import streaming as s

    monkeypatch.setattr(s, "_auth_stream", AsyncMock(return_value={"role": "admin"}))
    monkeypatch.setattr(s, "ensure_stream_authorized", AsyncMock(return_value=None))
    monkeypatch.setattr(s, "remux_limiter", RemuxLimiter(2))
    s._source_cache.clear()
    fake = AsyncMock(return_value=remux.SourceInfo(video_string=None, audio=((0, "aac"),)))
    monkeypatch.setattr(s, "_source_info", fake)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(s.remux_file(file_id=1, t="tok", track=0, start=0.0))
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "REMUX_UNSUPPORTED"

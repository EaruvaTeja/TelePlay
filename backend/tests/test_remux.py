"""U3.2.1 — audio-track remux: argv, codec strings, real ffmpeg output, limits, cleanup, endpoint.

Real ffmpeg runs on small generated files. Skipped when ffmpeg or ffprobe is missing.
"""

import asyncio
import json
import shutil
import subprocess
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from unittest.mock import AsyncMock

from app import media_probe, remux
from app.remux import (
    RemuxFailed,
    RemuxLimiter,
    RemuxSession,
    RemuxUnavailable,
    audio_mode,
    build_remux_argv,
    h264_codec_string,
    measure_start,
    mse_audio_codec,
    probe_source,
)

async def _collect(argv, lim) -> bytes:
    """Run one session to its end and return the bytes, as the response body does."""
    session = RemuxSession(argv, lim)
    assert lim.try_acquire()
    await session.start()
    try:
        return b"".join([c async for c in session.chunks()])
    finally:
        await session.close()


def _py(code: str) -> list[str]:
    """A stand-in for ffmpeg: any argv works, the session only runs it and reads its output."""
    return [sys.executable, "-c", code]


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
        argv, _ = build_remux_argv("ffmpeg", str(media), 1, 3.0, "ac3")
        data = await _collect(argv, lim)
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
        argv, _ = build_remux_argv("ffmpeg", str(media), track, start, codec)
        data = await _collect(argv, lim)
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
        argv, _ = build_remux_argv("ffmpeg", str(media), 0, 0.0, "aac")
        session = RemuxSession(argv, lim)
        assert lim.try_acquire()
        await session.start()
        gen = session.chunks()
        first = await gen.__anext__()
        assert first
        await gen.aclose()
        await session.close()
        return lim.active, session._proc.returncode

    active, rc = asyncio.run(run())
    assert active == 0
    assert rc == -9  # still writing into the pipe when closed: SIGKILL, not a normal exit


def test_normal_exit_after_full_output_is_a_clean_end():
    async def run():
        lim = RemuxLimiter(1)
        return await _collect(_py("import sys; sys.stdout.buffer.write(b'abc' * 1000)"), lim), lim.active

    data, active = asyncio.run(run())
    assert data == b"abc" * 1000
    assert active == 0


def test_nonzero_exit_is_reported_not_a_clean_end():
    async def run():
        lim = RemuxLimiter(1)
        return await _collect(_py("import sys; sys.stdout.buffer.write(b'partial'); sys.exit(3)"), lim)

    with pytest.raises(RemuxFailed):
        asyncio.run(run())


def test_truncated_source_is_reported_even_with_exit_zero():
    """ffmpeg exits 0 after 'Stream ends prematurely' (measured): the log text must still count as failure."""
    code = "import sys; sys.stdout.buffer.write(b'partial'); sys.stderr.write('Stream ends prematurely at 16777216\\n')"

    async def run():
        lim = RemuxLimiter(1)
        return await _collect(_py(code), lim)

    with pytest.raises(RemuxFailed):
        asyncio.run(run())


def test_idle_timeout_ends_the_session_and_frees_the_slot(monkeypatch):
    monkeypatch.setattr(remux, "IDLE_TIMEOUT_S", 0.3)

    async def run():
        lim = RemuxLimiter(1)
        session = RemuxSession(_py("import time; time.sleep(30)"), lim)
        assert lim.try_acquire()
        await session.start()
        with pytest.raises(RemuxFailed):
            async for _ in session.chunks():
                pass
        return lim.active, session._proc.returncode

    active, rc = asyncio.run(run())
    assert active == 0
    assert rc == -9


def test_stalled_consumer_releases_the_slot(monkeypatch):
    """A client that stops reading must not hold a slot forever (architecture finding)."""
    monkeypatch.setattr(remux, "CONSUMER_STALL_S", 0.3)
    monkeypatch.setattr(remux, "WATCH_INTERVAL_S", 0.05)

    async def run():
        lim = RemuxLimiter(1)
        session = RemuxSession(_py("import sys\nwhile True:\n sys.stdout.buffer.write(b'x' * 65536); sys.stdout.flush()"), lim)
        assert lim.try_acquire()
        await session.start()
        gen = session.chunks()
        await gen.__anext__()
        await asyncio.sleep(1.0)  # not reading: the watchdog ends the session
        active_after_stall = lim.active
        with pytest.raises(RemuxFailed):
            await gen.__anext__()
        return active_after_stall, lim.active

    during, after = asyncio.run(run())
    assert during == 0
    assert after == 0


def test_cancelled_close_still_reaps_and_releases(monkeypatch):
    async def run():
        lim = RemuxLimiter(1)
        session = RemuxSession(_py("import time; time.sleep(30)"), lim)
        assert lim.try_acquire()
        await session.start()
        task = asyncio.create_task(session.close())
        await asyncio.sleep(0)
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await asyncio.sleep(0.5)  # the reap continues in the background; the slot follows it
        return lim.active, session._proc.returncode

    active, rc = asyncio.run(run())
    assert active == 0
    assert rc is not None


@needs_ffmpeg
def test_probe_failure_is_unavailable_not_a_crash(tmp_path):
    bogus = tmp_path / "not-media.mkv"
    bogus.write_bytes(b"garbage" * 100)
    with pytest.raises(RemuxUnavailable):
        asyncio.run(probe_source(str(bogus)))


@pytest.fixture
def media_server(tmp_path):
    handler = partial(SimpleHTTPRequestHandler, directory=tmp_path)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever)
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            worker.join()


@needs_ffmpeg
@pytest.mark.parametrize("container", ["mkv", "mp4"])
def test_remux_accepts_single_file_http_inputs(media, media_server, tmp_path, container):
    name = media.name
    if container == "mp4":
        name = "input.mp4"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(media), "-map", "0:v:0", "-map", "0:a:0",
             "-c", "copy", "-movflags", "+faststart", str(tmp_path / name)],
            check=True,
        )
    url = f"{media_server}/{name}"

    async def run():
        info = await probe_source(url)
        assert info.video_string and info.audio[0] == (0, "aac")
        assert await measure_start("ffmpeg", url, 0, 0, "aac") is not None
        argv, _ = build_remux_argv("ffmpeg", url, 0, 0, "aac")
        assert b"ftyp" in await _collect(argv, RemuxLimiter(1))

    asyncio.run(run())


@needs_ffmpeg
def test_native_inputs_reject_playlist_format_before_reading_it(tmp_path, media_server, monkeypatch, caplog):
    # A recognizable HLS header with no media references. Check the native rejection reason
    # so a failure after invoking the playlist demuxer cannot satisfy this regression test.
    playlist = tmp_path / "upload.m3u8"
    playlist.write_bytes(b"#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-ENDLIST\n")
    url = f"{media_server}/{playlist.name}"
    diagnostics = tmp_path / "diagnostics"
    spawn = asyncio.create_subprocess_exec

    async def capture_native_errors(*argv, **kwargs):
        if kwargs.get("stderr") != asyncio.subprocess.DEVNULL:
            return await spawn(*argv, **kwargs)
        with diagnostics.open("wb") as log:
            return await spawn(*argv, **(kwargs | {"stderr": log}))

    monkeypatch.setattr(asyncio, "create_subprocess_exec", capture_native_errors)

    def assert_format_rejected():
        assert "not on whitelist" in diagnostics.read_text().lower()

    assert asyncio.run(media_probe.run_ffprobe(str(playlist))) is None
    assert_format_rejected()
    with pytest.raises(RemuxUnavailable, match="probe failed"):
        asyncio.run(probe_source(url))
    assert_format_rejected()
    with pytest.raises(RemuxUnavailable, match="start probe failed"):
        asyncio.run(measure_start("ffmpeg", url, 0, 0, "aac"))
    assert_format_rejected()
    argv, _ = build_remux_argv("ffmpeg", url, 0, 0, "aac")
    with pytest.raises(RemuxFailed):
        asyncio.run(_collect(argv, RemuxLimiter(1)))
    assert "not on whitelist" in caplog.text.lower()


# ─── endpoint ────────────────────────────────────────────────────────────────

def _endpoint(monkeypatch, source: Path, *, track=1, start=0.0, limiter=None, token="tok"):
    """Call the endpoint, then end its session the way the response does. Returns (headers, active slots)."""
    from app.routers import streaming as s

    monkeypatch.setattr(s, "_auth_stream", AsyncMock(return_value={"role": "admin"}))
    monkeypatch.setattr(s, "ensure_stream_authorized", AsyncMock(return_value=None))
    monkeypatch.setattr(s, "_remux_source_url", lambda file_id, t: str(source))

    async def live_probe(file_id, url):  # these tests cover the probe path; stored info is in test_u332_media_info
        return await s._source_info(file_id, url)

    monkeypatch.setattr(s, "_file_source_info", live_probe)
    s._source_cache.clear()
    lim = limiter or RemuxLimiter(2)
    monkeypatch.setattr(s, "remux_limiter", lim)

    async def go():
        resp = await s.remux_file(file_id=1, t=token, track=track, start=start)
        headers = dict(resp.headers)
        await resp.background()  # what Starlette runs after the response ends
        return headers, resp.media_type, lim.active

    headers, media_type, active = asyncio.run(go())
    return s, headers, media_type, active


@needs_ffmpeg
def test_endpoint_success_sets_codecs_header(monkeypatch, media):
    _, headers, media_type, active = _endpoint(monkeypatch, media, track=0)
    assert headers["x-remux-codecs"].endswith(",mp4a.40.2")
    assert headers["cache-control"] == "no-store"
    assert media_type == "video/mp4"
    assert active == 0


@needs_ffmpeg
def test_endpoint_unknown_track_is_404_and_gives_the_slot_back(monkeypatch, media):
    lim = RemuxLimiter(2)
    with pytest.raises(HTTPException) as exc:
        _endpoint(monkeypatch, media, track=5, limiter=lim)
    assert exc.value.status_code == 404
    assert lim.active == 0


@needs_ffmpeg
def test_endpoint_reports_the_measured_start(monkeypatch, media):
    _, headers, _, _ = _endpoint(monkeypatch, media, track=1, start=3.5)
    assert 2.9 <= float(headers["x-remux-start"]) <= 3.5


@needs_ffmpeg
def test_endpoint_busy_is_503_with_retry_after(monkeypatch, media):
    lim = RemuxLimiter(1)
    assert lim.try_acquire()
    with pytest.raises(HTTPException) as exc:
        _endpoint(monkeypatch, media, track=1, limiter=lim)
    assert exc.value.status_code == 503
    assert exc.value.detail["code"] == "REMUX_BUSY"
    assert exc.value.headers == {"Retry-After": "5"}


def test_busy_limiter_refuses_before_any_probe_or_measure(monkeypatch):
    """Admission comes first: a refused request must not start ffmpeg for probing or measuring."""
    from app.routers import streaming as s

    monkeypatch.setattr(s, "_auth_stream", AsyncMock(return_value={"role": "admin"}))
    monkeypatch.setattr(s, "ensure_stream_authorized", AsyncMock(return_value=None))
    monkeypatch.setattr(s, "_ffmpeg_exe", lambda: "ffmpeg")
    monkeypatch.setattr(s, "_source_info", AsyncMock(side_effect=AssertionError("probed while busy")))
    monkeypatch.setattr(s, "measure_start", AsyncMock(side_effect=AssertionError("measured while busy")))
    lim = RemuxLimiter(1)
    assert lim.try_acquire()
    monkeypatch.setattr(s, "remux_limiter", lim)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(s.remux_file(file_id=1, t="tok", track=0, start=0.0))
    assert exc.value.detail["code"] == "REMUX_BUSY"
    assert lim.active == 1  # the other holder's slot is untouched


def test_endpoint_without_token_is_401_before_any_probe(monkeypatch, tmp_path):
    from app.routers import streaming as s

    probe = AsyncMock(side_effect=AssertionError("must not probe before auth"))
    monkeypatch.setattr(s, "probe_source", probe)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(s.remux_file(file_id=1, t=None, track=0, start=0.0))
    assert exc.value.status_code == 401
    probe.assert_not_called()


@needs_ffmpeg
def test_endpoint_unsupported_video_is_422_and_releases_the_slot(monkeypatch):
    from app.routers import streaming as s

    monkeypatch.setattr(s, "_auth_stream", AsyncMock(return_value={"role": "admin"}))
    monkeypatch.setattr(s, "ensure_stream_authorized", AsyncMock(return_value=None))
    monkeypatch.setattr(s, "_ffmpeg_exe", lambda: "ffmpeg")
    lim = RemuxLimiter(2)
    monkeypatch.setattr(s, "remux_limiter", lim)
    s._source_cache.clear()
    fake = AsyncMock(return_value=remux.SourceInfo(video_string=None, audio=((0, "aac"),)))
    monkeypatch.setattr(s, "_file_source_info", fake)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(s.remux_file(file_id=1, t="tok", track=0, start=0.0))
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "REMUX_UNSUPPORTED"
    assert lim.active == 0


def test_source_url_reads_the_whole_source_with_the_same_token():
    from app.routers import streaming as s

    url = s._remux_source_url(7, "tok/+=")
    assert "download=1" in url  # no 16 MiB window cap for ffmpeg
    assert "t=tok%2F%2B%3D" in url  # same signed token, encoded


def test_head_cache_does_not_answer_downloads(monkeypatch):
    """A cached head would end a download early; only playback may use it."""
    from app.routers import streaming as s

    monkeypatch.setattr(s, "get_cached_head", lambda file_id: b"x" * 100)
    meta = SimpleNamespace(mime="video/mp4", name="a.mp4", size=10_000)
    assert s._try_cache_hit(1, "bytes=0-", meta, download=1) is None
    assert s._try_cache_hit(1, "bytes=0-", meta, download=0) is not None

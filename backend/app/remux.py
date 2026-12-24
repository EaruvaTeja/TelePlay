"""On-demand audio-track remux (U3.2.1, decision O-55 option C).

The video is stream-copied and the chosen audio track is stream-copied (AAC or
MP3) or re-encoded to AAC stereo (anything else, e.g. AC-3 which MSE cannot
play in Chrome). The output is fragmented MP4 for Media Source Extensions.

Nothing is stored. One ffmpeg process runs per active alternate-track session,
and it is killed as soon as the client stops reading or disconnects.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import tempfile
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass

logger = logging.getLogger(__name__)

COPY_AUDIO_CODECS = frozenset({"aac", "mp3"})
MOVFLAGS = "frag_keyframe+empty_moov+default_base_moof"
READ_CHUNK = 64 * 1024
IDLE_TIMEOUT_S = 60.0  # no bytes from ffmpeg for this long → stop the session
FFPROBE_TIMEOUT_S = 20.0
PROBE_CACHE_TTL_S = 600.0
MAX_AUDIO_TRACKS = 16
_SECRET_RE = re.compile(r"(https?://\S+)")


class RemuxBusy(Exception):
    """All remux slots are in use."""


class RemuxUnavailable(Exception):
    """ffprobe or ffmpeg is missing, or the source could not be probed."""


@dataclass(frozen=True)
class SourceInfo:
    video_string: str | None  # MSE codec string for the video, None if not supported
    audio: tuple[tuple[int, str], ...]  # (audio ordinal, codec name), in file order


def h264_codec_string(profile: str | None, level: int | None) -> str | None:
    """'avc1.PPCCLL' for Baseline, Main and High; None for anything MSE may not take."""
    profile_idc = {"Baseline": 0x42, "Constrained Baseline": 0x42, "Main": 0x4D, "High": 0x64}.get(profile or "")
    if profile_idc is None or not level or level <= 0 or level > 0xFF:
        return None
    return f"avc1.{profile_idc:02x}00{level:02x}"


def mse_audio_codec(codec_name: str, mode: str) -> str:
    """The codecs string part for the audio as it leaves this remux."""
    if mode == "aac":
        return "mp4a.40.2"
    return "mp4a.6b" if codec_name == "mp3" else "mp4a.40.2"


def audio_mode(codec_name: str) -> str:
    return "copy" if codec_name in COPY_AUDIO_CODECS else "aac"


def build_remux_argv(
    exe: str,
    source_url: str,
    audio_ordinal: int,
    start_s: float,
    codec_name: str,
    *,
    out: str = "pipe:1",
    probe_seconds: float | None = None,
) -> tuple[list[str], str]:
    """
    ffmpeg arguments for one remux session. Returns (argv, audio mode).

    The source timeline is kept (-copyts). The real output starts at the earliest
    packet of the selected streams, which is measured by `measure_start` with the same
    arguments and a short `probe_seconds` window written to a file.
    """
    mode = audio_mode(codec_name)
    argv = [exe, "-hide_banner", "-nostdin", "-loglevel", "error"]
    if start_s > 0:
        argv += ["-ss", f"{start_s:.3f}"]
    argv += ["-copyts", "-i", source_url, "-map", "0:v:0", "-map", f"0:a:{audio_ordinal}", "-sn", "-dn", "-c:v", "copy"]
    if mode == "copy":
        argv += ["-c:a", "copy"]
    else:
        argv += ["-c:a", "aac", "-b:a", "160k", "-ac", "2"]
    if probe_seconds is not None:
        # -copyts keeps absolute times, so the window end is absolute too (-to, not -t). -y: temp file exists.
        argv += ["-to", f"{start_s + probe_seconds:.3f}", "-y", "-f", "matroska", out]
    else:
        argv += ["-f", "mp4", "-movflags", MOVFLAGS, out]
    return argv, mode


async def measure_start(exe: str, source_url: str, audio_ordinal: int, start_s: float, codec_name: str) -> float | None:
    """
    Absolute source time of the first output sample for this start (None if nothing is left).

    Runs the real arguments for a short window and reads the first packet time per stream.
    The MP4 muxer shifts the output to start at 0, so the player offsets the timeline by this
    value. Costs one short ffmpeg run (about one GOP of source reads).
    """
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise RemuxUnavailable("ffprobe not found")
    fd, tmp_path = tempfile.mkstemp(suffix=".mkv")
    os.close(fd)
    try:
        argv, _ = build_remux_argv(exe, source_url, audio_ordinal, start_s, codec_name, out=tmp_path, probe_seconds=0.25)
        run = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            rc = await asyncio.wait_for(run.wait(), FFPROBE_TIMEOUT_S)
        except TimeoutError as exc:
            run.kill()
            await run.wait()
            raise RemuxUnavailable("start probe timed out") from exc
        if rc != 0:
            raise RemuxUnavailable("start probe failed")
        proc = await asyncio.create_subprocess_exec(
            ffprobe, "-v", "error", "-show_entries", "packet=stream_index,pts_time", "-of", "csv=p=0", tmp_path,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        out, _ = await asyncio.wait_for(proc.communicate(), FFPROBE_TIMEOUT_S)
        first: dict[str, float] = {}
        for line in out.decode(errors="replace").splitlines():
            parts = line.split(",")
            if len(parts) != 2 or parts[1] in ("", "N/A"):
                continue
            try:
                pts = float(parts[1])
            except ValueError:
                continue
            first[parts[0]] = min(pts, first.get(parts[0], pts))
        if not first:
            return None
        return min(first.values())
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def sanitize_log(text: str) -> str:
    """Remove URLs (they carry stream tokens) from anything written to logs."""
    return _SECRET_RE.sub("<source>", text)[-400:]


async def probe_source(source_url: str) -> SourceInfo:
    """Video and audio layout of a source. Raises RemuxUnavailable on any failure."""
    exe = shutil.which("ffprobe")
    if not exe:
        raise RemuxUnavailable("ffprobe not found")
    proc = await asyncio.create_subprocess_exec(
        exe, "-v", "error", "-show_streams", "-of", "json", source_url,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), FFPROBE_TIMEOUT_S)
    except TimeoutError as exc:
        proc.kill()
        await proc.wait()
        raise RemuxUnavailable("probe timed out") from exc
    if proc.returncode != 0:
        raise RemuxUnavailable("probe failed")
    try:
        streams = json.loads(out).get("streams", [])
    except (ValueError, AttributeError) as exc:
        raise RemuxUnavailable("probe output unreadable") from exc
    video = next(
        (s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")),
        None,
    )
    video_string = None
    if video and video.get("codec_name") == "h264":
        video_string = h264_codec_string(video.get("profile"), video.get("level"))
    audio_streams = [s for s in streams if s.get("codec_type") == "audio"][:MAX_AUDIO_TRACKS]
    audio = tuple((i, str(s.get("codec_name") or "")) for i, s in enumerate(audio_streams))
    return SourceInfo(video_string=video_string, audio=audio)


class RemuxLimiter:
    """Counts active remux sessions. Single event loop, so no lock is needed."""

    def __init__(self, limit: int):
        self.limit = limit
        self.active = 0

    def try_acquire(self) -> bool:
        if self.active >= self.limit:
            return False
        self.active += 1
        return True

    def release(self) -> None:
        self.active = max(0, self.active - 1)


async def stream_remux(argv: list[str], limiter: RemuxLimiter) -> AsyncIterator[bytes]:
    """Yield ffmpeg's fragmented MP4 output. The slot and the process are always released."""
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
    except OSError:
        limiter.release()
        raise RemuxUnavailable("ffmpeg could not start")

    stderr_buf = bytearray()

    async def drain_stderr() -> None:
        assert proc.stderr is not None
        while True:
            piece = await proc.stderr.read(4096)
            if not piece:
                return
            if len(stderr_buf) < 8192:
                stderr_buf.extend(piece)

    drain = asyncio.create_task(drain_stderr())
    started = time.monotonic()
    total = 0
    try:
        assert proc.stdout is not None
        while True:
            try:
                chunk = await asyncio.wait_for(proc.stdout.read(READ_CHUNK), IDLE_TIMEOUT_S)
            except TimeoutError:
                logger.warning("remux idle timeout after %d bytes", total)
                break
            if not chunk:
                break
            total += len(chunk)
            yield chunk
    finally:
        if proc.returncode is None:
            proc.kill()
        await proc.wait()
        drain.cancel()
        if proc.returncode not in (0, None, -9):
            logger.warning(
                "remux exit=%s bytes=%d secs=%.1f err=%s",
                proc.returncode, total, time.monotonic() - started,
                sanitize_log(stderr_buf.decode(errors="replace")),
            )
        limiter.release()

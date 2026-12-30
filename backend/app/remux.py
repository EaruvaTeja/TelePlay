"""On-demand audio-track remux (U3.2.1, decision O-55 option C).

The video is stream-copied and the chosen audio track is stream-copied (AAC or
MP3) or re-encoded to AAC stereo (anything else, e.g. AC-3 which MSE cannot
play in Chrome). The output is fragmented MP4 for Media Source Extensions.

Nothing is stored. One ffmpeg process runs per active alternate-track session,
and it is killed as soon as the client stops reading or disconnects.
"""

from __future__ import annotations

import asyncio
import contextlib
import itertools
import json
import logging
import os
import re
import shutil
import tempfile
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass

logger = logging.getLogger(__name__)

# Match the video containers accepted by upload classification. FFmpeg checks this before
# the demuxer reads headers (and before HLS could open another URL). MOV external data
# references are disabled by default; do not enable them on any of these inputs.
VIDEO_DEMUXERS = "mov,matroska,avi,mpegts,asf,asf_o,flv"

COPY_AUDIO_CODECS = frozenset({"aac", "mp3"})
MOVFLAGS = "frag_keyframe+empty_moov+default_base_moof"
READ_CHUNK = 64 * 1024
IDLE_TIMEOUT_S = 60.0  # no bytes from ffmpeg for this long → stop the session
FFPROBE_TIMEOUT_S = 20.0
# The seek-point probe (measure_start) reads the stream in many small range requests. At about 2 s of
# database checks per request (V2.2 logs), 20 s was too short for a far seek, so it gets its own limit.
START_PROBE_TIMEOUT_S = 60.0
PROBE_CACHE_TTL_S = 600.0
MAX_AUDIO_TRACKS = 16
PREEMPT_WAIT_S = 5.0  # how long a viewer waits for a stopped background job to release its slot
CONSUMER_STALL_S = 300.0  # no client read for this long → end the session and free the slot
WATCH_INTERVAL_S = 5.0
# ffmpeg exits 0 when the HTTP source ends early, so the log text is checked as well as the exit code.
_FAILURE_MARKERS = ("Stream ends prematurely", "Read error")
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


def _source_input_options(source_url: str) -> list[str]:
    """Permit the transport of the server's range URL, or a local file for offline callers."""
    if source_url.startswith("http://"):
        protocols = "http,tcp"
    elif source_url.startswith("https://"):
        protocols = "https,tls,tcp"
    else:
        protocols = "file"
    return ["-protocol_whitelist", protocols, "-format_whitelist", VIDEO_DEMUXERS]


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
    argv += ["-copyts", *_source_input_options(source_url), "-i", source_url, "-map", "0:v:0", "-map", f"0:a:{audio_ordinal}", "-sn", "-dn", "-c:v", "copy"]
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
            rc = await asyncio.wait_for(run.wait(), START_PROBE_TIMEOUT_S)
        except TimeoutError as exc:
            run.kill()
            await run.wait()
            raise RemuxUnavailable("start probe timed out") from exc
        if rc != 0:
            raise RemuxUnavailable("start probe failed")
        proc = await asyncio.create_subprocess_exec(
            ffprobe, "-v", "error", "-protocol_whitelist", "file", "-f", "matroska",
            "-show_entries", "packet=stream_index,pts_time", "-of", "csv=p=0", tmp_path,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), FFPROBE_TIMEOUT_S)
        except TimeoutError as exc:
            proc.kill()
            await proc.wait()
            raise RemuxUnavailable("packet probe timed out") from exc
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
        exe, "-v", "error", *_source_input_options(source_url), "-show_streams", "-of", "json", source_url,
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
    """
    Counts active FFmpeg slots. Single event loop, so no lock is needed.

    Two kinds of holder share the slots: viewers (remux sessions) and background jobs (subtitle
    extraction). A background job registers, per holder, how to stop it. A viewer that finds the
    slots full stops one background job and takes its slot. A background job never takes a slot
    while a viewer is waiting, so a freed slot always goes to the viewer first.
    """

    def __init__(self, limit: int):
        self.limit = limit
        self.active = 0
        self._background: dict[int, Callable[[], None]] = {}  # holder token -> how to stop that job
        self._viewers_waiting = 0
        self._tokens = itertools.count(1)

    def try_acquire(self) -> bool:
        if self.active >= self.limit:
            return False
        self.active += 1
        return True

    def release(self) -> None:
        self.active = max(0, self.active - 1)

    async def acquire_background(self, timeout_s: float) -> int | None:
        """A background job takes a slot when no viewer is waiting. Returns its holder token, or None on timeout."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout_s
        while True:
            if self._viewers_waiting == 0 and self.try_acquire():
                return next(self._tokens)
            if loop.time() >= deadline:
                return None
            await asyncio.sleep(0.2)

    def set_stop(self, token: int, stop: Callable[[], None]) -> None:
        """The background holder registers how to stop its job. Only its own entry is ever removed."""
        self._background[token] = stop

    def release_background(self, token: int) -> None:
        """Give back a background holder's slot and drop its stop callback (the job is finished or stopped)."""
        self._background.pop(token, None)
        self.release()

    async def acquire_viewer(self, wait_s: float = PREEMPT_WAIT_S) -> bool:
        """A viewer's remux request. If the slots are full and a background job holds one, that job is stopped."""
        if self.try_acquire():
            return True
        if not self._background:
            return False
        self._viewers_waiting += 1
        try:
            token = next(iter(self._background))
            stop = self._background.pop(token)
            stop()
            loop = asyncio.get_running_loop()
            deadline = loop.time() + wait_s
            while not self.try_acquire():
                if loop.time() >= deadline:
                    return False
                await asyncio.sleep(0.05)
            return True
        finally:
            self._viewers_waiting -= 1


class RemuxFailed(Exception):
    """The output ended before the source did: a read failed, ffmpeg failed, or the session was closed."""


class RemuxSession:
    """
    One ffmpeg process streaming fragmented MP4 to one client.

    The caller acquires the limiter slot before `start`. The slot is released when the child has
    been reaped, whichever side ends the session (client gone, consumer stalled, idle timeout,
    ffmpeg failure), so a cancelled request cannot leak it. `close` is idempotent.
    """

    def __init__(self, argv: list[str], limiter: RemuxLimiter, log_label: str = ""):
        self._argv = argv
        self._limiter = limiter
        self._log_label = log_label  # for the first-output timing line (file and track)
        self._t0 = time.perf_counter()
        self._first_output_logged = False
        self._proc: asyncio.subprocess.Process | None = None
        self._reaper: asyncio.Future[int] | None = None
        self._drain: asyncio.Task[None] | None = None
        self._watchdog: asyncio.Task[None] | None = None
        self._closed = False
        self._holds_slot = False
        self._last_pull = time.monotonic()
        self._stderr = bytearray()
        self.total = 0

    async def start(self) -> None:
        """Start ffmpeg. On failure nothing is left running and the caller still owns the slot."""
        try:
            self._proc = await asyncio.create_subprocess_exec(
                *self._argv, stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
        except OSError as exc:
            raise RemuxUnavailable("ffmpeg could not start") from exc
        self._holds_slot = True
        self._reaper = asyncio.ensure_future(self._proc.wait())
        # From here the session owns the slot: it is given back exactly once, when the child is reaped.
        self._reaper.add_done_callback(lambda _task: self._release_slot())
        self._drain = asyncio.ensure_future(self._drain_stderr())
        self._watchdog = asyncio.ensure_future(self._watch())

    def _release_slot(self) -> None:
        if self._holds_slot:
            self._holds_slot = False
            self._limiter.release()

    async def _drain_stderr(self) -> None:
        assert self._proc is not None and self._proc.stderr is not None
        while True:
            piece = await self._proc.stderr.read(4096)
            if not piece:
                return
            if len(self._stderr) < 8192:
                self._stderr.extend(piece)

    async def _watch(self) -> None:
        """Ends a session whose client stopped reading (for example, a stalled connection holding a slot)."""
        while not self._closed:
            await asyncio.sleep(WATCH_INTERVAL_S)
            if not self._closed and time.monotonic() - self._last_pull > CONSUMER_STALL_S:
                logger.warning("remux consumer stalled after %d bytes; ending session", self.total)
                await self.close()
                return

    async def chunks(self) -> AsyncIterator[bytes]:
        """Yield ffmpeg's output. Raises RemuxFailed when the output does not reach the real end."""
        assert self._proc is not None and self._proc.stdout is not None
        while True:
            self._last_pull = time.monotonic()
            if self._closed:
                raise RemuxFailed("session closed")
            try:
                chunk = await asyncio.wait_for(self._proc.stdout.read(READ_CHUNK), IDLE_TIMEOUT_S)
            except TimeoutError as exc:
                await self.close()
                raise RemuxFailed("idle timeout") from exc
            if not chunk:
                break
            if not self._first_output_logged:
                # Readiness is the first byte ffmpeg really produced, not the moment the process was created.
                self._first_output_logged = True
                logger.info(
                    "remux first output %s ready=%.0fms",
                    self._log_label or "-", (time.perf_counter() - self._t0) * 1000,
                )
            self.total += len(chunk)
            yield chunk
        # End of output: a clean exit that read the whole source is the only normal end.
        rc = await self._reaper if self._reaper is not None else None
        if self._drain is not None:
            with contextlib.suppress(Exception):
                await asyncio.wait_for(self._drain, 2.0)
        stderr_text = sanitize_log(self._stderr.decode(errors="replace"))
        if rc != 0 or any(marker in stderr_text for marker in _FAILURE_MARKERS):
            logger.warning("remux failed exit=%s bytes=%d err=%s", rc, self.total, stderr_text)
            raise RemuxFailed(f"ffmpeg exit={rc}")

    async def close(self) -> None:
        """Kill ffmpeg if it still runs, wait until it is reaped (the slot is released then)."""
        self._closed = True
        proc = self._proc
        if proc is not None and proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
        if self._reaper is not None:
            # Shielded: a cancelled caller must not stop the reap. The slot goes back here, not on a later
            # loop tick, so it is free as soon as close() returns; the done callback is only a backstop.
            await asyncio.shield(self._reaper)
            self._release_slot()
        if self._drain is not None:
            self._drain.cancel()

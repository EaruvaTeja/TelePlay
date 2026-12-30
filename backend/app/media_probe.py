"""Audio-track probe for uploaded media (W3.3.3).

Method (from a removed doc):
  * Build a sparse temporary file holding the first and last 8 MiB of the
    video (the middle stays a hole), then run ffprobe on it in a child process.
  * Matroska keeps track data at the start; MP4 with `moov` at the end needs
    the tail. A probe that fails is stored as [] and never blocks an upload.
  * No full-file fallback in this release: it would download the whole file
    on the 512 MB VPS for every rare failure. Such files store [].

Probing runs in a background task after the upload is saved, so the upload
reply is never delayed by Telegram reads or ffprobe.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import tempfile
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from sqlalchemy import update

from .config import get_settings
from .languages import LANGUAGE_NAMES, MAX_LANGUAGE_TAG_LENGTH, language_menu_name  # noqa: F401  (re-exported for callers)
from .database import async_session
from .models import File
from .remux import VIDEO_DEMUXERS

logger = logging.getLogger(__name__)

CHUNK_SIZE = 1024 * 1024  # Telegram stream granularity (1 MiB)
HEAD_CHUNKS = 8  # first 8 MiB
TAIL_CHUNKS = 8  # last 8 MiB
FFPROBE_TIMEOUT_S = 30  # per ffprobe run
TOTAL_TIMEOUT_S = 120  # download + ffprobe for one file
MAX_TRACKS = 16
PROBED_TYPES = ("video", "audio")
UPLOAD_DEMUXERS = VIDEO_DEMUXERS + ",aac,flac,mp3,ogg,wav"

FetchChunks = Callable[[int, int], Awaitable[bytes]]
"""fetch(start_chunk, limit_chunks) -> bytes. limit 0 means 'to the end'."""

Runner = Callable[[str], Awaitable["dict | None"]]


def find_ffprobe() -> str | None:
    """Resolve ffprobe from PATH or the common Windows winget package location."""
    exe = shutil.which("ffprobe")
    if exe:
        return exe

    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        winget_root = Path(local_app_data) / "Microsoft" / "WinGet" / "Packages"
        candidates = sorted(
            winget_root.glob("Gyan.FFmpeg*/ffmpeg-*-full_build/bin/ffprobe.exe"),
            reverse=True,
        )
        if candidates:
            return str(candidates[0])
    return None


def parse_audio_tracks(ffprobe_data: dict) -> list[dict[str, Any]]:
    """Turn ffprobe JSON into the audio_tracks list stored on the file row."""
    tracks: list[dict[str, Any]] = []
    audio_streams = [s for s in ffprobe_data.get("streams", []) if s.get("codec_type") == "audio"]
    for index, stream in enumerate(audio_streams[:MAX_TRACKS]):
        tags = stream.get("tags") or {}
        raw_lang = (tags.get("language") or "").strip().lower()
        language = raw_lang if raw_lang and raw_lang != "und" else None
        title = (tags.get("title") or "").strip()
        label = title or language_menu_name(language) or f"Track {index + 1}"
        disposition = stream.get("disposition") or {}
        channels = stream.get("channels")
        tracks.append(
            {
                "index": index,
                "label": label[:200],
                "language": language,
                "codec": stream.get("codec_name"),
                "channels": int(channels) if isinstance(channels, int) else None,
                "default": bool(disposition.get("default", 0)),
            }
        )
    return tracks


async def run_ffprobe(path: str) -> dict | None:
    """Run ffprobe in a child process. None on any failure or timeout."""
    exe = find_ffprobe()
    if exe is None:
        logger.warning("ffprobe not found on PATH; audio probe skipped")
        return None
    proc = await asyncio.create_subprocess_exec(
        exe,
        "-v", "error",
        "-protocol_whitelist", "file",
        "-format_whitelist", UPLOAD_DEMUXERS,
        "-print_format", "json",
        "-show_streams",
        "-show_format",
        path,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=FFPROBE_TIMEOUT_S)
    except (asyncio.TimeoutError, TimeoutError):
        proc.kill()
        await proc.wait()
        logger.warning("ffprobe timed out after %ss", FFPROBE_TIMEOUT_S)
        return None
    if proc.returncode != 0 or not out.strip():
        return None
    try:
        return json.loads(out)
    except ValueError:
        return None


async def probe_json_with_fetch(
    size: int,
    fetch: FetchChunks,
    runner: Runner = run_ffprobe,
) -> dict | None:
    """ffprobe JSON for a file of `size` bytes, reading only its head and tail via `fetch`.

    None when the probe cannot read the file. A fetch error propagates to the caller.
    """
    if size <= 0:
        return None
    if runner is run_ffprobe and find_ffprobe() is None:
        return None  # no ffprobe on this host: do not download the head and tail for nothing
    workdir = Path(tempfile.mkdtemp(prefix="hearth-probe-"))
    path = workdir / "probe.bin"
    try:
        with open(path, "wb") as handle:
            if size <= (HEAD_CHUNKS + TAIL_CHUNKS) * CHUNK_SIZE:
                handle.write(await fetch(0, 0))
            else:
                head = await fetch(0, HEAD_CHUNKS)
                handle.write(head)
                tail_start = (size - TAIL_CHUNKS * CHUNK_SIZE) // CHUNK_SIZE
                tail = await fetch(tail_start, 0)
                handle.seek(tail_start * CHUNK_SIZE)
                handle.write(tail)
            handle.truncate(size)
        return await runner(str(path)) or None
    finally:
        for leftover in workdir.glob("*"):
            leftover.unlink(missing_ok=True)
        workdir.rmdir()


async def probe_with_fetch(
    size: int,
    fetch: FetchChunks,
    runner: Runner = run_ffprobe,
) -> list[dict[str, Any]]:
    """Audio tracks of a file of `size` bytes. [] when the probe cannot read the file."""
    data = await probe_json_with_fetch(size, fetch, runner)
    return parse_audio_tracks(data) if data else []


# Text subtitle codecs that ffmpeg can turn into WebVTT (image subtitles such as PGS are skipped).
TEXT_SUBTITLE_CODECS = frozenset({"subrip", "ass", "ssa", "webvtt"})


def is_matroska(data: dict) -> bool:
    """Only Matroska/WebM is extracted: its tracks sit in the head and it can be read as a pipe."""
    return "matroska" in str((data.get("format") or {}).get("format_name") or "")


def parse_text_subtitles(data: dict) -> list[dict[str, Any]]:
    """Every text subtitle stream, each with its ffmpeg subtitle ordinal (0:s:N) and a menu label.

    Every language is kept (owner rule, 27-12-2026: show all available subtitles). The label is the
    stream title, else the language tag, else "Subtitle n". When several tracks share a label, each
    gets "(Track n)" so every row stays separate.
    """
    raw = [s for s in data.get("streams", []) if s.get("codec_type") == "subtitle"]
    found: list[dict[str, Any]] = []
    for ordinal, stream in enumerate(raw):
        codec = str(stream.get("codec_name") or "")
        if codec not in TEXT_SUBTITLE_CODECS:
            continue
        tags = stream.get("tags") or {}
        raw_lang = (tags.get("language") or "").strip().lower()
        language = raw_lang if raw_lang and raw_lang != "und" else None
        if language and len(language) > MAX_LANGUAGE_TAG_LENGTH:
            language = None  # a tag the table cannot store is treated as missing, so the track is kept, not dropped
        title = (tags.get("title") or "").strip()
        label = (title or language_menu_name(language) or f"Subtitle {ordinal + 1}")[:200]
        found.append({"ordinal": ordinal, "codec": codec, "label": label, "language": language})
    return _unique_labels(found)


MAX_LABEL = 200


def _unique_labels(found: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Make every label unique, case-insensitively, while keeping each track as its own entry.

    Bases are cut to MAX_LABEL first. Labels that occur once keep their base and are reserved before
    anything else, so a title that already reads like "X (Track 1)" is never overwritten. Labels that
    occur more than once get "(Track n)" with the base shortened to leave room for the suffix, and n
    skips any name already in use.
    """
    for item in found:
        item["label"] = item["label"][:MAX_LABEL]
    groups: dict[str, list[dict[str, Any]]] = {}
    for item in found:
        groups.setdefault(item["label"].lower(), []).append(item)
    used = {key for key, members in groups.items() if len(members) == 1}
    for key, members in groups.items():
        if len(members) == 1:
            continue
        base = members[0]["label"]
        number = 0
        for item in members:
            number += 1
            while True:
                suffix = f" (Track {number})"
                candidate = f"{base[:MAX_LABEL - len(suffix)]}{suffix}"
                if candidate.lower() not in used:
                    break
                number += 1
            used.add(candidate.lower())
            item["label"] = candidate
    return found


async def probe_telegram_json(message: Any, size: int) -> dict | None:
    """ffprobe JSON for a storage-channel message, reading chunks through the Telegram client."""
    from .telegram import tg_client  # local import: keeps this module import-light

    async def fetch(start_chunk: int, limit_chunks: int) -> bytes:
        buf = bytearray()
        async for part in tg_client.stream_media(message, offset=start_chunk, limit=limit_chunks):
            buf.extend(part)
        return bytes(buf)

    return await probe_json_with_fetch(size, fetch)


async def probe_telegram_message(message: Any, size: int) -> list[dict[str, Any]]:
    """Audio tracks of a storage-channel message."""
    data = await probe_telegram_json(message, size)
    return parse_audio_tracks(data) if data else []


async def store_audio_tracks(file_row_id: int, tracks: list[dict[str, Any]]) -> None:
    async with async_session() as db:
        await db.execute(update(File).where(File.id == file_row_id).values(audio_tracks=tracks))
        await db.commit()


async def store_video_string(file_row_id: int, video_string: str) -> None:
    async with async_session() as db:
        await db.execute(update(File).where(File.id == file_row_id).values(video_string=video_string))
        await db.commit()


async def store_probe_result(file_row_id: int, data: dict | None) -> None:
    """Store audio tracks, then the video string, both from ONE probe result (U3.3.2).

    The video string is written only after the audio write succeeded, and only when this probe can tell it.
    So a stored video string always comes with the audio tracks of the same probe.

    No result (ffprobe missing, timeout, unreadable file) stores NOTHING: audio_tracks stays NULL, which
    means "not probed". Storing [] here would record a file as having no audio tracks for good, because
    nothing re-probes a file that already has a value. A probe that ran and found no audio writes [].
    """
    if not data:
        return
    tracks = parse_audio_tracks(data)
    await store_audio_tracks(file_row_id, tracks)
    video = parse_video_string(data)
    if video is not None:
        await store_video_string(file_row_id, video)


def parse_video_string(ffprobe_data: dict) -> str | None:
    """MSE codec string of the first real video stream, for the audio-switch route (U3.3.2).

    Three answers: a codec string (H.264 with known profile and level); "" when the video is definitely not
    switchable (a known non-H.264 codec); None when this probe cannot tell (no video stream found, or H.264
    whose profile or level is missing). None is stored as NULL, so the route probes that file live.
    """
    from .remux import h264_codec_string  # local import: keeps media_probe import-light

    streams = ffprobe_data.get("streams", [])
    video = next(
        (s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")),
        None,
    )
    if video is None:
        return None
    if video.get("codec_name") != "h264":
        return ""
    return h264_codec_string(video.get("profile"), video.get("level"))


async def run_audio_probe(
    file_row_id: int,
    probe: Callable[[], Awaitable[list[dict[str, Any]]]],
) -> list[dict[str, Any]]:
    """Run one probe and store the result. Any failure stores []. Returns what was stored."""
    try:
        tracks = await asyncio.wait_for(probe(), timeout=TOTAL_TIMEOUT_S)
    except Exception as exc:  # noqa: BLE001 — a probe must never fail the upload
        logger.warning("Audio probe failed for file %s (%s)", file_row_id, type(exc).__name__)
        tracks = []
    try:
        await store_audio_tracks(file_row_id, tracks)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Storing audio tracks failed for file %s (%s)", file_row_id, type(exc).__name__)
    return tracks


# Embedded subtitle tracks taken from one upload. Each costs one FFmpeg output, one storage send and one row,
# so the cap bounds the work one upload can add to the shared queues (CodeRabbit, PR 174).
MAX_EMBEDDED_TRACKS = 8


async def probe_and_store(file_row_id: int, size: int, message: Any) -> list[dict[str, Any]]:
    """One ffprobe run per upload: store audio tracks and video string, then return the embedded text
    subtitle tracks to extract (empty when there are none, the file is not Matroska, or extraction is off)."""
    try:
        data = await asyncio.wait_for(probe_telegram_json(message, size), timeout=TOTAL_TIMEOUT_S)
    except Exception as exc:  # noqa: BLE001 — a probe must never fail the upload
        logger.warning("Media probe failed for file %s (%s)", file_row_id, type(exc).__name__)
        data = None
    try:
        await store_probe_result(file_row_id, data)
    except Exception as exc:  # noqa: BLE001 — a failed write leaves the video string NULL: the route probes live
        logger.warning("Storing probe result failed for file %s (%s)", file_row_id, type(exc).__name__)

    if not data or not is_matroska(data) or not get_settings().embedded_subtitles_enabled:
        return []
    found = parse_text_subtitles(data)
    if len(found) > MAX_EMBEDDED_TRACKS:
        # Container order decides which tracks are kept. The rest are not extracted (documented limit).
        logger.warning(
            "File %s has %d text subtitle tracks; only the first %d are extracted",
            file_row_id, len(found), MAX_EMBEDDED_TRACKS,
        )
    return found[:MAX_EMBEDDED_TRACKS]


async def _extract_embedded(file_row_id: int, size: int, message: Any, subtitles: list[dict[str, Any]]) -> None:
    from .embedded_subtitles import run_embedded_extraction  # local import: ffmpeg path only when needed

    await run_embedded_extraction(file_row_id, size, message, subtitles)


async def run_media_probe(file_row_id: int, size: int, message: Any) -> None:
    """Probe, store, then extract embedded subtitles (both steps, no gates: used by tests and direct callers)."""
    subtitles = await probe_and_store(file_row_id, size, message)
    if subtitles:
        await _extract_embedded(file_row_id, size, message, subtitles)


_background: set[asyncio.Task] = set()


# One probe at a time: each probe holds an 8 MiB head and a tail copy on the bot client. A burst of
# forwarded videos must queue here instead of building several buffers at once (memory budget).
_probe_gate = asyncio.Semaphore(1)
# Extraction has its own gate, so a long subtitle job never holds up audio probes of later uploads.
_extract_gate = asyncio.Semaphore(1)


async def _gated_probe(file_row_id: int, size: int, message: Any) -> None:
    async with _probe_gate:
        subtitles = await probe_and_store(file_row_id, size, message)
    if subtitles:
        async with _extract_gate:
            await _extract_embedded(file_row_id, size, message, subtitles)


def schedule_audio_probe(file_row_id: int, size: int, message: Any) -> None:
    """Fire-and-forget probe for a newly saved upload (W3.3.3, W3.2.3 embedded subtitles)."""
    task = asyncio.create_task(_gated_probe(file_row_id, size, message))
    _background.add(task)
    task.add_done_callback(_background.discard)

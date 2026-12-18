"""Audio-track probe for uploaded media (W3.3.3).

Method (from docs/frontend/v2-spec/AUDIO_SUBTITLE_SPIKE.md):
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

from .database import async_session
from .models import File

logger = logging.getLogger(__name__)

CHUNK_SIZE = 1024 * 1024  # Telegram stream granularity (1 MiB)
HEAD_CHUNKS = 8  # first 8 MiB
TAIL_CHUNKS = 8  # last 8 MiB
FFPROBE_TIMEOUT_S = 30  # per ffprobe run
TOTAL_TIMEOUT_S = 120  # download + ffprobe for one file
MAX_TRACKS = 16
PROBED_TYPES = ("video", "audio")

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
        label = title or language or f"Track {index + 1}"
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


async def probe_with_fetch(
    size: int,
    fetch: FetchChunks,
    runner: Runner = run_ffprobe,
) -> list[dict[str, Any]]:
    """Probe a file of `size` bytes, reading only its head and tail via `fetch`.

    Returns [] when the probe cannot read the file. Never raises for probe
    failures (a fetch error propagates to the caller, which stores []).
    """
    if size <= 0:
        return []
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
        data = await runner(str(path))
        if not data:
            return []
        return parse_audio_tracks(data)
    finally:
        for leftover in workdir.glob("*"):
            leftover.unlink(missing_ok=True)
        workdir.rmdir()


async def probe_telegram_message(message: Any, size: int) -> list[dict[str, Any]]:
    """Probe a storage-channel message, reading chunks through the Telegram client."""
    from .telegram import tg_client  # local import: keeps this module import-light

    async def fetch(start_chunk: int, limit_chunks: int) -> bytes:
        buf = bytearray()
        async for part in tg_client.stream_media(message, offset=start_chunk, limit=limit_chunks):
            buf.extend(part)
        return bytes(buf)

    return await probe_with_fetch(size, fetch)


async def store_audio_tracks(file_row_id: int, tracks: list[dict[str, Any]]) -> None:
    async with async_session() as db:
        await db.execute(update(File).where(File.id == file_row_id).values(audio_tracks=tracks))
        await db.commit()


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


_background: set[asyncio.Task] = set()


def schedule_audio_probe(file_row_id: int, size: int, message: Any) -> None:
    """Fire-and-forget probe for a newly saved upload (W3.3.3)."""
    task = asyncio.create_task(
        run_audio_probe(file_row_id, lambda: probe_telegram_message(message, size))
    )
    _background.add(task)
    task.add_done_callback(_background.discard)

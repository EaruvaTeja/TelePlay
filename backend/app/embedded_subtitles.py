"""Embedded English subtitles (U3.2.3, decision O-50).

For a Matroska upload that has English text subtitle tracks, ffmpeg reads the file once: the
bytes come from Telegram in order and go into a pipe, and each English track is written as
WebVTT with its container timestamps (-copyts). Each output is sent to the storage channel
like a sidecar and gets a `source="embedded"` row. Nothing stays on the VPS beyond a temporary
work directory, which is removed at the end.

Cost: one full read of the file per upload that has such tracks (not per play). The run waits
for a shared FFmpeg slot, so it never runs beside a remux session (O-55 one-process cap).
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import tempfile
from collections.abc import AsyncIterator, Callable
from contextlib import suppress
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

OUTPUT_LIMIT_BYTES = 1024 * 1024  # -fs per track: subtitle files are small
EXTRACT_TIMEOUT_S = 900.0  # whole read of one file
SLOT_WAIT_S = 600.0  # how long an upload's extraction waits for a free FFmpeg slot
MAX_ATTEMPTS = 3  # a viewer may stop an extraction; it is retried from the start this many times


def build_extract_argv(exe: str, tracks: list[dict[str, Any]], outputs: dict[int, str]) -> list[str]:
    """ffmpeg arguments: one pipe in, one WebVTT output per English track (0:s:N)."""
    argv = [exe, "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-copyts", "-i", "pipe:0"]
    for track in tracks:
        ordinal = track["ordinal"]
        argv += [
            "-map", f"0:s:{ordinal}", "-c:s", "webvtt",
            "-fs", str(OUTPUT_LIMIT_BYTES), "-f", "webvtt", outputs[ordinal],
        ]
    return argv


def _usable_vtt(path: str) -> bool:
    """A file is kept only when it has the WebVTT header and at least one cue."""
    p = Path(path)
    if not p.is_file() or p.stat().st_size == 0:
        return False
    head = p.read_bytes()[:OUTPUT_LIMIT_BYTES]
    return head.startswith(b"WEBVTT") and b"-->" in head


async def extract_embedded_tracks(
    exe: str,
    chunks: AsyncIterator[bytes],
    tracks: list[dict[str, Any]],
    workdir: Path,
    on_process: Callable[[asyncio.subprocess.Process], None] | None = None,
) -> dict[int, str]:
    """Run ffmpeg over the streamed source. Returns {ordinal: path} for usable outputs only.

    Any failure (source stream error, ffmpeg exit code, timeout) returns {}: a partial subtitle
    track would be wrong, so nothing is kept.
    """
    outputs = {t["ordinal"]: str(workdir / f"track-{t['ordinal']}.vtt") for t in tracks}
    log_path = workdir / "ffmpeg.log"
    feed_error: BaseException | None = None
    with open(log_path, "wb") as log:
        proc = await asyncio.create_subprocess_exec(
            *build_extract_argv(exe, tracks, outputs),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=log,
        )
        if on_process is not None:
            on_process(proc)

        async def feed() -> None:
            nonlocal feed_error
            assert proc.stdin is not None
            try:
                async for chunk in chunks:
                    proc.stdin.write(chunk)
                    await proc.stdin.drain()
            except (BrokenPipeError, ConnectionResetError):
                # ffmpeg stopped reading; its exit code decides the outcome.
                pass
            except Exception as exc:  # noqa: BLE001 — a failed source read makes the output incomplete
                feed_error = exc
            finally:
                with suppress(Exception):
                    proc.stdin.close()

        feeder = asyncio.ensure_future(feed())
        try:
            rc = await asyncio.wait_for(proc.wait(), EXTRACT_TIMEOUT_S)
        except TimeoutError:
            proc.kill()
            await proc.wait()
            logger.warning("embedded subtitle extraction timed out")
            return {}
        finally:
            feeder.cancel()
            await asyncio.gather(feeder, return_exceptions=True)

    if rc != 0 or feed_error is not None:
        logger.warning("embedded subtitle extraction failed (exit=%s, source=%s)", rc, type(feed_error).__name__ if feed_error else "ok")
        return {}
    return {ordinal: path for ordinal, path in outputs.items() if _usable_vtt(path)}


async def store_embedded_track(file_row_id: int, track: dict[str, Any], path: str) -> bool:
    """Send one extracted track to the storage channel and record it. False when it was not kept."""
    from .config import get_settings
    from .subtitles import insert_embedded_row
    from .telegram import delete_from_storage_channel, tg_client

    sent = await tg_client.send_document(
        chat_id=get_settings().telegram_storage_channel_id,
        document=path,
        file_name=f"embedded-{file_row_id}-{track['ordinal']}.vtt",
    )
    telegram_file_id = sent.document.file_id if getattr(sent, "document", None) else None
    kept = await insert_embedded_row(
        file_row_id,
        label=track["label"],
        language=track.get("language"),
        codec=track.get("codec"),
        channel_message_id=sent.id,
        telegram_file_id=telegram_file_id,
    )
    if not kept:
        # The video is gone, or the label is already attached: do not leave an orphan message behind.
        await delete_from_storage_channel(sent.id)
    return kept


async def run_embedded_extraction(
    file_row_id: int,
    size: int,
    message: Any,
    tracks: list[dict[str, Any]],
) -> int:
    """Extract and store the English tracks of one upload. Returns how many rows were stored.

    Never raises: this runs after the upload has been answered and must not affect it.
    """
    from .routers.streaming import remux_limiter  # the one shared FFmpeg slot pool (O-55)
    from .telegram import tg_client

    exe = shutil.which("ffmpeg")
    if exe is None:
        logger.warning("ffmpeg not found; embedded subtitles skipped for file %s", file_row_id)
        return 0

    workdir = Path(tempfile.mkdtemp(prefix="hearth-subs-"))
    try:
        async def chunks() -> AsyncIterator[bytes]:
            async for part in tg_client.stream_media(message):
                yield part

        outputs: dict[int, str] = {}
        for attempt in range(1, MAX_ATTEMPTS + 1):
            if not await remux_limiter.acquire_wait(SLOT_WAIT_S):
                logger.warning("no free FFmpeg slot for embedded subtitles of file %s", file_row_id)
                return 0
            job: dict[str, Any] = {"proc": None, "stopped": False}

            def stop(job: dict[str, Any] = job) -> None:
                # A viewer took the slot: stop this job if it still runs. Its slot comes back when it is reaped.
                proc = job["proc"]
                if proc is None or proc.returncode is not None:
                    return
                job["stopped"] = True
                with suppress(ProcessLookupError):
                    proc.kill()

            remux_limiter.set_preemptible(stop)
            try:
                outputs = await extract_embedded_tracks(
                    exe, chunks(), tracks, workdir, on_process=lambda p, job=job: job.update(proc=p),
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("embedded subtitle extraction error for file %s (%s)", file_row_id, type(exc).__name__)
                outputs = {}
            finally:
                remux_limiter.clear_preemptible()
                remux_limiter.release()  # the slot is free before the uploads start
            if not job["stopped"]:
                break
            logger.info("embedded subtitles for file %s stopped for a viewer (attempt %d)", file_row_id, attempt)
            outputs = {}

        stored = 0
        for track in tracks:
            path = outputs.get(track["ordinal"])
            if path is None:
                continue
            try:
                if await store_embedded_track(file_row_id, track, path):
                    stored += 1
            except Exception as exc:  # noqa: BLE001
                logger.warning("storing embedded subtitle for file %s failed (%s)", file_row_id, type(exc).__name__)
        return stored
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

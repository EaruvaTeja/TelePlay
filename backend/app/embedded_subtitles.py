"""Embedded text subtitles (U3.2.3, decision O-50; every language since 27-12-2026).

For a Matroska upload that has text subtitle tracks, ffmpeg reads the file once: the
bytes come from Telegram in order and go into a pipe, and each text track is written as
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

from .subtitles import MAX_SUBTITLE_BYTES
from .mkv_subtitles import MatroskaError, SubtitleBudgetExceeded, read_subrip_tracks

logger = logging.getLogger(__name__)

OUTPUT_LIMIT_BYTES = 1024 * 1024  # -fs per track: subtitle files are small
EXTRACT_TIMEOUT_S = 900.0  # whole read of one file
SLOT_WAIT_S = 600.0  # how long an upload's extraction waits for a free FFmpeg slot
MAX_ATTEMPTS = 3  # a viewer may stop an extraction; it is retried from the start this many times


def build_extract_argv(exe: str, tracks: list[dict[str, Any]], outputs: dict[int, str]) -> list[str]:
    """ffmpeg arguments: one pipe in, one WebVTT output per text track (0:s:N)."""
    argv = [exe, "-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-copyts", "-i", "pipe:0"]
    for track in tracks:
        ordinal = track["ordinal"]
        argv += [
            "-map", f"0:s:{ordinal}", "-c:s", "webvtt",
            "-fs", str(OUTPUT_LIMIT_BYTES), "-f", "webvtt", outputs[ordinal],
        ]
    return argv


def _usable_vtt(path: str) -> bool:
    """A file is kept only when it is within the serving limit, has the WebVTT header and at least one cue."""
    p = Path(path)
    if not p.is_file():
        return False
    size = p.stat().st_size
    if size == 0 or size > MAX_SUBTITLE_BYTES:
        return False
    data = p.read_bytes()  # bounded by the check above
    return data.startswith(b"WEBVTT") and b"-->" in data


async def extract_embedded_tracks(
    exe: str,
    chunks: AsyncIterator[bytes],
    tracks: list[dict[str, Any]],
    workdir: Path,
    size: int,
    on_process: Callable[[asyncio.subprocess.Process], None] | None = None,
) -> dict[int, str]:
    """Run ffmpeg over the streamed source. Returns {ordinal: path} for usable outputs only.

    Any failure (source stream error, short source, ffmpeg exit code, timeout) returns {}: a partial
    subtitle track would be wrong, so nothing is kept. `size` is the file's Telegram size: the
    Telegram client can end a stream early without raising, so the byte count is checked too.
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
            fed = 0
            try:
                async for chunk in chunks:
                    proc.stdin.write(chunk)
                    await proc.stdin.drain()
                    fed += len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                # ffmpeg stopped reading; its exit code decides the outcome.
                pass
            except Exception as exc:  # noqa: BLE001 — a failed source read makes the output incomplete
                feed_error = exc
            else:
                # The source ended normally: it must have delivered the whole file.
                if size and fed < size:
                    feed_error = IOError(f"source ended at {fed} of {size} bytes")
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
            # A cancelled run (shutdown, a task cancel) must not leave ffmpeg behind: the FFmpeg slot is released
            # by the caller right after this returns, so the process has to be gone first (O-55 one-process cap).
            if proc.returncode is None:
                with suppress(ProcessLookupError):
                    proc.kill()
                with suppress(Exception):
                    await asyncio.wait_for(proc.wait(), 5.0)

    if rc != 0 or feed_error is not None:
        logger.warning("embedded subtitle extraction failed (exit=%s, source=%s)", rc, type(feed_error).__name__ if feed_error else "ok")
        return {}
    return {ordinal: path for ordinal, path in outputs.items() if _usable_vtt(path)}


async def store_embedded_track(file_row_id: int, track: dict[str, Any], path: str) -> bool:
    """Send one extracted track to the storage channel and record it. False when it was not kept."""
    from .config import get_settings
    from .subtitles import find_embedded_row, insert_embedded_row
    from .telegram import delete_from_storage_channel, tg_client

    sent = await tg_client.send_document(
        chat_id=get_settings().telegram_storage_channel_id,
        document=path,
        file_name=f"embedded-{file_row_id}-{track['ordinal']}.vtt",
    )
    telegram_file_id = sent.document.file_id if getattr(sent, "document", None) else None
    try:
        kept = await insert_embedded_row(
            file_row_id,
            label=track["label"],
            language=track.get("language"),
            codec=track.get("codec"),
            channel_message_id=sent.id,
            telegram_file_id=telegram_file_id,
        )
    except Exception as exc:  # noqa: BLE001 — the commit may or may not have happened
        try:
            kept = await find_embedded_row(file_row_id, sent.id)
        except Exception:  # noqa: BLE001
            # Unknown outcome: keep the storage message rather than risk deleting a committed row's file.
            logger.warning("embedded subtitle row unreconciled for file %s (%s); storage message %s kept",
                           file_row_id, type(exc).__name__, sent.id)
            return False
    if not kept:
        # The video is gone, or the label is already attached: do not leave an orphan message behind.
        await delete_from_storage_channel(sent.id)
    return kept


async def _extract_subrip_outputs(
    file_row_id: int,
    size: int,
    chunks: Callable[[], AsyncIterator[bytes]],
    tracks: list[dict[str, Any]],
    workdir: Path,
) -> dict[int, str] | None:
    """SubRip tracks read by the pure-Python reader: no ffmpeg and no FFmpeg slot, so a viewer never stops it.

    Returns None when this reader does not handle the file (the caller then runs ffmpeg). Returns {} on a
    failed or short source, or when the shared cue budget is exhausted.
    """
    fed = 0

    async def counted() -> AsyncIterator[bytes]:
        nonlocal fed
        source = chunks()
        try:
            async for part in source:
                fed += len(part)
                yield part
        finally:
            await source.aclose()  # close the Telegram stream even when the reader stops early

    stream = counted()
    try:
        # The probe selects at most eight tracks; enforce the serving limit while encoding each one.
        texts = await read_subrip_tracks(
            stream, [t["ordinal"] for t in tracks], max_output_bytes=MAX_SUBTITLE_BYTES,
        )
    except SubtitleBudgetExceeded as exc:
        logger.warning("embedded subtitles skipped for file %s (%s)", file_row_id, exc)
        return {}
    except MatroskaError as exc:
        logger.info("embedded subtitles for file %s: ffmpeg path used (%s)", file_row_id, exc)
        return None
    except Exception as exc:  # noqa: BLE001 — a failed source read makes the output incomplete
        logger.warning("embedded subtitle read failed for file %s (%s)", file_row_id, type(exc).__name__)
        return {}
    finally:
        await stream.aclose()
    if size and fed < size:
        logger.warning("embedded subtitles: source ended at %d of %d bytes for file %s", fed, size, file_row_id)
        return {}
    outputs: dict[int, str] = {}
    try:
        for ordinal, text in texts.items():
            path = workdir / f"track-{ordinal}.vtt"
            path.write_bytes(text)
            if _usable_vtt(str(path)):
                outputs[ordinal] = str(path)
    except OSError as exc:  # the caller promises not to raise; a full disk leaves no subtitle
        logger.warning("embedded subtitles for file %s: could not write output (%s)", file_row_id, type(exc).__name__)
        return {}
    return outputs


async def run_embedded_extraction(
    file_row_id: int,
    size: int,
    message: Any,
    tracks: list[dict[str, Any]],
) -> int:
    """Extract and store the text tracks of one upload. Returns how many rows were stored.

    Never raises: this runs after the upload has been answered and must not affect it.
    """
    from .routers.streaming import remux_limiter  # the one shared FFmpeg slot pool (O-55)
    from .telegram import tg_client

    exe = shutil.which("ffmpeg")
    all_subrip = bool(tracks) and all(t.get("codec") == "subrip" for t in tracks)
    if exe is None and not all_subrip:
        logger.warning("ffmpeg not found; embedded subtitles skipped for file %s", file_row_id)
        return 0

    workdir = Path(tempfile.mkdtemp(prefix="hearth-subs-"))
    try:
        async def chunks() -> AsyncIterator[bytes]:
            async for part in tg_client.stream_media(message):
                yield part

        python_outputs = (
            await _extract_subrip_outputs(file_row_id, size, chunks, tracks, workdir) if all_subrip else None
        )
        outputs: dict[int, str] = {}
        if python_outputs is not None:
            outputs = python_outputs
        elif exe is None:
            logger.warning("ffmpeg not found; embedded subtitles skipped for file %s", file_row_id)
            return 0
        else:
            for attempt in range(1, MAX_ATTEMPTS + 1):
                token = await remux_limiter.acquire_background(SLOT_WAIT_S)
                if token is None:
                    logger.warning("no free FFmpeg slot for embedded subtitles of file %s", file_row_id)
                    return 0
                job: dict[str, Any] = {"proc": None, "stop": False, "killed": False}

                def kill_job(job: dict[str, Any] = job) -> None:
                    job["killed"] = True
                    with suppress(ProcessLookupError):
                        job["proc"].kill()

                def on_process(proc: asyncio.subprocess.Process, job: dict[str, Any] = job) -> None:
                    job["proc"] = proc
                    if job["stop"]:  # a viewer asked for the slot before the process existed
                        kill_job()

                def stop(job: dict[str, Any] = job) -> None:
                    # A viewer takes the slot: the request is recorded even when no process exists yet.
                    job["stop"] = True
                    proc = job["proc"]
                    if proc is not None and proc.returncode is None:
                        kill_job()

                remux_limiter.set_stop(token, stop)
                try:
                    outputs = await extract_embedded_tracks(
                        exe, chunks(), tracks, workdir, size, on_process=on_process,
                    )
                except Exception as exc:  # noqa: BLE001
                    logger.warning("embedded subtitle extraction error for file %s (%s)", file_row_id, type(exc).__name__)
                    outputs = {}
                finally:
                    # extract_embedded_tracks has waited for the process to be reaped before this point.
                    remux_limiter.release_background(token)
                if not job["killed"]:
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

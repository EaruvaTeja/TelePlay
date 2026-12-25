"""Backfill files.audio_tracks for rows uploaded before W3.3.3 (resumable).

Selects video/audio rows whose audio_tracks is still NULL (never probed),
in batches of --batch-size, pausing --pause seconds between files. Every
processed row gets a value ([] on failure), so re-running resumes where it
stopped and never retries the same row in a loop. A row whose Telegram
message is gone is left NULL and skipped for this run.

Usage (run on the VPS, off-peak, after `migrate_v2.py`):
  python scripts/probe_media.py --dry-run          # list what would be probed
  python scripts/probe_media.py --batch-size 5 --pause 3

A real run starts the Telegram client. Stop the hearth service first so two
sessions do not share the bot session file (runbook W11.7.1).
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

_loop = asyncio.new_event_loop()
asyncio.set_event_loop(_loop)

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select  # noqa: E402

from app import models as _models  # noqa: E402,F401
from app.database import async_session  # noqa: E402
from app.media_probe import (  # noqa: E402
    PROBED_TYPES,
    parse_audio_tracks,
    probe_telegram_json,
    store_probe_result,
)
from app.models import File  # noqa: E402


async def _pending_batch(after_id: int, limit: int) -> list[tuple[int, int, int]]:
    async with async_session() as db:
        rows = await db.execute(
            select(File.id, File.channel_message_id, File.file_size)
            .where(File.audio_tracks.is_(None), File.file_type.in_(PROBED_TYPES), File.id > after_id)
            .order_by(File.id)
            .limit(limit)
        )
        return [(r.id, r.channel_message_id, r.file_size) for r in rows.all()]


async def run(batch_size: int, pause: float, dry_run: bool) -> int:
    if dry_run:
        total = 0
        after = 0
        while True:
            batch = await _pending_batch(after, batch_size)
            if not batch:
                break
            for file_id, channel_message_id, size in batch:
                print(f"would probe file id={file_id} message={channel_message_id} size={size}")
                total += 1
                after = file_id
        print(f"Dry run: {total} file(s) would be probed. No changes made.")
        return 0

    from app.telegram import get_message_from_channel, start_one_client, stop_all_clients, tg_client

    await start_one_client(tg_client, is_main=True)
    probed = skipped = 0
    after = 0
    try:
        while True:
            batch = await _pending_batch(after, batch_size)
            if not batch:
                break
            for file_id, channel_message_id, size in batch:
                after = file_id
                message = await get_message_from_channel(channel_message_id)
                if message is None:
                    print(f"skip file id={file_id}: Telegram message missing")
                    skipped += 1
                    continue
                try:
                    data = await asyncio.wait_for(probe_telegram_json(message, size), timeout=120)
                except Exception as exc:  # noqa: BLE001
                    print(f"probe failed file id={file_id} ({type(exc).__name__}); stored []")
                    data = None
                await store_probe_result(file_id, data)
                probed += 1
                print(f"probed file id={file_id}: {len(parse_audio_tracks(data)) if data else 0} audio track(s)")
                await asyncio.sleep(pause)
    finally:
        await stop_all_clients()
    print(f"Done. probed={probed} skipped={skipped}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--batch-size", type=int, default=5)
    parser.add_argument("--pause", type=float, default=3.0, help="seconds between files")
    args = parser.parse_args(argv)
    if args.batch_size < 1:
        parser.error("--batch-size must be at least 1")
    try:
        return _loop.run_until_complete(run(args.batch_size, args.pause, args.dry_run))
    finally:
        _loop.close()


if __name__ == "__main__":
    raise SystemExit(main())

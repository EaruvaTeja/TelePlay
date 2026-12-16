"""V2 schema migration (W3.3.2). Idempotent; safe to run more than once.

Adds:
  * files.audio_tracks  (nullable JSONB on Postgres, JSON elsewhere)
  * file_subtitles      (new table, created from Base.metadata)

Usage:
  python scripts/migrate_v2.py --dry-run   # print planned work, change nothing
  python scripts/migrate_v2.py             # apply

Prints the row count of `files` before and after. init_db() does NOT add
columns to existing tables, so until this runs, scripts/verify_schema.py
reports the missing objects (pre-boot check, runbook B6).
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import inspect, text  # noqa: E402
from sqlalchemy.engine import Connection  # noqa: E402

from app import models as _models  # noqa: E402,F401
from app.database import Base, engine  # noqa: E402


def plan(connection: Connection) -> list[str]:
    """Return the statements that would run, given the live schema. No writes."""
    statements: list[str] = []
    inspector = inspect(connection)
    existing_tables = set(inspector.get_table_names())

    if "files" in existing_tables:
        columns = {c["name"] for c in inspector.get_columns("files")}
        if "audio_tracks" not in columns:
            column_type = "JSONB" if connection.dialect.name == "postgresql" else "JSON"
            statements.append(f"ALTER TABLE files ADD COLUMN audio_tracks {column_type}")

    if "file_subtitles" not in existing_tables:
        statements.append("CREATE TABLE file_subtitles (created from Base.metadata)")
    return statements


def _count_files(connection: Connection) -> int:
    if "files" not in inspect(connection).get_table_names():
        return 0
    return int(connection.execute(text("SELECT COUNT(*) FROM files")).scalar() or 0)


def apply(connection: Connection) -> None:
    inspector = inspect(connection)
    if "files" in inspector.get_table_names():
        columns = {c["name"] for c in inspector.get_columns("files")}
        if "audio_tracks" not in columns:
            column_type = "JSONB" if connection.dialect.name == "postgresql" else "JSON"
            connection.execute(text(f"ALTER TABLE files ADD COLUMN audio_tracks {column_type}"))
    # create_all only creates missing tables; it never alters existing ones.
    Base.metadata.create_all(connection, tables=[Base.metadata.tables["file_subtitles"]])


async def run(dry_run: bool) -> int:
    async with engine.connect() as conn:
        before = await conn.run_sync(_count_files)
        pending = await conn.run_sync(plan)
    print(f"files rows before: {before}")
    if not pending:
        print("Nothing to do: schema is already at V2.")
        return 0
    for statement in pending:
        print(f"  pending: {statement}")
    if dry_run:
        print("Dry run: no changes made.")
        return 0

    async with engine.begin() as conn:
        await conn.run_sync(apply)
    async with engine.connect() as conn:
        after = await conn.run_sync(_count_files)
        leftover = await conn.run_sync(plan)
    print(f"files rows after: {after}")
    if leftover:
        print("Migration incomplete; still pending:")
        for statement in leftover:
            print(f"  {statement}")
        return 1
    print("Migration applied (or already applied).")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="show planned changes only")
    args = parser.parse_args(argv)
    return asyncio.run(run(args.dry_run))


if __name__ == "__main__":
    raise SystemExit(main())

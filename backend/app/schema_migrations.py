"""Explicit, idempotent schema steps (U4.6, B-8).

Nothing here runs at boot. `scripts/migrate_schema.py` runs the steps (dry run by
default). At boot, `database.report_schema_drift()` only reads and logs what is
still missing. Every step checks the live schema first, so running it twice
changes nothing.
"""
from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import AsyncConnection

INDEX_NAME = "uq_files_channel_message_id"
REQUIRED_TABLES = ("files", "family_members", "users", "login_codes", "file_subtitles")


@dataclass(frozen=True)
class Step:
    name: str
    sql: str | None  # None means nothing to run (see reason)
    reason: str = ""

    def describe(self) -> str:
        if self.sql is None:
            return f"{self.name}: {self.reason}"
        return f"{self.name}: pending"


async def _table_names(conn: AsyncConnection) -> set[str]:
    return await conn.run_sync(lambda c: set(inspect(c).get_table_names()))


async def _column_names(conn: AsyncConnection, table: str) -> set[str]:
    return await conn.run_sync(lambda c: {col["name"] for col in inspect(c).get_columns(table)})


async def _index_names(conn: AsyncConnection, table: str) -> set[str]:
    return await conn.run_sync(lambda c: {ix["name"] for ix in inspect(c).get_indexes(table)})


def _model_tables():
    """Every table the models declare. Imported lazily: models import the database module."""
    from .models import Base

    return Base.metadata.sorted_tables


async def plan_schema_steps(conn: AsyncConnection) -> list[Step]:
    """Read-only: the steps that would change this database. Never executes DDL."""
    tables = await _table_names(conn)
    model_tables = _model_tables()
    missing = [t.name for t in model_tables if t.name not in tables]
    if missing:
        return [Step("tables", None, f"missing {', '.join(missing)}; run scripts/migrate_schema.py --apply")]

    is_pg = conn.dialect.name == "postgresql"
    steps: list[Step] = []

    files_cols = await _column_names(conn, "files")
    if "audio_tracks" not in files_cols:
        steps.append(Step(
            "files.audio_tracks",
            "ALTER TABLE files ADD COLUMN audio_tracks " + ("JSONB" if is_pg else "JSON"),
        ))
    if "video_string" not in files_cols:
        steps.append(Step("files.video_string", "ALTER TABLE files ADD COLUMN video_string VARCHAR(64)"))

    if INDEX_NAME not in await _index_names(conn, "files"):
        duplicate = (await conn.execute(text(
            "SELECT 1 FROM files GROUP BY channel_message_id HAVING COUNT(*) > 1 LIMIT 1"
        ))).first()
        if duplicate is None:
            steps.append(Step(
                INDEX_NAME,
                f"CREATE UNIQUE INDEX IF NOT EXISTS {INDEX_NAME} ON files (channel_message_id)",
            ))
        else:
            steps.append(Step(INDEX_NAME, None, "duplicate channel_message_id rows; clean them, then rerun"))

    # Indexes the models declare but this database lacks. create_all() only builds indexes for tables
    # it creates, so an existing table would keep the gap forever. A unique index with duplicate rows
    # is reported (not created), exactly like the channel_message_id index above.
    from sqlalchemy.schema import CreateIndex

    for table in model_tables:
        existing = await _index_names(conn, table.name)
        live_columns = await _column_names(conn, table.name)
        for index in sorted(table.indexes, key=lambda ix: ix.name or ""):
            if not index.name or index.name in existing or index.name == INDEX_NAME:
                continue
            absent = [c.name for c in index.columns if c.name not in live_columns]
            if absent:
                # Cannot index a column that is not there yet. Reported, never guessed at.
                steps.append(Step(index.name, None, f"needs column(s) {', '.join(absent)} on {table.name} first"))
                continue
            if index.unique:
                columns = ", ".join(c.name for c in index.columns)
                duplicate = (await conn.execute(text(
                    f"SELECT 1 FROM {table.name} GROUP BY {columns} HAVING COUNT(*) > 1 LIMIT 1"
                ))).first()
                if duplicate is not None:
                    steps.append(Step(index.name, None, f"duplicate rows in {table.name}; clean them, then rerun"))
                    continue
            ddl = str(CreateIndex(index).compile(dialect=conn.dialect))
            steps.append(Step(index.name, ddl))

    if is_pg:
        length = (await conn.execute(text(
            "SELECT character_maximum_length FROM information_schema.columns "
            "WHERE table_schema = current_schema() AND table_name='login_codes' AND column_name='code'"
        ))).scalar()
        if length is not None and int(length) < 10:
            steps.append(Step("login_codes.code", "ALTER TABLE login_codes ALTER COLUMN code TYPE VARCHAR(10)"))
        default = (await conn.execute(text(
            "SELECT column_default FROM information_schema.columns "
            "WHERE table_schema = current_schema() AND table_name='users' AND column_name='role'"
        ))).scalar()
        if default is None or "guest" not in str(default):
            steps.append(Step("users.role default", "ALTER TABLE users ALTER COLUMN role SET DEFAULT 'guest'"))

    return steps


async def apply_schema_steps(conn: AsyncConnection) -> list[Step]:
    """Run every pending step on this connection. Call inside a transaction."""
    applied: list[Step] = []
    for step in await plan_schema_steps(conn):
        if step.sql is None:
            continue
        await conn.execute(text(step.sql))
        applied.append(step)
    return applied

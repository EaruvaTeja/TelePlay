"""W3.3.2 — V2 schema migration (scripts/migrate_v2.py) and new objects.

Sync tests only (no asyncio_mode config): async work runs through asyncio.run.
Each test builds an OLD-schema sqlite file (V1: no audio_tracks, no
file_subtitles), points the app engine and the migration engine at it, and
checks the migration.
"""

import asyncio
import importlib.util
import sys
from pathlib import Path

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app import database, models

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR / "scripts"))
_spec = importlib.util.spec_from_file_location("migrate_v2", BACKEND_DIR / "scripts" / "migrate_v2.py")
migrate_v2 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(migrate_v2)

import verify_schema  # noqa: E402  (scripts/ is on sys.path above)


def _make_v1_db(path):
    """Create a V1-shaped database: full schema minus the V2 objects, plus one file row."""

    async def build():
        eng = create_async_engine(f"sqlite+aiosqlite:///{path}")
        async with eng.begin() as conn:
            await conn.run_sync(database.Base.metadata.create_all)
            await conn.execute(text("DROP TABLE file_subtitles"))
            await conn.execute(text("ALTER TABLE files DROP COLUMN audio_tracks"))
            await conn.execute(text(
                "INSERT INTO users (id, telegram_id, role, auth_version, last_active, created_at) "
                "VALUES (1, 111, 'admin', 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00')"
            ))
            await conn.execute(text(
                "INSERT INTO files (id, user_id, file_id, file_unique_id, channel_message_id, "
                "file_name, file_size, file_type, created_at, updated_at) VALUES "
                "(1, 1, 'tg-1', 'u-1', 500, 'a.mkv', 10, 'video', "
                "'2026-01-01 00:00:00', '2026-01-01 00:00:00')"
            ))
        await eng.dispose()

    asyncio.run(build())


@pytest.fixture
def v1_db(tmp_path, monkeypatch):
    path = tmp_path / "v1.db"
    _make_v1_db(path)
    eng = create_async_engine(f"sqlite+aiosqlite:///{path}")
    monkeypatch.setattr(migrate_v2, "engine", eng)
    monkeypatch.setattr(database, "engine", eng)
    yield eng
    asyncio.run(eng.dispose())


def _run(argv):
    return migrate_v2.main(argv)


def _inspect(eng):
    def probe(conn):
        insp = inspect(conn)
        tables = set(insp.get_table_names())
        cols = {c["name"] for c in insp.get_columns("files")}
        return tables, cols

    async def go():
        async with eng.connect() as conn:
            return await conn.run_sync(probe)

    return asyncio.run(go())


def test_v1_database_has_no_v2_objects(v1_db):
    tables, cols = _inspect(v1_db)
    assert "file_subtitles" not in tables
    assert "audio_tracks" not in cols


def test_migration_adds_objects_and_keeps_rows(v1_db, capsys):
    assert _run([]) == 0
    tables, cols = _inspect(v1_db)
    assert "file_subtitles" in tables
    assert "audio_tracks" in cols
    out = capsys.readouterr().out
    assert "files rows before: 1" in out
    assert "files rows after: 1" in out


def test_migration_is_idempotent(v1_db, capsys):
    assert _run([]) == 0
    capsys.readouterr()
    assert _run([]) == 0
    out = capsys.readouterr().out
    assert "Nothing to do" in out
    assert "files rows before: 1" in out and "files rows after" not in out


def test_dry_run_changes_nothing(v1_db, capsys):
    assert _run(["--dry-run"]) == 0
    tables, cols = _inspect(v1_db)
    assert "file_subtitles" not in tables
    assert "audio_tracks" not in cols
    out = capsys.readouterr().out
    assert "pending: ALTER TABLE files ADD COLUMN audio_tracks" in out
    assert "Dry run: no changes made." in out


def test_existing_rows_read_null_audio_tracks(v1_db):
    _run([])

    async def read():
        async with v1_db.connect() as conn:
            return (await conn.execute(text("SELECT audio_tracks FROM files WHERE id = 1"))).scalar()

    assert asyncio.run(read()) is None  # NULL = not probed yet


def test_verify_schema_reports_drift_until_migrated(v1_db):
    async def drift():
        async with v1_db.connect() as conn:
            return await conn.run_sync(verify_schema.compare_schema)

    before = asyncio.run(drift())
    assert any("file_subtitles" in item for item in before)
    assert any("audio_tracks" in item for item in before)

    _run([])
    assert asyncio.run(drift()) == []


def test_subtitle_unique_per_file_source_label(v1_db):
    _run([])

    async def go():
        sess_factory = async_sessionmaker(v1_db, class_=AsyncSession, expire_on_commit=False)
        async with sess_factory() as s:
            s.add(models.FileSubtitle(file_id=1, label="English", source="sidecar", format="srt"))
            await s.commit()
        async with sess_factory() as s:
            s.add(models.FileSubtitle(file_id=1, label="English", source="sidecar", format="vtt"))
            with pytest.raises(IntegrityError):
                await s.commit()

    asyncio.run(go())


def test_subtitle_defaults_and_extra(v1_db):
    _run([])

    async def go():
        sess_factory = async_sessionmaker(v1_db, class_=AsyncSession, expire_on_commit=False)
        async with sess_factory() as s:
            row = models.FileSubtitle(file_id=1, label="Hindi", source="sidecar", format="srt")
            s.add(row)
            await s.commit()
            await s.refresh(row)
            assert row.kind == "subtitle"
            assert row.is_default is False
            assert row.position == 0
            assert row.extra == {}

    asyncio.run(go())

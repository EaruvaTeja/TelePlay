"""U4.6: schema changes are explicit (dry run, then apply). Boot only reads.

Sync tests with asyncio.run, using a temp sqlite file patched into app.database.
"""
import asyncio

import pytest
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app import database
from app.schema_migrations import INDEX_NAME, plan_schema_steps


@pytest.fixture
def tmp_db(monkeypatch, tmp_path):
    eng = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'u46.db'}")
    sess = async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)
    monkeypatch.setattr(database, "engine", eng)
    monkeypatch.setattr(database, "async_session", sess)
    yield eng
    asyncio.run(eng.dispose())


def _legacy_files_table(eng, rows=()):
    """The pre-U3.3 `files` table: no audio_tracks, no video_string, no unique index."""
    async def go():
        async with eng.begin() as conn:
            await conn.execute(text(
                "CREATE TABLE files (id INTEGER PRIMARY KEY, channel_message_id INTEGER NOT NULL, file_name VARCHAR(255))"
            ))
            for i, mid in enumerate(rows, start=1):
                await conn.execute(text("INSERT INTO files (id, channel_message_id, file_name) VALUES (:i, :m, 'x')"), {"i": i, "m": mid})
            # Every other table exists, as on a real legacy database; create_all skips `files`.
            from app import models  # noqa: F401
            await conn.run_sync(database.Base.metadata.create_all)
    asyncio.run(go())


def _columns(eng):
    async def go():
        async with eng.connect() as conn:
            rows = (await conn.execute(text("PRAGMA table_info(files)"))).all()
        return {r[1] for r in rows}
    return asyncio.run(go())


def test_init_db_issues_no_schema_statements(tmp_db):
    asyncio.run(database.create_schema())
    seen = []

    @event.listens_for(tmp_db.sync_engine, "before_cursor_execute")
    def record(conn, cursor, statement, params, context, executemany):
        seen.append(statement)

    asyncio.run(database.init_db())
    ddl = [s for s in seen if s.lstrip().upper().startswith(("CREATE", "ALTER", "DROP"))]
    assert ddl == []


def test_init_db_on_empty_database_fails_with_a_clear_message(tmp_db):
    with pytest.raises(RuntimeError, match="migrate_schema"):
        asyncio.run(database.init_db())


def test_plan_is_read_only(tmp_db):
    _legacy_files_table(tmp_db)
    seen = []

    @event.listens_for(tmp_db.sync_engine, "before_cursor_execute")
    def record(conn, cursor, statement, params, context, executemany):
        seen.append(statement)

    async def go():
        async with tmp_db.connect() as conn:
            return await plan_schema_steps(conn)

    asyncio.run(go())
    assert not [s for s in seen if s.lstrip().upper().startswith(("CREATE", "ALTER", "DROP"))]
    assert "audio_tracks" not in _columns(tmp_db)


def test_apply_brings_a_legacy_database_current_and_is_idempotent(tmp_db):
    _legacy_files_table(tmp_db, rows=[101, 102])
    before = asyncio.run(database.report_schema_drift())
    assert any("files.audio_tracks" in item for item in before)
    assert any("files.video_string" in item for item in before)
    assert any(INDEX_NAME in item for item in before)

    first = asyncio.run(database.create_schema())
    assert "files.audio_tracks" in first and "files.video_string" in first and INDEX_NAME in first
    # The minimal legacy table still lacks columns the models have (file_type, ...). The planner never
    # invents columns, so the model indexes on them stay reported as blocked, and nothing else remains.
    after = asyncio.run(database.report_schema_drift())
    assert after and all("needs column" in item for item in after)
    assert not any("audio_tracks" in item or "video_string" in item or INDEX_NAME in item for item in after)
    assert {"audio_tracks", "video_string"} <= _columns(tmp_db)

    assert asyncio.run(database.create_schema()) == []  # second run changes nothing


def test_duplicate_rows_block_only_the_unique_index(tmp_db):
    _legacy_files_table(tmp_db, rows=[7, 7])
    applied = asyncio.run(database.create_schema())
    assert INDEX_NAME not in applied
    assert "files.audio_tracks" in applied
    drift = asyncio.run(database.report_schema_drift())
    assert any(INDEX_NAME in item and "duplicate" in item for item in drift)


def test_failed_probe_writes_nothing_and_an_empty_probe_writes_no_tracks(monkeypatch):
    """A probe that could not run leaves audio_tracks NULL (not probed). Only a probe that ran writes [].

    Before this change a failed probe stored [] for good, so ffprobe missing on the VPS would mark every
    new upload as having no audio tracks and nothing would ever re-probe it.
    """
    from app import media_probe

    calls = []

    async def record_tracks(file_id, tracks):
        calls.append(("tracks", file_id, tracks))

    async def record_video(file_id, value):
        calls.append(("video", file_id, value))

    monkeypatch.setattr(media_probe, "store_audio_tracks", record_tracks)
    monkeypatch.setattr(media_probe, "store_video_string", record_video)

    asyncio.run(media_probe.store_probe_result(7, None))
    assert calls == []

    asyncio.run(media_probe.store_probe_result(7, {"streams": []}))
    assert calls == [("tracks", 7, [])]

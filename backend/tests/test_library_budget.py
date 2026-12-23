"""U2.7.2 — library first-page budget (TEST_PLAN section 7).

Targets checked here, on real SQLite so the statements are real:
  * first page (24 items) JSON payload <= 40 KB            (section 7, L3)
  * statements per first-page request stay small           (no N+1 per item)
  * warm p95 server time <= 300 ms                         (SQLite on this machine;
    the VPS and Neon numbers are measured by the owner, see DEPLOY.md)

Items mirror the owner's real library: MKV, audio tracks (AC-3, E-AC-3, AAC), a thumbnail,
and per-user progress on some items.
"""
import asyncio
import statistics
import time
from datetime import datetime, timedelta

import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, User, WatchProgress
from app.routers.files import list_files

PAGE = 24
PAYLOAD_BUDGET_BYTES = 40 * 1024
STATEMENT_BUDGET = 4
P95_BUDGET_MS = 300.0

AUDIO = [
    {"codec": "eac3", "index": 0, "label": "www.5MovieRulz.company", "default": True, "channels": 6, "language": "tel"},
    {"codec": "aac", "index": 1, "label": "www.5MovieRulz.company", "default": False, "channels": 2, "language": "tel"},
]


@pytest.fixture
def db_env(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'budget.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            await db.flush()
            base = datetime(2026, 11, 1)
            for i in range(1, 31):  # 30 items: the first page takes the newest 24
                db.add(File(
                    id=i, user_id=1, file_id=f"BQACAgQAAxkBAAI{i:04d}" + "x" * 80, file_unique_id=f"AgADyhoAAk{i:04d}",
                    channel_message_id=100 + i,
                    file_name=f"[MS] Long Movie Title Number {i} (2026) Telugu HDRip 1080p x265 HEVC - Group Name.mkv",
                    file_size=1_900_000_000 + i, file_type="video", mime_type="video/x-matroska",
                    duration=8700 + i, width=1280, height=720,
                    thumbnail_file_id=f"AAMCBAADGQEAA8Bq_2OvmMlt{i:04d}" + "y" * 40,
                    audio_tracks=AUDIO, created_at=base + timedelta(days=i), updated_at=base + timedelta(days=i),
                ))
            await db.flush()
            db.add_all([
                WatchProgress(user_id=1, file_id=i, position=600 + i, completed=(i % 4 == 0), updated_at=base)
                for i in range(20, 31)
            ])
            await db.commit()

    asyncio.run(setup())
    yield sessions, engine
    asyncio.run(engine.dispose())


def _caller() -> User:
    return User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


def _first_page(sessions, engine, statements: list[str] | None = None):
    async def run():
        async with sessions() as db:
            return await list_files(
                folder_id=None, file_type=None, search=None, watch="all", sort="newest",
                cursor=None, offset=0, limit=PAGE, db=db, current_user=_caller(),
            )

    if statements is not None:
        def count(conn, cursor, statement, params, context, executemany):  # noqa: ARG001
            statements.append(statement)
        event.listen(engine.sync_engine, "before_cursor_execute", count)
        try:
            return asyncio.run(run())
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", count)
    return asyncio.run(run())


def test_first_page_payload_within_budget(db_env):
    sessions, engine = db_env
    res = _first_page(sessions, engine)
    assert len(res.files) == PAGE
    payload = len(res.model_dump_json().encode("utf-8"))
    print(f"first page payload: {payload} bytes ({payload / 1024:.1f} KB), budget {PAYLOAD_BUDGET_BYTES // 1024} KB")
    assert payload <= PAYLOAD_BUDGET_BYTES


def test_first_page_statements_do_not_grow_with_items(db_env):
    sessions, engine = db_env
    statements: list[str] = []
    _first_page(sessions, engine, statements)
    print(f"statements per first page: {len(statements)}")
    assert len(statements) <= STATEMENT_BUDGET


def test_first_page_warm_p95_within_budget(db_env):
    sessions, engine = db_env
    _first_page(sessions, engine)  # warm-up
    times = []
    for _ in range(40):
        t0 = time.perf_counter()
        _first_page(sessions, engine)
        times.append((time.perf_counter() - t0) * 1000)
    p95 = sorted(times)[int(len(times) * 0.95) - 1]
    print(f"warm first page: p50 {statistics.median(times):.1f} ms, p95 {p95:.1f} ms (SQLite, local)")
    assert p95 <= P95_BUDGET_MS

"""U2.8.2 — database integrity for the Home page.

Deleting a file removes its dependent rows (watch progress of every user, subtitles) and
nothing else. Foreign keys are switched on for the SQLite test database (production runs on
PostgreSQL, where they are always enforced). Real routes over HTTP, real SQLite.
"""
import asyncio
from datetime import datetime
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.auth import get_current_user
from app.database import get_db
from app.main import app
from app.models import Base, File, FileSubtitle, User, WatchProgress

FAMILY = User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


def _file(i: int) -> File:
    return File(
        id=i, user_id=1, file_id=f"tg-{i}", file_unique_id=f"u-{i}",
        channel_message_id=1000 + i, file_name=f"clip{i}.mp4", file_size=100,
        file_type="video", created_at=datetime(2026, 1, i),
    )


def _sub(file_id: int, label: str) -> FileSubtitle:
    return FileSubtitle(
        file_id=file_id, label=label, language="en", source="sidecar", format="srt",
        kind="subtitle", is_default=False, position=0, extra={},
    )


@pytest.fixture
def db(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'integrity.db'}")

    @event.listens_for(engine.sync_engine, "connect")
    def _enable_fk(dbapi_connection, _record):
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as s:
            s.add_all([
                User(id=1, telegram_id=1, username="a", first_name="A", role="admin"),
                User(id=2, telegram_id=2, username="b", first_name="B", role="admin"),
            ])
            s.add_all([_file(1), _file(2), _file(3)])
            await s.flush()
            s.add_all([
                WatchProgress(user_id=1, file_id=1, position=10, duration=100, completed=False),
                WatchProgress(user_id=2, file_id=1, position=100, duration=100, completed=True),
                WatchProgress(user_id=1, file_id=2, position=20, duration=100, completed=False),
                _sub(1, "English"), _sub(2, "English"),
            ])
            await s.commit()

    asyncio.run(setup())

    async def override_db():
        async with sessions() as session:
            yield session

    async def caller():
        return FAMILY

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = caller
    try:
        yield TestClient(app), sessions
    finally:
        app.dependency_overrides.clear()
        asyncio.run(engine.dispose())


def _count(sessions, model, **where) -> int:
    async def go():
        async with sessions() as s:
            q = select(func.count()).select_from(model)
            for key, value in where.items():
                q = q.where(getattr(model, key) == value)
            return (await s.execute(q)).scalar_one()
    return asyncio.run(go())


def _orphans(sessions) -> int:
    async def go():
        async with sessions() as s:
            file_ids = select(File.id)
            p = (await s.execute(select(func.count()).select_from(WatchProgress)
                                 .where(WatchProgress.file_id.not_in(file_ids)))).scalar_one()
            sub = (await s.execute(select(func.count()).select_from(FileSubtitle)
                                   .where(FileSubtitle.file_id.not_in(file_ids)))).scalar_one()
            return p + sub
    return asyncio.run(go())


OK = AsyncMock(return_value=None)


def test_single_delete_removes_progress_of_every_user_and_subtitles(db):
    client, sessions = db
    with patch("app.routers.files._confirm_telegram_delete_reason", OK):
        assert client.delete("/api/files/1").status_code == 200
    assert _count(sessions, File, id=1) == 0
    assert _count(sessions, WatchProgress, file_id=1) == 0  # both users' rows
    assert _count(sessions, FileSubtitle, file_id=1) == 0
    assert _orphans(sessions) == 0


def test_single_delete_leaves_other_files_and_their_rows_untouched(db):
    client, sessions = db
    with patch("app.routers.files._confirm_telegram_delete_reason", OK):
        client.delete("/api/files/1")
    assert _count(sessions, File) == 2
    assert _count(sessions, WatchProgress, file_id=2) == 1
    assert _count(sessions, FileSubtitle, file_id=2) == 1


def test_batch_delete_removes_dependents_of_every_deleted_file(db):
    client, sessions = db
    with patch("app.routers.files._confirm_telegram_delete_reason", OK):
        response = client.post("/api/files/batch-delete", json={"ids": [1, 2]})
    assert response.status_code == 200
    assert _count(sessions, File) == 1  # only file 3 left
    assert _count(sessions, WatchProgress) == 0
    assert _count(sessions, FileSubtitle) == 0
    assert _orphans(sessions) == 0


def test_failed_telegram_delete_keeps_every_dependent_row(db):
    client, sessions = db
    with patch("app.routers.files._confirm_telegram_delete_reason", AsyncMock(return_value="down")):
        client.delete("/api/files/1")
    assert _count(sessions, File, id=1) == 1
    assert _count(sessions, WatchProgress, file_id=1) == 2
    assert _count(sessions, FileSubtitle, file_id=1) == 1


def test_progress_saved_twice_is_one_row(db):
    client, sessions = db
    client.post("/api/files/3/progress", json={"position": 5, "duration": 100})
    client.post("/api/files/3/progress", json={"position": 50, "duration": 100})
    assert _count(sessions, WatchProgress, file_id=3, user_id=1) == 1


def test_progress_on_a_deleted_file_creates_no_row(db):
    client, sessions = db
    with patch("app.routers.files._confirm_telegram_delete_reason", OK):
        client.delete("/api/files/3")
    response = client.post("/api/files/3/progress", json={"position": 5})
    assert response.status_code == 404
    assert _count(sessions, WatchProgress, file_id=3) == 0


def test_duplicate_subtitle_label_per_file_and_source_is_rejected(db):
    _, sessions = db

    async def go():
        async with sessions() as s:
            s.add(_sub(3, "English"))
            s.add(_sub(3, "English"))
            with pytest.raises(IntegrityError):
                await s.commit()

    asyncio.run(go())


def test_deleting_a_user_cascades_to_their_files_and_progress(db):
    _, sessions = db

    async def go():
        async with sessions() as s:
            user = await s.get(User, 2)
            await s.delete(user)
            await s.commit()

    asyncio.run(go())
    assert _count(sessions, WatchProgress, user_id=2) == 0
    assert _count(sessions, WatchProgress, user_id=1) == 2  # the other user's rows stay

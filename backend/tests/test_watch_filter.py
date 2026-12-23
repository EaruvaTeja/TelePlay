"""W3.6.1 / W3.6.2 — server-side watch filter and counts (W-D11).

Real SQLite (aiosqlite) so the EXISTS clauses are evaluated by a database, not a fake.
Definitions (a removed doc):
  watched     = progress row completed
  in_progress = not completed and position > 0
  unwatched   = no row, or position 0 and not completed
"""
import asyncio
from datetime import datetime
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, User, WatchProgress
from app.routers.files import get_file_counts, list_files


def _file(i: int, file_type: str = "video", name: str | None = None) -> File:
    return File(
        id=i,
        user_id=1,
        file_id=f"tg-{i}",
        file_unique_id=f"u-{i}",
        channel_message_id=1000 + i,
        file_name=name or f"clip{i}.mp4",
        file_size=100,
        file_type=file_type,
        created_at=datetime(2026, 1, i),
    )


def _mock_urls(f, u):
    return {
        "id": f.id, "user_id": f.user_id, "file_id": f.file_id, "file_unique_id": f.file_unique_id,
        "channel_message_id": f.channel_message_id, "file_name": f.file_name, "file_size": f.file_size,
        "mime_type": None, "file_type": f.file_type, "duration": None, "width": None, "height": None,
        "thumbnail_url": None, "stream_url": None, "folder_id": None, "created_at": f.created_at,
        "updated_at": f.created_at, "completed": False, "last_pos": 0,
    }


@pytest.fixture
def seeded(tmp_path):
    """User 1 (the caller) and user 2 (another family member). Five videos plus one audio file."""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'watch.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add_all([
                User(id=1, telegram_id=1, username="a", first_name="A", role="admin"),
                User(id=2, telegram_id=2, username="b", first_name="B", role="admin"),
            ])
            db.add_all([_file(1), _file(2), _file(3), _file(4), _file(5), _file(6, "audio", "song.mp3")])
            await db.flush()
            db.add_all([
                WatchProgress(user_id=1, file_id=1, position=100, completed=True),   # watched
                WatchProgress(user_id=1, file_id=2, position=50, completed=False),   # in progress
                WatchProgress(user_id=1, file_id=3, position=0, completed=False),    # unwatched (row, pos 0)
                WatchProgress(user_id=2, file_id=5, position=999, completed=True),   # other user's: unwatched for 1
            ])
            await db.commit()

    asyncio.run(setup())
    yield sessions, engine
    asyncio.run(engine.dispose())


def _ids(res) -> set[int]:
    return {f.id for f in res.files}


def _caller() -> User:
    return User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


def test_each_watch_value_returns_the_right_set(seeded):
    sessions, _ = seeded

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.add_urls_to_file", _mock_urls):
                out = {}
                for w in ("all", "watched", "in_progress", "unwatched"):
                    out[w] = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch=w,
                                              file_type=None, search=None, offset=0, limit=100)
                return out

    res = asyncio.run(run())
    assert _ids(res["watched"]) == {1}
    assert _ids(res["in_progress"]) == {2}
    assert _ids(res["unwatched"]) == {3, 4, 5, 6}   # no row, pos 0, other user's completed row, audio
    assert _ids(res["all"]) == {1, 2, 3, 4, 5, 6}
    assert res["watched"].total == 1


def test_counts_equal_list_totals_for_each_value(seeded):
    sessions, _ = seeded

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.add_urls_to_file", _mock_urls):
                counts = await get_file_counts(file_type=None, search=None, db=db, current_user=_caller())
                totals = {}
                for w in ("all", "watched", "in_progress", "unwatched"):
                    page = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch=w,
                                            file_type=None, search=None, offset=0, limit=100)
                    totals[w] = page.total
                return counts, totals

    counts, totals = asyncio.run(run())
    assert counts.all == totals["all"] == 6
    assert counts.watched == totals["watched"] == 1
    assert counts.in_progress == totals["in_progress"] == 1
    assert counts.unwatched == totals["unwatched"] == 4


def test_counts_honour_file_type_and_search(seeded):
    sessions, _ = seeded

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.add_urls_to_file", _mock_urls):
                video = await get_file_counts(file_type="video", search=None, db=db, current_user=_caller())
                audio = await get_file_counts(file_type="audio", search=None, db=db, current_user=_caller())
                named = await get_file_counts(file_type=None, search="clip2", db=db, current_user=_caller())
                filtered_list = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch="unwatched",
                                                 file_type="video", search=None, offset=0, limit=100)
                return video, audio, named, filtered_list

    video, audio, named, filtered_list = asyncio.run(run())
    assert video.all == 5 and video.unwatched == 3 and video.watched == 1
    assert audio.all == 1 and audio.unwatched == 1
    assert named.all == 1 and named.in_progress == 1
    assert video.unwatched == filtered_list.total == 3


def test_counts_use_one_query(seeded):
    sessions, engine = seeded
    statements: list[str] = []

    def counter(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    async def run():
        async with sessions() as db:
            event.listen(engine.sync_engine, "before_cursor_execute", counter)
            try:
                await get_file_counts(file_type=None, search=None, db=db, current_user=_caller())
            finally:
                event.remove(engine.sync_engine, "before_cursor_execute", counter)

    asyncio.run(run())
    assert len(statements) == 1


def test_unknown_watch_value_is_422(seeded):
    from app.auth import get_current_user
    from app.database import get_db
    from app.main import app

    async def no_db():
        yield None

    app.dependency_overrides[get_db] = no_db
    app.dependency_overrides[get_current_user] = lambda: _caller()
    try:
        client = TestClient(app)
        assert client.get("/api/files", params={"watch": "later"}).status_code == 422
        assert client.get("/api/files/counts", params={"file_type": "nope"}).status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_planned_fixture_three_watched_two_in_progress_five_unwatched(tmp_path):
    """W3.6.1 acceptance: 3 watched, 2 in progress, 5 unwatched; pagination still holds."""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'planned.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup_and_run():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            db.add_all([_file(i) for i in range(1, 11)])
            await db.flush()
            db.add_all(
                [WatchProgress(user_id=1, file_id=i, position=100, completed=True) for i in (1, 2, 3)]
                + [WatchProgress(user_id=1, file_id=i, position=50, completed=False) for i in (4, 5)]
            )
            await db.commit()

        async with sessions() as db:
            with patch("app.routers.files.add_urls_to_file", _mock_urls):
                watched = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch="watched",
                                           file_type=None, search=None, offset=0, limit=100)
                progress = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch="in_progress",
                                            file_type=None, search=None, offset=0, limit=100)
                unwatched_p1 = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch="unwatched",
                                                file_type=None, search=None, offset=0, limit=4)
                unwatched_p2 = await list_files(db=db, current_user=_caller(), sort="newest", cursor=None, watch="unwatched",
                                                file_type=None, search=None, offset=4, limit=4)
                counts = await get_file_counts(file_type=None, search=None, db=db, current_user=_caller())
        return watched, progress, unwatched_p1, unwatched_p2, counts

    try:
        watched, progress, p1, p2, counts = asyncio.run(setup_and_run())
    finally:
        asyncio.run(engine.dispose())

    assert watched.total == 3 and _ids(watched) == {1, 2, 3}
    assert progress.total == 2 and _ids(progress) == {4, 5}
    assert p1.total == 5 and len(p1.files) == 4
    assert p2.total == 5 and len(p2.files) == 1
    assert _ids(p1).isdisjoint(_ids(p2))
    assert (counts.watched, counts.in_progress, counts.unwatched) == (3, 2, 5)

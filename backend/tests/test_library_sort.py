"""U2.4.1 / U2.4.2 — server-side sort, echo and keyset cursor paging (O-44, O-45).

Real SQLite (aiosqlite) so ordering, keyset comparisons and the recent-watched
join are evaluated by a database, not a fake.

Sorts:
  newest  = created_at DESC, id DESC          (default, unchanged)
  oldest  = created_at ASC,  id ASC
  title   = lower(file_name) ASC, id ASC
  recent  = caller's last progress updated_at DESC (NULLS LAST), then created_at DESC, id DESC
            -> offset paging only; no cursor is issued (watch times move while paging).
"""
import asyncio
from datetime import datetime
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, User, WatchProgress
from app.routers.files import list_files


def _file(i: int, name: str, created: datetime) -> File:
    return File(
        id=i,
        user_id=1,
        file_id=f"tg-{i}",
        file_unique_id=f"u-{i}",
        channel_message_id=1000 + i,
        file_name=name,
        file_size=100,
        file_type="video",
        created_at=created,
    )


def _mock_urls(f, u):
    return {
        "id": f.id, "user_id": f.user_id, "file_id": f.file_id, "file_unique_id": f.file_unique_id,
        "channel_message_id": f.channel_message_id, "file_name": f.file_name, "file_size": f.file_size,
        "mime_type": None, "file_type": f.file_type, "duration": None, "width": None, "height": None,
        "thumbnail_url": None, "stream_url": None, "folder_id": None, "created_at": f.created_at,
        "updated_at": f.created_at, "completed": False, "last_pos": 0,
    }


def _caller() -> User:
    return User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


@pytest.fixture
def db_env(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'sort.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add_all([
                User(id=1, telegram_id=1, username="a", first_name="A", role="admin"),
                User(id=2, telegram_id=2, username="b", first_name="B", role="admin"),
            ])
            # id 1 oldest, id 5 newest. Names chosen so title order differs from id order.
            db.add_all([
                _file(1, "Bravo.mp4", datetime(2026, 1, 1)),
                _file(2, "alpha.mp4", datetime(2026, 1, 2)),
                _file(3, "Charlie.mp4", datetime(2026, 1, 3)),
                _file(4, "delta.mp4", datetime(2026, 1, 4)),
                _file(5, "Echo.mp4", datetime(2026, 1, 5)),
            ])
            await db.flush()
            db.add_all([
                # caller watched 2 first, then 4 most recently; 1 has a row at position 0 (unwatched)
                WatchProgress(user_id=1, file_id=2, position=30, completed=False,
                              updated_at=datetime(2026, 2, 1)),
                WatchProgress(user_id=1, file_id=4, position=30, completed=False,
                              updated_at=datetime(2026, 2, 9)),
                WatchProgress(user_id=1, file_id=1, position=0, completed=False,
                              updated_at=datetime(2026, 2, 5)),
                # another family member's progress must not affect the caller's recent order
                WatchProgress(user_id=2, file_id=3, position=40, completed=False,
                              updated_at=datetime(2026, 3, 1)),
            ])
            await db.commit()

    asyncio.run(setup())
    yield sessions, engine
    asyncio.run(engine.dispose())


def _list(sessions, **kw):
    params = dict(folder_id=None, file_type=None, search=None, watch="all",
                  sort="newest", cursor=None, offset=0, limit=100)
    params.update(kw)

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.add_urls_to_file", _mock_urls):
                return await list_files(db=db, current_user=_caller(), **params)

    return asyncio.run(run())


def _ids(res) -> list[int]:
    return [f.id for f in res.files]


# ── sort orders ────────────────────────────────────────────────────────────

def test_default_sort_is_newest_first_and_is_echoed(db_env):
    sessions, _ = db_env
    res = _list(sessions)
    assert _ids(res) == [5, 4, 3, 2, 1]
    assert res.sort == "newest"


def test_oldest_reverses_newest(db_env):
    sessions, _ = db_env
    res = _list(sessions, sort="oldest")
    assert _ids(res) == [1, 2, 3, 4, 5]
    assert res.sort == "oldest"


def test_title_orders_case_insensitively_by_file_name(db_env):
    sessions, _ = db_env
    res = _list(sessions, sort="title")
    # alpha, Bravo, Charlie, delta, Echo
    assert _ids(res) == [2, 1, 3, 4, 5]
    assert res.sort == "title"


def test_recent_puts_latest_watched_first_then_unwatched_newest(db_env):
    sessions, _ = db_env
    res = _list(sessions, sort="recent")
    # progress updated: 4 (Feb 9), 1 (Feb 5), 2 (Feb 1); then no-progress files 5, 3 by created_at desc.
    # The other user's progress on file 3 must be ignored for the caller.
    assert _ids(res) == [4, 1, 2, 5, 3]
    assert res.sort == "recent"
    assert res.next_cursor is None


def test_sort_does_not_change_total_or_filters(db_env):
    sessions, _ = db_env
    # caller's unwatched: file 1 (position-0 row), file 3 (only another user's row), file 5 (no row)
    base = _list(sessions, watch="unwatched")
    other = _list(sessions, watch="unwatched", sort="title")
    assert base.total == other.total == 3
    assert set(_ids(base)) == set(_ids(other)) == {1, 3, 5}


def test_unknown_sort_is_rejected_by_the_query_pattern():
    import re
    from app.routers.files import SORT_PATTERN
    assert re.fullmatch(SORT_PATTERN, "title")
    for bad in ("name", "Newest", "newest;drop", ""):
        assert not re.fullmatch(SORT_PATTERN, bad)


# ── keyset cursor paging ───────────────────────────────────────────────────

@pytest.mark.parametrize("sort", ["newest", "oldest", "title"])
def test_cursor_walk_visits_every_file_exactly_once(db_env, sort):
    sessions, _ = db_env
    seen, cursor = [], None
    for _ in range(10):
        page = _list(sessions, sort=sort, limit=2, cursor=cursor)
        seen.extend(_ids(page))
        cursor = page.next_cursor
        if cursor is None:
            break
    assert sorted(seen) == [1, 2, 3, 4, 5]
    assert len(seen) == len(set(seen))


def test_cursor_is_none_on_last_page(db_env):
    sessions, _ = db_env
    first = _list(sessions, sort="newest", limit=3)
    assert first.next_cursor is not None
    last = _list(sessions, sort="newest", limit=3, cursor=first.next_cursor)
    assert _ids(last) == [2, 1]
    assert last.next_cursor is None


def test_inserts_during_paging_do_not_duplicate_or_skip(db_env):
    sessions, _ = db_env
    first = _list(sessions, sort="newest", limit=2)
    assert _ids(first) == [5, 4]

    async def add_newer_and_older():
        async with sessions() as db:
            db.add(_file(6, "newer.mp4", datetime(2026, 2, 20)))   # above the cursor: must not show up later
            db.add(_file(7, "older.mp4", datetime(2025, 1, 1)))    # below the cursor: must show up later
            await db.commit()

    asyncio.run(add_newer_and_older())

    rest, cursor = [], first.next_cursor
    for _ in range(10):
        page = _list(sessions, sort="newest", limit=2, cursor=cursor)
        rest.extend(_ids(page))
        cursor = page.next_cursor
        if cursor is None:
            break
    assert rest == [3, 2, 1, 7]          # 6 is newer than the cursor: never repeated, not seen
    assert len(rest) == len(set(rest))


def test_deleting_a_seen_file_during_paging_does_not_skip_the_rest(db_env):
    sessions, _ = db_env
    first = _list(sessions, sort="title", limit=2)
    assert _ids(first) == [2, 1]

    async def delete_seen():
        async with sessions() as db:
            row = await db.get(File, 1)
            await db.delete(row)
            await db.commit()

    asyncio.run(delete_seen())
    rest = _list(sessions, sort="title", limit=10, cursor=first.next_cursor)
    assert _ids(rest) == [3, 4, 5]


def test_cursor_from_another_sort_is_rejected(db_env):
    sessions, _ = db_env
    first = _list(sessions, sort="newest", limit=2)
    with pytest.raises(HTTPException) as exc:
        _list(sessions, sort="oldest", limit=2, cursor=first.next_cursor)
    assert exc.value.status_code == 422


def test_garbage_cursor_is_rejected(db_env):
    sessions, _ = db_env
    with pytest.raises(HTTPException) as exc:
        _list(sessions, sort="newest", limit=2, cursor="not-a-cursor!!")
    assert exc.value.status_code == 422


def test_cursor_is_rejected_for_recent_because_none_is_issued(db_env):
    sessions, _ = db_env
    with pytest.raises(HTTPException) as exc:
        _list(sessions, sort="recent", limit=2, cursor="eyJzIjoibmV3ZXN0In0")
    assert exc.value.status_code == 422


def test_offset_paging_still_works_for_every_sort(db_env):
    sessions, _ = db_env
    for sort, expected in (("newest", [5, 4, 3, 2, 1]), ("title", [2, 1, 3, 4, 5])):
        assert _ids(_list(sessions, sort=sort, limit=2, offset=0)) == expected[:2]
        assert _ids(_list(sessions, sort=sort, limit=2, offset=2)) == expected[2:4]

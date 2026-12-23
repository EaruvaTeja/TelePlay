"""U2.5.3 — delete removes the record and the Telegram message, and reports partial failure.

Integration test: a real SQLite database and a fake storage channel (a set of message ids).
Each test checks the state of BOTH systems after the call, not only the response.
Order under test: Telegram first, result checked, then the database row (see files.py).
"""
import asyncio
from datetime import datetime
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, User
from app.routers.files import batch_delete_files, delete_file


class FakeChannel:
    """The storage channel. `fail` lists message ids Telegram will not confirm deleted."""

    def __init__(self, message_ids):
        self.messages = set(message_ids)
        self.fail: set[int] = set()

    async def delete(self, message_id):
        ids = message_id if isinstance(message_id, list) else [message_id]
        if any(i in self.fail for i in ids):
            return False, "NOT_CONFIRMED"
        for i in ids:
            self.messages.discard(i)
        return True, None


def _file(i: int) -> File:
    return File(
        id=i, user_id=1, file_id=f"tg-{i}", file_unique_id=f"u-{i}",
        channel_message_id=5000 + i, file_name=f"clip{i}.mp4", file_size=100,
        file_type="video", created_at=datetime(2026, 1, i),
    )


@pytest.fixture
def world(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'delete.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            db.add_all([_file(i) for i in (1, 2, 3, 4)])
            await db.commit()

    asyncio.run(setup())
    channel = FakeChannel([5001, 5002, 5003, 5004])
    yield sessions, channel
    asyncio.run(engine.dispose())


async def _rows(sessions) -> set[int]:
    async with sessions() as db:
        return {f.id for f in (await db.execute(__import__("sqlalchemy").select(File))).scalars()}


def _admin() -> User:
    return User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


def test_mixed_batch_leaves_both_systems_consistent(world):
    sessions, channel = world
    channel.fail = {5002}              # Telegram will not confirm file 2
    commits = {"n": 0}

    async def run():
        async with sessions() as db:
            real_commit = db.commit

            async def commit_fails_on_second_delete():
                commits["n"] += 1
                if commits["n"] == 2:  # file 1 commits first; the second commit is file 3's delete
                    raise RuntimeError("database went away")
                await real_commit()

            db.commit = commit_fails_on_second_delete
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                return await batch_delete_files(payload=[1, 2, 3, 4], db=db, admin=_admin())

    import json
    response = asyncio.run(run())
    body = json.loads(response.body)
    assert response.status_code == 207
    assert body["deleted"] == [1, 4]
    assert body["failed_telegram"] == [2]
    assert body["failed_db"] == [3]
    assert body["telegram_reasons"] == {"2": "NOT_CONFIRMED"}

    # Database: files 1 and 4 are gone; file 2 kept (Telegram refused); file 3 kept (dead row, /sync reconciles).
    assert asyncio.run(_rows(sessions)) == {2, 3}
    # Channel: messages of 1, 3 and 4 are gone; file 2's message is still there.
    assert channel.messages == {5002}


def test_retry_after_partial_failure_removes_the_rest(world):
    sessions, channel = world
    channel.fail = {5002}

    async def first():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                return await batch_delete_files(payload=[1, 2], db=db, admin=_admin())

    asyncio.run(first())
    assert asyncio.run(_rows(sessions)) == {2, 3, 4}

    channel.fail = set()               # Telegram recovers; the user presses Try again

    async def retry():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                return await batch_delete_files(payload=[2], db=db, admin=_admin())

    import json
    body = json.loads(asyncio.run(retry()).body)
    assert body["deleted"] == [2] and body["failed_telegram"] == [] and body["failed_db"] == []
    assert asyncio.run(_rows(sessions)) == {3, 4}
    assert 5002 not in channel.messages


def test_single_telegram_failure_keeps_the_row_and_the_message(world):
    sessions, channel = world
    channel.fail = {5001}

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                await delete_file(file_id=1, db=db, admin=_admin())

    with pytest.raises(HTTPException) as exc:
        asyncio.run(run())
    assert exc.value.status_code == 502
    assert exc.value.detail["code"] == "TELEGRAM_DELETE_FAILED"
    assert exc.value.detail["reason"] == "NOT_CONFIRMED"
    assert 1 in asyncio.run(_rows(sessions))
    assert 5001 in channel.messages


def test_single_database_failure_after_telegram_reports_sync(world):
    sessions, channel = world

    async def run():
        async with sessions() as db:
            async def broken_commit():
                raise RuntimeError("database went away")

            db.commit = broken_commit
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                await delete_file(file_id=1, db=db, admin=_admin())

    with pytest.raises(HTTPException) as exc:
        asyncio.run(run())
    assert exc.value.status_code == 500
    assert exc.value.detail["code"] == "DB_DELETE_FAILED"
    assert "/sync" in exc.value.detail["message"]
    assert 5001 not in channel.messages      # Telegram was deleted first
    assert 1 in asyncio.run(_rows(sessions))  # the dead row stays until /sync

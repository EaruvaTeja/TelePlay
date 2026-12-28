"""Deleting a video also deletes its subtitle messages in the storage channel (27-12-2026 review).

Before this, only the video's own message was deleted. Sidecar and embedded subtitle messages stayed in
the channel with no database row pointing at them. Telegram is checked first, as elsewhere: if any
subtitle message is not confirmed deleted, the video row is kept so the delete can be retried.
"""
import asyncio
from datetime import datetime
from unittest.mock import patch

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, FileSubtitle, User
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


def _admin() -> User:
    return User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


@pytest.fixture
def world(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'subs.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            db.add(File(id=1, user_id=1, file_id="tg1", file_unique_id="u1", channel_message_id=5001,
                        file_name="Movie.mkv", file_size=100, file_type="video", created_at=datetime(2026, 1, 1)))
            db.add(File(id=2, user_id=1, file_id="tg2", file_unique_id="u2", channel_message_id=5002,
                        file_name="Other.mkv", file_size=100, file_type="video", created_at=datetime(2026, 1, 2)))
            db.add_all([
                FileSubtitle(file_id=1, label="English", language="en", source="embedded", format="vtt",
                             kind="subtitle", position=0, channel_message_id=7001, extra={}),
                FileSubtitle(file_id=1, label="Hindi", language="hi", source="sidecar", format="srt",
                             kind="subtitle", position=1, channel_message_id=7002, extra={}),
                FileSubtitle(file_id=2, label="English", language="en", source="embedded", format="vtt",
                             kind="subtitle", position=0, channel_message_id=7101, extra={}),
            ])
            await db.commit()

    asyncio.run(setup())
    channel = FakeChannel([5001, 5002, 7001, 7002, 7101])
    yield sessions, channel
    asyncio.run(engine.dispose())


async def _file_ids(sessions) -> set[int]:
    from sqlalchemy import select
    async with sessions() as db:
        return set((await db.execute(select(File.id))).scalars().all())


def test_single_delete_removes_the_video_and_its_subtitle_messages(world):
    sessions, channel = world

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                return await delete_file(file_id=1, db=db, admin=_admin())

    asyncio.run(run())
    assert channel.messages == {5002, 7101}  # file 1's video and both subtitle messages are gone
    assert asyncio.run(_file_ids(sessions)) == {2}


def test_single_delete_keeps_the_row_when_a_subtitle_message_is_not_confirmed(world):
    sessions, channel = world
    channel.fail = {7002}

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                return await delete_file(file_id=1, db=db, admin=_admin())

    from fastapi import HTTPException
    with pytest.raises(HTTPException) as info:
        asyncio.run(run())
    assert info.value.status_code == 502
    assert asyncio.run(_file_ids(sessions)) == {1, 2}  # nothing removed from the catalog
    assert {5001, 7002} <= channel.messages  # the failing subtitle message is still there for a retry


def test_batch_delete_removes_subtitle_messages_of_every_deleted_file(world):
    sessions, channel = world

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", channel.delete), \
                 patch("app.routers.files.invalidate_meta"):
                return await batch_delete_files(payload=[1, 2], db=db, admin=_admin())

    response = asyncio.run(run())
    assert response.status_code == 200
    assert channel.messages == set()
    assert asyncio.run(_file_ids(sessions)) == set()


def test_a_subtitle_added_during_the_delete_is_removed_too(world):
    """A subtitle row inserted between the Telegram step and the row delete (an extraction finishing) is swept."""
    sessions, channel = world
    channel.messages.add(7999)

    added = {"done": False}

    async def delete_and_add_late_subtitle(message_ids):
        ok, reason = await channel.delete(message_ids)
        if not added["done"]:  # only the first Telegram call (the video step) races with the extraction
            added["done"] = True
            async with sessions() as other:
                other.add(FileSubtitle(file_id=1, label="Telugu", language="te", source="embedded", format="vtt",
                                       kind="subtitle", position=2, channel_message_id=7999, extra={}))
                await other.commit()
        return ok, reason

    async def run():
        async with sessions() as db:
            with patch("app.routers.files.delete_from_storage_channel_with_reason", delete_and_add_late_subtitle), \
                 patch("app.routers.files.invalidate_meta"):
                return await delete_file(file_id=1, db=db, admin=_admin())

    asyncio.run(run())
    assert 7999 not in channel.messages
    assert asyncio.run(_file_ids(sessions)) == {2}

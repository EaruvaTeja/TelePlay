"""Subtitles: every stored language is listed and served (owner rule, 27-12-2026).

Replaces the English-only rule (U3.2.2). The serve route used to refuse non-English rows; now every
stored row with a Telegram message is served, and the listing keeps every language.
"""

import asyncio
import io
from datetime import datetime

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, FileSubtitle, User
from app.routers import files as files_router
from app.routers.files import get_subtitle

VTT = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nNative\n"


class _FakeTG:
    async def download_media(self, message, in_memory=True):
        if message == 903:
            return io.BytesIO(VTT.encode())
        return io.BytesIO(b"1\n00:00:01,000 --> 00:00:02,000\nHi\n")


@pytest.fixture
def world(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'all.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            db.add(File(id=1, user_id=1, file_id="tg1", file_unique_id="u1", channel_message_id=11,
                        file_name="Movie.mkv", file_size=100, file_type="video",
                        created_at=datetime(2026, 1, 1)))
            await db.flush()
            db.add_all([
                FileSubtitle(id=1, file_id=1, label="English SDH", language="en", source="sidecar",
                             format="srt", channel_message_id=901, telegram_file_id="s1"),
                FileSubtitle(id=2, file_id=1, label="Hindi", language="hi", source="sidecar",
                             format="srt", channel_message_id=902, telegram_file_id="s2", position=1),
                FileSubtitle(id=3, file_id=1, label="Native", language=None, source="sidecar",
                             format="vtt", channel_message_id=903, telegram_file_id="s3", position=2),
            ])
            await db.commit()
        return sessions

    sessions_ = asyncio.run(setup())
    monkeypatch.setattr(files_router, "tg_client", _FakeTG(), raising=False)

    async def _msg(message_id):
        return message_id

    monkeypatch.setattr(files_router, "get_message_from_channel", _msg)
    return sessions_


def test_english_track_is_served(world):
    async def run():
        async with world() as db:
            resp = await get_subtitle(file_id=1, sub_id=1, db=db, current_user=None)
            return resp.status_code
    assert asyncio.run(run()) == 200


def test_non_english_track_is_served(world):
    async def run():
        async with world() as db:
            resp = await get_subtitle(file_id=1, sub_id=2, db=db, current_user=None)
            return resp.status_code
    assert asyncio.run(run()) == 200


def test_vtt_is_passed_through_unchanged(world):
    async def run():
        async with world() as db:
            resp = await get_subtitle(file_id=1, sub_id=3, db=db, current_user=None)
            return resp.body.decode()
    assert asyncio.run(run()) == VTT


def test_unknown_track_is_still_404(world):
    from fastapi import HTTPException

    async def run():
        async with world() as db:
            with pytest.raises(HTTPException) as exc:
                await get_subtitle(file_id=1, sub_id=999, db=db, current_user=None)
            return exc.value.status_code
    assert asyncio.run(run()) == 404

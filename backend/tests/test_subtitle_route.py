"""W3.3.5 — subtitle route and FileResponse lists (offline, real sqlite).

Telegram is replaced by fakes at the files router boundary. Sync tests; async via asyncio.run.
"""

import asyncio
import io
from datetime import datetime

import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.models import Base, File, FileSubtitle, User
from app.routers import files as files_router
from app.routers.files import get_subtitle, list_files

SRT = (
    "1\n00:00:01,000 --> 00:00:03,500\nHello there\n\n"
    "2\n00:01:02,250 --> 00:01:04,000\nGeneral Kenobi\n"
)
VTT = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nNative\n"


class _FakeTG:
    def __init__(self, payloads):
        self.payloads = payloads  # message_id -> bytes

    async def download_media(self, message, in_memory=True):
        return io.BytesIO(self.payloads[message])


@pytest.fixture
def world(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'sub.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as db:
            db.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            db.add_all([
                File(id=1, user_id=1, file_id="tg1", file_unique_id="u1", channel_message_id=11,
                     file_name="Movie.mkv", file_size=100, file_type="video",
                     created_at=datetime(2026, 1, 1), audio_tracks=None),
                File(id=2, user_id=1, file_id="tg2", file_unique_id="u2", channel_message_id=22,
                     file_name="Other.mkv", file_size=100, file_type="video",
                     created_at=datetime(2026, 1, 2),
                     audio_tracks=[{"index": 0, "label": "eng", "language": "eng",
                                    "codec": "aac", "channels": 2, "default": True}]),
            ])
            await db.flush()
            db.add_all([
                FileSubtitle(id=100, file_id=1, label="en", language="en", source="sidecar",
                             format="srt", channel_message_id=901, telegram_file_id="s1"),
                FileSubtitle(id=101, file_id=1, label="native", language=None, source="sidecar",
                             format="vtt", channel_message_id=902, telegram_file_id="s2",
                             position=1),
            ])
            await db.commit()

    asyncio.run(setup())
    fake = _FakeTG({901: SRT.encode(), 902: VTT.encode("utf-8")})
    monkeypatch.setattr(files_router, "tg_client", fake)

    async def msg_lookup(message_id):
        return message_id if message_id in (901, 902) else None

    monkeypatch.setattr(files_router, "get_message_from_channel", msg_lookup)
    yield sessions
    asyncio.run(engine.dispose())


def _call(sessions, coro_fn):
    async def go():
        async with sessions() as db:
            return await coro_fn(db)

    return asyncio.run(go())


def _caller():
    return User(id=1, telegram_id=1, username="a", first_name="A", role="admin")


def test_srt_is_served_as_webvtt(world):
    res = _call(world, lambda db: get_subtitle(1, 100, db=db, current_user=_caller()))
    assert res.media_type == "text/vtt; charset=utf-8"
    body = res.body.decode()
    assert body.startswith("WEBVTT\n\n")
    assert "00:00:01.000 --> 00:00:03.500" in body
    assert "00:01:02.250 --> 00:01:04.000" in body
    assert "Hello there" in body and "," not in body.split("\n\n", 1)[1].split("\n", 1)[0]


def test_non_english_vtt_is_404_by_id(world):
    # U3.2.2: the 'native' track has no English tag or label, so it is never served.
    with pytest.raises(HTTPException) as info:
        _call(world, lambda db: get_subtitle(1, 101, db=db, current_user=_caller()))
    assert info.value.status_code == 404


def test_track_of_another_file_is_404(world):
    with pytest.raises(HTTPException) as info:
        _call(world, lambda db: get_subtitle(2, 100, db=db, current_user=_caller()))
    assert info.value.status_code == 404


def test_unknown_track_is_404(world):
    with pytest.raises(HTTPException) as info:
        _call(world, lambda db: get_subtitle(1, 999, db=db, current_user=_caller()))
    assert info.value.status_code == 404


def test_missing_telegram_message_is_404(world, monkeypatch):
    async def gone(message_id):
        return None

    monkeypatch.setattr(files_router, "get_message_from_channel", gone)
    with pytest.raises(HTTPException) as info:
        _call(world, lambda db: get_subtitle(1, 100, db=db, current_user=_caller()))
    assert info.value.status_code == 404


def test_oversized_subtitle_is_refused(world, monkeypatch):
    monkeypatch.setattr(files_router, "MAX_SUBTITLE_BYTES", 10)
    with pytest.raises(HTTPException) as info:
        _call(world, lambda db: get_subtitle(1, 100, db=db, current_user=_caller()))
    assert info.value.status_code == 404


def test_file_list_carries_audio_and_subtitle_lists_never_null(world):
    res = _call(
        world,
        lambda db: list_files(
            folder_id=None, file_type=None, search=None, watch="all",
            sort="newest", cursor=None, offset=0, limit=24, db=db, current_user=_caller(),
        ),
    )
    by_id = {f.id: f for f in res.files}
    assert by_id[1].audio_tracks == []          # NULL = not probed -> []
    assert by_id[2].audio_tracks[0].language == "eng"
    assert by_id[2].subtitles == []
    assert [s.id for s in by_id[1].subtitles] == [100]
    assert by_id[1].subtitles[0].model_dump() == {
        "id": 100, "label": "en", "language": "en", "source": "sidecar", "default": False,
    }

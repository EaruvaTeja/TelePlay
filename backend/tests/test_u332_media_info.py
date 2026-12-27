"""U3.3.2 — stored video info: the audio-switch route reads the upload probe, not a live ffprobe.

Real sqlite per test; ffprobe output is faked. The route test proves no live probe runs by making
the live probe raise, and by stopping the route right after the stored info is read.
"""

import asyncio
from datetime import datetime
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app import media_probe
from app.models import Base, File, User
from app.remux import RemuxLimiter, RemuxUnavailable, SourceInfo, h264_codec_string
from app.routers import streaming as s


@pytest.fixture
def db(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'media.db'}")
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def setup():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with sessions() as session:
            session.add(User(id=1, telegram_id=1, username="a", first_name="A", role="admin"))
            session.add(File(id=1, user_id=1, file_id="tg1", file_unique_id="u1", channel_message_id=11,
                             file_name="Movie.mkv", file_size=100, file_type="video",
                             created_at=datetime(2026, 1, 1), audio_tracks=None, video_string=None))
            await session.commit()

    asyncio.run(setup())
    monkeypatch.setattr(s, "async_session", sessions)
    monkeypatch.setattr(media_probe, "async_session", sessions)
    yield sessions
    asyncio.run(engine.dispose())


def _set(sessions, **values):
    async def go():
        async with sessions() as session:
            row = (await session.execute(select(File).where(File.id == 1))).scalar_one()
            for k, v in values.items():
                setattr(row, k, v)
            await session.commit()
    asyncio.run(go())


def test_parse_video_string_is_the_h264_string_and_empty_otherwise():
    h264 = {"streams": [{"codec_type": "video", "codec_name": "h264", "profile": "High", "level": 41}]}
    assert media_probe.parse_video_string(h264) == h264_codec_string("High", 41)
    hevc = {"streams": [{"codec_type": "video", "codec_name": "hevc", "profile": "Main", "level": 120}]}
    assert media_probe.parse_video_string(hevc) == ""
    # No real video stream found: this probe cannot tell, so NULL (the route then probes live).
    cover_only = {"streams": [{"codec_type": "video", "codec_name": "mjpeg",
                               "disposition": {"attached_pic": 1}}]}
    assert media_probe.parse_video_string(cover_only) is None
    assert media_probe.parse_video_string({"streams": []}) is None
    # H.264 with no profile or level: unknown, not "unsupported".
    bare_h264 = {"streams": [{"codec_type": "video", "codec_name": "h264"}]}
    assert media_probe.parse_video_string(bare_h264) is None


def test_run_media_probe_stores_the_video_string_with_the_audio_tracks(db, monkeypatch):
    data = {
        "streams": [
            {"codec_type": "video", "codec_name": "h264", "profile": "High", "level": 41},
            {"codec_type": "audio", "codec_name": "aac", "channels": 2, "tags": {"language": "eng"}},
        ],
        "format": {"format_name": "mov,mp4,m4a,3gp,3g2,mj2"},
    }

    async def fake_probe(message, size):
        return data

    monkeypatch.setattr(media_probe, "probe_telegram_json", fake_probe)
    asyncio.run(media_probe.run_media_probe(1, 100, object()))

    async def read():
        async with db() as session:
            return (await session.execute(select(File.audio_tracks, File.video_string).where(File.id == 1))).first()

    tracks, video = asyncio.run(read())
    assert tracks and tracks[0]["codec"] == "aac"
    assert video == h264_codec_string("High", 41)


def test_stored_info_is_used_without_a_live_probe(db, monkeypatch):
    _set(db, audio_tracks=[{"index": 1, "codec": "ac3"}, {"index": 0, "codec": "aac"}],
         video_string="avc1.64001f")
    monkeypatch.setattr(s, "_source_info", AsyncMock(side_effect=AssertionError("probed")))
    info = asyncio.run(s._file_source_info(1, "http://x"))
    assert info == SourceInfo(video_string="avc1.64001f", audio=((0, "aac"), (1, "ac3")))


def test_stored_unsupported_video_is_reported_without_a_live_probe(db, monkeypatch):
    _set(db, audio_tracks=[{"index": 0, "codec": "aac"}], video_string="")
    monkeypatch.setattr(s, "_source_info", AsyncMock(side_effect=AssertionError("probed")))
    info = asyncio.run(s._file_source_info(1, "http://x"))
    assert info.video_string is None
    assert info.audio == ((0, "aac"),)


def test_a_file_never_probed_for_video_still_uses_the_live_probe(db, monkeypatch):
    _set(db, audio_tracks=[{"index": 0, "codec": "aac"}], video_string=None)
    live = SourceInfo(video_string="avc1.64001f", audio=((0, "aac"),))
    mock = AsyncMock(return_value=live)
    monkeypatch.setattr(s, "_source_info", mock)
    assert asyncio.run(s._file_source_info(1, "http://x")) == live
    mock.assert_awaited_once()


def test_the_route_answers_from_stored_info_and_never_probes(db, monkeypatch):
    """Admission, auth, the stored info and the start measure all pass; the live probe must not run."""
    _set(db, audio_tracks=[{"index": 0, "codec": "aac"}], video_string="avc1.64001f")
    monkeypatch.setattr(s, "_auth_stream", AsyncMock(return_value={"role": "admin"}))
    monkeypatch.setattr(s, "ensure_stream_authorized", AsyncMock(return_value=None))
    monkeypatch.setattr(s, "_ffmpeg_exe", lambda: "ffmpeg")
    monkeypatch.setattr(s, "_source_info", AsyncMock(side_effect=AssertionError("probed")))
    monkeypatch.setattr(s, "measure_start", AsyncMock(return_value=0.0))

    class NoStart:
        def __init__(self, argv, limiter, **_kwargs):
            pass

        async def start(self):
            raise RemuxUnavailable("stop here: the stored info was used")

    monkeypatch.setattr(s, "RemuxSession", NoStart)
    lim = RemuxLimiter(1)
    monkeypatch.setattr(s, "remux_limiter", lim)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(s.remux_file(file_id=1, t="tok", track=0, start=0.0))
    assert exc.value.status_code == 503
    assert exc.value.detail["code"] == "REMUX_UNAVAILABLE"
    assert lim.active == 0  # the slot is given back


def test_a_failed_audio_write_stores_no_video_string(db, monkeypatch):
    data = {"streams": [{"codec_type": "video", "codec_name": "h264", "profile": "High", "level": 41},
                        {"codec_type": "audio", "codec_name": "aac", "channels": 2}]}

    async def boom(file_row_id, tracks):
        raise RuntimeError("audio write failed")

    monkeypatch.setattr(media_probe, "store_audio_tracks", boom)
    with pytest.raises(RuntimeError):
        asyncio.run(media_probe.store_probe_result(1, data))

    async def read():
        async with db() as session:
            return (await session.execute(select(File.audio_tracks, File.video_string).where(File.id == 1))).first()

    assert asyncio.run(read()) == (None, None)  # both NULL: the route probes live


def test_unknown_video_is_stored_as_null_not_as_unsupported(db):
    data = {"streams": [{"codec_type": "video", "codec_name": "h264"},
                        {"codec_type": "audio", "codec_name": "aac", "channels": 2}]}
    asyncio.run(media_probe.store_probe_result(1, data))

    async def read():
        async with db() as session:
            return (await session.execute(select(File.audio_tracks, File.video_string).where(File.id == 1))).first()

    tracks, video = asyncio.run(read())
    assert tracks and tracks[0]["codec"] == "aac"
    assert video is None

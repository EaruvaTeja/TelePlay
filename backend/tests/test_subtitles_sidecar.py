"""W3.3.4 — sidecar subtitle linking (app/subtitles.py), offline on sqlite.

Sync tests; async work runs through asyncio.run.
"""

import asyncio
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app import models
from app.database import Base
from app.subtitles import (
    SidecarLinkError,
    derive_label,
    insert_sidecar_row,
    resolve_sidecar_video,
    srt_to_webvtt,
    subtitle_format,
)


@pytest.fixture
def session_factory(tmp_path):
    eng = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'sub.db'}")

    async def build():
        async with eng.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.execute(models.User.__table__.insert().values(
                id=1, telegram_id=1, role="admin", auth_version=0,
                last_active=models.utcnow_naive(), created_at=models.utcnow_naive(),
            ))
            await conn.execute(models.User.__table__.insert().values(
                id=2, telegram_id=2, role="admin", auth_version=0,
                last_active=models.utcnow_naive(), created_at=models.utcnow_naive(),
            ))
            for fid, user_id, name, unique, msg in [
                (10, 1, "Movie.mkv", "uniq-movie", 100),
                (11, 1, "Show.S01E01.mkv", "uniq-show", 101),
                (12, 2, "Movie.mkv", "uniq-other", 102),
                (13, 1, "Dup.mkv", "uniq-dup-a", 103),
                (14, 1, "Dup.mp4", "uniq-dup-b", 104),
            ]:
                await conn.execute(models.File.__table__.insert().values(
                    id=fid, user_id=user_id, file_id=f"tg{fid}", file_unique_id=unique,
                    channel_message_id=msg, file_name=name, file_size=1,
                    file_type="video", created_at=models.utcnow_naive(),
                    updated_at=models.utcnow_naive(),
                ))

    asyncio.run(build())
    yield async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)
    asyncio.run(eng.dispose())


def _run(factory, coro_fn):
    async def go():
        async with factory() as db:
            return await coro_fn(db)

    return asyncio.run(go())


def test_format_detection():
    assert subtitle_format("a.SRT") == "srt"
    assert subtitle_format("a.vtt") == "vtt"
    assert subtitle_format("a.pdf") is None
    assert subtitle_format(None) is None


def test_label_from_video_base_name():
    assert derive_label("Movie.en.srt", "Movie.mkv") == ("en", "en")
    assert derive_label("Movie.srt", "Movie.mkv") == ("Subtitles", None)
    assert derive_label("Other name.srt", "Movie.mkv") == ("other name", None)


def test_base_name_link_attaches_one_row(session_factory):
    async def go(db):
        video = await resolve_sidecar_video(
            db, user_id=1, subtitle_name="Show.S01E01.srt", reply_file_unique_id=None
        )
        assert video.id == 11
        row = await insert_sidecar_row(
            db, video=video, subtitle_name="Show.S01E01.en.srt", fmt="srt",
            channel_message_id=900, telegram_file_id="sub-tg",
        )
        return row

    row = _run(session_factory, go)
    assert row.source == "sidecar"
    assert row.label == "en" and row.language == "en"
    assert row.format == "srt" and row.kind == "subtitle"
    assert row.is_default is False and row.position == 0

    async def count(db):
        return (await db.execute(select(models.FileSubtitle).where(models.FileSubtitle.file_id == 11))).all()

    assert len(_run(session_factory, count)) == 1


def test_reply_link_wins_over_name(session_factory):
    async def go(db):
        # Name points nowhere, but the reply targets Show (file_unique_id uniq-show).
        return await resolve_sidecar_video(
            db, user_id=1, subtitle_name="Whatever.srt", reply_file_unique_id="uniq-show"
        )

    assert _run(session_factory, go).id == 11


def test_reply_to_non_library_message_is_refused(session_factory):
    async def go(db):
        await resolve_sidecar_video(
            db, user_id=1, subtitle_name="Movie.srt", reply_file_unique_id="nope"
        )

    with pytest.raises(SidecarLinkError) as info:
        _run(session_factory, go)
    assert "not a video in your library" in info.value.message


def test_unmatched_subtitle_is_refused(session_factory):
    async def go(db):
        await resolve_sidecar_video(
            db, user_id=1, subtitle_name="Nothing.srt", reply_file_unique_id=None
        )

    with pytest.raises(SidecarLinkError) as info:
        _run(session_factory, go)
    assert "No video" in info.value.message


def test_ambiguous_name_is_refused(session_factory):
    async def go(db):
        await resolve_sidecar_video(
            db, user_id=1, subtitle_name="Dup.srt", reply_file_unique_id=None
        )

    with pytest.raises(SidecarLinkError) as info:
        _run(session_factory, go)
    assert "More than one video" in info.value.message


def test_other_users_video_never_matches(session_factory):
    async def go(db):
        # user 2 owns Movie.mkv (id 12); user 1 owns Movie.mkv (id 10).
        return await resolve_sidecar_video(
            db, user_id=2, subtitle_name="Movie.srt", reply_file_unique_id=None
        )

    assert _run(session_factory, go).id == 12


def test_duplicate_label_is_refused(session_factory):
    async def insert(db, name, msg):
        video = await db.get(models.File, 10)
        return await insert_sidecar_row(
            db, video=video, subtitle_name=name, fmt="srt",
            channel_message_id=msg, telegram_file_id=f"sub-{msg}",
        )

    _run(session_factory, lambda db: insert(db, "Movie.en.srt", 700))
    with pytest.raises(SidecarLinkError) as info:
        _run(session_factory, lambda db: insert(db, "Movie.en.vtt", 701))
    assert "already attached" in info.value.message


def test_srt_to_webvtt_converts_timestamps_and_header():
    srt = "1\r\n00:00:01,000 --> 00:00:03,500\r\nHello\r\n\r\n2\r\n00:01:02,250 --> 00:01:04,000\r\nBye\r\n"
    out = srt_to_webvtt(srt)
    assert out.startswith("WEBVTT\n\n")
    assert "00:00:01.000 --> 00:00:03.500" in out
    assert "00:01:02.250 --> 00:01:04.000" in out
    assert "," not in out.split("\n", 2)[2].replace("Hello", "").replace("Bye", "")


def test_subtitle_name_with_sanitised_characters_matches_stored_video(tmp_path):
    """Regression: 'Movie: Title' is stored as 'Movie_ Title'; the subtitle must still match."""
    from app.subtitles import resolve_sidecar_video as resolve

    eng = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'san.db'}")
    factory = async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)

    async def build():
        async with eng.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.execute(models.User.__table__.insert().values(
                id=1, telegram_id=1, role="admin", auth_version=0,
                last_active=models.utcnow_naive(), created_at=models.utcnow_naive(),
            ))
            await conn.execute(models.File.__table__.insert().values(
                id=50, user_id=1, file_id="tg50", file_unique_id="u50", channel_message_id=500,
                file_name="Movie_ Title.mkv", file_size=1, file_type="video",
                created_at=models.utcnow_naive(), updated_at=models.utcnow_naive(),
            ))

    asyncio.run(build())

    async def go():
        async with factory() as db:
            return await resolve(db, user_id=1, subtitle_name="Movie: Title.srt", reply_file_unique_id=None)

    try:
        assert asyncio.run(go()).id == 50
        assert derive_label("Movie: Title.srt", "Movie_ Title.mkv") == ("Subtitles", None)
    finally:
        asyncio.run(eng.dispose())


def test_language_suffix_matches_bare_video_name(session_factory):
    async def go(db, name):
        return await resolve_sidecar_video(db, user_id=1, subtitle_name=name, reply_file_unique_id=None)

    for name in ("Movie.en.srt", "Movie.eng.vtt", "Movie.hi.srt", "Movie.hin.srt", "Movie.te.srt", "Movie.tel.vtt"):
        assert _run(session_factory, lambda db, n=name: go(db, n)).id == 10, name


def test_language_suffix_label_and_language(session_factory):
    assert derive_label("Movie.hin.srt", "Movie.mkv") == ("hin", "hin")
    assert derive_label("Movie.te.vtt", "Movie.mkv") == ("te", "te")


def test_language_suffix_with_ambiguous_base_is_refused(session_factory):
    async def go(db):
        await resolve_sidecar_video(db, user_id=1, subtitle_name="Dup.en.srt", reply_file_unique_id=None)

    with pytest.raises(SidecarLinkError) as info:
        _run(session_factory, go)
    assert "More than one video" in info.value.message


def test_non_language_suffix_is_not_stripped(session_factory):
    async def go(db):
        await resolve_sidecar_video(db, user_id=1, subtitle_name="Movie.commentary.srt", reply_file_unique_id=None)

    with pytest.raises(SidecarLinkError) as info:
        _run(session_factory, go)
    assert "No video" in info.value.message


def test_exact_name_wins_over_language_fallback(tmp_path):
    from app.subtitles import resolve_sidecar_video as resolve

    eng = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'exact.db'}")
    factory = async_sessionmaker(eng, class_=AsyncSession, expire_on_commit=False)

    async def build():
        async with eng.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.execute(models.User.__table__.insert().values(
                id=1, telegram_id=1, role="admin", auth_version=0,
                last_active=models.utcnow_naive(), created_at=models.utcnow_naive(),
            ))
            for fid, name in [(60, "Movie.mkv"), (61, "Movie.en.mkv")]:
                await conn.execute(models.File.__table__.insert().values(
                    id=fid, user_id=1, file_id=f"tg{fid}", file_unique_id=f"u{fid}",
                    channel_message_id=600 + fid, file_name=name, file_size=1, file_type="video",
                    created_at=models.utcnow_naive(), updated_at=models.utcnow_naive(),
                ))

    asyncio.run(build())

    async def go():
        async with factory() as db:
            return await resolve(db, user_id=1, subtitle_name="Movie.en.srt", reply_file_unique_id=None)

    try:
        assert asyncio.run(go()).id == 61  # "Movie.en.mkv" is the exact base name "movie.en"
    finally:
        asyncio.run(eng.dispose())


def test_candidate_bases():
    from app.subtitles import candidate_bases

    assert candidate_bases("Movie.en.srt") == ("movie.en", "movie")
    assert candidate_bases("Movie.srt") == ("movie", None)
    assert candidate_bases("Movie.commentary.srt") == ("movie.commentary", None)


def test_sidecar_languages_are_all_accepted_by_the_listing():
    from app.subtitles import listing_subtitle_rows

    rows = [
        SimpleNamespace(source="sidecar", label="Hindi", language="hi", position=0, id=1),
        SimpleNamespace(source="sidecar", label="English", language="en", position=1, id=2),
    ]
    assert [r.id for r in listing_subtitle_rows(rows)] == [1, 2]

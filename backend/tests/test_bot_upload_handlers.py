"""Handler-level tests (W3.3.3 probe scheduling, W3.3.4 subtitle upload).

Calls the real bot.handle_file with the fake Telegram objects and the
per-test sqlite fixture from test_bot_access.py. Telegram forward and delete
are mocked; the probe scheduler is mocked so no background task runs.
"""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from upload_run import run_upload
from sqlalchemy import select

from app import models
from app.subtitles import MAX_SUBTITLE_BYTES
from test_bot_access import FakeMessage, FakeUploadMessage, patched_bot  # noqa: F401  (fixture)

SENDER = 999000111  # active family member, role admin (seeded by patched_bot)


class FakeDocMessage(FakeMessage):
    """A private-chat message carrying a document (subtitle or other)."""

    def __init__(self, file_name, file_size=100, reply_to=None):
        super().__init__(SENDER, "doc")
        self.document = SimpleNamespace(
            file_id=f"tg-{file_name}", file_unique_id=f"u-{file_name}", file_name=file_name,
            file_size=file_size, mime_type="application/x-subrip", duration=None,
            width=None, height=None, thumbs=[],
        )
        self.reply_to_message = reply_to

    async def reply(self, text, **kwargs):
        self.replies.append((text, kwargs))
        if text.startswith("📥 Processing"):
            return self.status_message


def _video_row(id_, name, unique, msg_id):
    return models.File(
        id=id_, file_id=f"tg{id_}", file_unique_id=unique,
        channel_message_id=msg_id, file_name=name, file_size=100, file_type="video",
    )


def _seed(sess, rows):
    async def go():
        async with sess() as db:
            user = (await db.execute(
                select(models.User).where(models.User.telegram_id == SENDER)
            )).scalar_one()
            for row in rows:
                row.user_id = user.id
                db.add(row)
            await db.commit()

    asyncio.run(go())


def _query(sess, model, *clauses):
    async def go():
        async with sess() as db:
            return (await db.execute(select(model).where(*clauses))).scalars().all()

    return asyncio.run(go())


@pytest.fixture
def wired(patched_bot, monkeypatch):
    bot, _, _, sess = patched_bot
    forward = AsyncMock(return_value=SimpleNamespace(id=900))
    delete = AsyncMock(return_value=True)
    schedule = Mock()
    monkeypatch.setattr(bot, "forward_to_storage_channel", forward)
    monkeypatch.setattr(bot, "delete_from_storage_channel", delete)
    monkeypatch.setattr(bot, "schedule_audio_probe", schedule)
    return SimpleNamespace(bot=bot, sess=sess, forward=forward, delete=delete, schedule=schedule)


def _handle(bot, message):
    run_upload(message)


@pytest.mark.parametrize("subtitle", [False, True])
def test_worker_rejects_member_revoked_after_admission(wired, subtitle, monkeypatch):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(10, "Movie.mkv", "vu-10", 100)])
    msg = FakeDocMessage("Movie.srt") if subtitle else FakeUploadMessage(SENDER)

    async def queue_then_revoke():
        await bot.handle_file(None, msg)
        submit.assert_called_once()
        async with sess() as db:
            member = (await db.execute(
                select(models.FamilyMember).where(models.FamilyMember.telegram_id == SENDER)
            )).scalar_one()
            member.active = False
            await db.commit()
        await bot._process_upload(submit.call_args.args[1])

    submit = Mock()
    monkeypatch.setattr(bot, "upload_queue", SimpleNamespace(submit=submit, pending=lambda: 0))
    asyncio.run(queue_then_revoke())
    wired.forward.assert_not_awaited()
    assert len(_query(sess, models.File)) == 1
    assert not _query(sess, models.FileSubtitle)
    assert msg.status_message.edits[-1][0].startswith("🚫 **Access Restricted**")


# ── W3.3.4: subtitle upload handling ─────────────────────────────────────────

def test_reply_to_video_attaches_subtitle(wired):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(10, "Movie.mkv", "vu-10", 100)])
    reply = SimpleNamespace(video=SimpleNamespace(file_unique_id="vu-10"), audio=None, document=None)
    msg = FakeDocMessage("anything.srt", reply_to=reply)

    _handle(bot, msg)

    wired.forward.assert_awaited_once_with(msg)
    rows = _query(sess, models.FileSubtitle, models.FileSubtitle.file_id == 10)
    assert len(rows) == 1
    assert (rows[0].source, rows[0].format, rows[0].channel_message_id) == ("sidecar", "srt", 900)
    assert msg.status_message.edits[-1][0].startswith("✅ Subtitle")
    wired.schedule.assert_not_called()


def test_base_name_link_attaches_subtitle(wired):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(11, "Show.S01E01.mkv", "vu-11", 101)])
    msg = FakeDocMessage("Show.S01E01.srt")

    _handle(bot, msg)

    rows = _query(sess, models.FileSubtitle, models.FileSubtitle.file_id == 11)
    assert len(rows) == 1
    assert msg.status_message.edits[-1][0].startswith("✅ Subtitle")


def test_name_with_characters_stored_as_underscore_still_attaches(wired):
    """Regression: 'Movie: Title' is stored as 'Movie_ Title'; the handler must still link it."""
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(12, "Movie_ Title.mkv", "vu-12", 102)])
    msg = FakeDocMessage("Movie: Title.srt")

    _handle(bot, msg)

    assert len(_query(sess, models.FileSubtitle, models.FileSubtitle.file_id == 12)) == 1
    assert msg.status_message.edits[-1][0].startswith("✅ Subtitle")


def test_unmatched_subtitle_is_refused_and_not_stored(wired):
    bot, sess = wired.bot, wired.sess
    msg = FakeDocMessage("Nothing.srt")

    _handle(bot, msg)

    wired.forward.assert_not_awaited()
    assert _query(sess, models.FileSubtitle) == []
    assert msg.status_message.edits[-1][0].startswith("❌ No video")


def test_ambiguous_subtitle_is_refused(wired):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(13, "Dup.mkv", "vu-13", 103), _video_row(14, "Dup.mp4", "vu-14", 104)])
    msg = FakeDocMessage("Dup.srt")

    _handle(bot, msg)

    wired.forward.assert_not_awaited()
    assert _query(sess, models.FileSubtitle) == []
    assert msg.status_message.edits[-1][0].startswith("❌ More than one video")


def test_duplicate_label_is_refused_and_forwarded_copy_removed(wired):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(15, "Movie.mkv", "vu-15", 105)])
    _handle(bot, FakeDocMessage("Movie.srt"))
    wired.forward.return_value = SimpleNamespace(id=901)
    second = FakeDocMessage("Movie.vtt")

    _handle(bot, second)

    rows = _query(sess, models.FileSubtitle, models.FileSubtitle.file_id == 15)
    assert len(rows) == 1
    wired.delete.assert_awaited_once_with(901)
    assert second.status_message.edits[-1][0].startswith("❌ A subtitle labelled")


def test_oversized_subtitle_is_refused_before_forwarding(wired):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(16, "Big.mkv", "vu-16", 106)])
    msg = FakeDocMessage("Big.srt", file_size=MAX_SUBTITLE_BYTES + 1)

    _handle(bot, msg)

    wired.forward.assert_not_awaited()
    assert msg.status_message.edits[-1][0].startswith("❌ Subtitle files must be")


def test_db_failure_after_forward_removes_the_forwarded_copy(wired, monkeypatch):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(17, "Fail.mkv", "vu-17", 107)])

    async def boom(*args, **kwargs):
        raise RuntimeError("db down")

    monkeypatch.setattr(bot, "insert_sidecar_row", boom)
    msg = FakeDocMessage("Fail.srt")

    _handle(bot, msg)

    wired.delete.assert_awaited_once_with(900)
    assert msg.status_message.edits[-1][0].startswith("❌ Failed to save the subtitle")


def test_other_documents_take_the_normal_upload_path(wired):
    bot, sess = wired.bot, wired.sess
    msg = FakeDocMessage("notes.pdf")

    _handle(bot, msg)

    wired.forward.assert_awaited_once_with(msg)
    assert msg.status_message.edits[-1][0].startswith("✅ **File saved")
    wired.schedule.assert_not_called()  # document, not probed


# ── W3.3.3: probe scheduling in the upload path ──────────────────────────────

def test_new_video_upload_schedules_probe_after_save(wired):
    bot, sess = wired.bot, wired.sess
    msg = FakeUploadMessage(SENDER)
    wired.forward.return_value = SimpleNamespace(id=808)

    _handle(bot, msg)

    wired.schedule.assert_called_once()
    file_row_id, size, forwarded = wired.schedule.call_args.args
    rows = _query(sess, models.File, models.File.channel_message_id == 808)
    assert len(rows) == 1 and rows[0].id == file_row_id
    assert rows[0].audio_tracks is None  # not probed yet
    assert (size, forwarded.id) == (100, 808)


def test_audio_upload_schedules_probe(wired):
    bot, sess = wired.bot, wired.sess
    msg = FakeUploadMessage(SENDER)
    msg.video = None
    msg.audio = SimpleNamespace(
        file_id="a-id", file_unique_id="a-u", file_name="song.mp3", file_size=50,
        mime_type="audio/mpeg", duration=1, performer=None, title=None, thumbs=[],
    )
    wired.forward.return_value = SimpleNamespace(id=809)

    _handle(bot, msg)

    wired.schedule.assert_called_once()


def test_already_probed_duplicate_is_not_scheduled_again(wired):
    bot, sess = wired.bot, wired.sess
    row = _video_row(20, "Probed.mkv", "vu-20", 808)
    row.audio_tracks = []  # already probed
    _seed(sess, [row])
    wired.forward.return_value = SimpleNamespace(id=808)

    _handle(bot, FakeUploadMessage(SENDER))

    wired.schedule.assert_not_called()


def test_unprobed_duplicate_is_scheduled(wired):
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(21, "Unprobed.mkv", "vu-21", 818)])
    wired.forward.return_value = SimpleNamespace(id=818)

    _handle(bot, FakeUploadMessage(SENDER))

    wired.schedule.assert_called_once()
    assert wired.schedule.call_args.args[0] == 21


def test_language_suffixed_subtitle_attaches_without_reply(wired):
    """A subtitle named '<video>.<lang>.srt' attaches with no reply to the video."""
    bot, sess = wired.bot, wired.sess
    _seed(sess, [_video_row(30, "Feature.mkv", "vu-30", 130)])
    msg = FakeDocMessage("Feature.hin.srt")

    _handle(bot, msg)

    rows = _query(sess, models.FileSubtitle, models.FileSubtitle.file_id == 30)
    assert len(rows) == 1
    assert (rows[0].label, rows[0].language) == ("hin", "hin")
    assert msg.status_message.edits[-1][0].startswith("✅ Subtitle")

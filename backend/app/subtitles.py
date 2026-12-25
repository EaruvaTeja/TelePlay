"""Subtitle helpers: sidecar linking (W3.3.4) and SRT to WebVTT conversion (W3.3.5).

Subtitle bytes are never stored in the database. The bot forwards the .srt or
.vtt document to the storage channel and keeps only its message id.
"""

from __future__ import annotations

import os
import re
from typing import Optional  # noqa: UP035

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .filenames import sanitize_upload_name
from .models import File, FileSubtitle

SUBTITLE_EXTENSIONS = {".srt": "srt", ".vtt": "vtt"}

# Language tags accepted as a trailing name part, e.g. "Movie.en.srt".
# ISO 639-1 and 639-2 codes (both bibliographic and terminology forms where they differ).
LANGUAGE_SUFFIXES = frozenset({
    "en", "eng", "hi", "hin", "te", "tel", "ta", "tam", "ml", "mal", "kn", "kan",
    "bn", "ben", "mr", "mar", "gu", "guj", "pa", "pan", "ur", "urd",
    "es", "spa", "fr", "fra", "fre", "de", "deu", "ger", "it", "ita", "pt", "por",
    "ru", "rus", "ja", "jpn", "ko", "kor", "zh", "zho", "chi", "ar", "ara",
    "tr", "tur", "id", "ind", "th", "tha", "vi", "vie", "nl", "nld", "dut",
    "sv", "swe", "pl", "pol", "fa", "fas", "per", "he", "heb", "el", "ell", "gre",
})
MAX_SUBTITLE_BYTES = 1024 * 1024  # subtitle files are tiny; refuse anything larger
_LANGUAGE_RE = re.compile(r"[a-z]{2,3}")


ENGLISH_LANGUAGE_TAGS = frozenset({"en", "eng", "english"})


def is_english_subtitle(label: Optional[str], language: Optional[str]) -> bool:
    """Return True only for English subtitle metadata.

    Supports ISO 639-1/2 tags and human-readable English labels so sidecar
    files such as Movie.en.srt and Movie.English.srt are both accepted.
    """
    candidates = (
        (language or "").strip().lower(),
        (label or "").strip().lower(),
    )
    return any(
        candidate in ENGLISH_LANGUAGE_TAGS
        or candidate.startswith("english ")
        for candidate in candidates
    )


class SidecarLinkError(Exception):
    """User-facing refusal. The message is sent to the person as-is."""

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


def subtitle_format(file_name: Optional[str]) -> Optional[str]:
    """'srt' or 'vtt' for a subtitle file name, else None."""
    ext = os.path.splitext((file_name or "").lower())[1]
    return SUBTITLE_EXTENSIONS.get(ext)


def _stem(name: Optional[str]) -> str:
    return os.path.splitext(os.path.basename(name or ""))[0].strip().lower()


def _subtitle_stem(name: Optional[str]) -> str:
    """Stem of a subtitle name as it would be stored: same sanitising as uploads.

    Stored video names are already sanitised, so subtitle names must be too
    before they are compared with them.
    """
    return _stem(sanitize_upload_name(name or ""))


def candidate_bases(subtitle_name: Optional[str]) -> tuple[str, Optional[str]]:
    """(base, language_base) for matching a subtitle to a video.

    'Movie.en.srt' gives ('movie.en', 'movie'); 'Movie.srt' gives ('movie', None).
    Only one trailing part is treated as a language, and only if it is in LANGUAGE_SUFFIXES.
    """
    base = _subtitle_stem(subtitle_name)
    if "." in base:
        head, tail = base.rsplit(".", 1)
        if head and tail in LANGUAGE_SUFFIXES:
            return base, head
    return base, None


def derive_label(subtitle_name: str, video_name: Optional[str]) -> tuple[str, Optional[str]]:
    """Menu label and language for a sidecar.

    'movie.en.srt' for 'movie.mkv' gives ('en', 'en'). A name that does not
    start with the video's base name is used whole, with no language.
    """
    sub = _subtitle_stem(subtitle_name)
    vid = _stem(video_name)
    rest = sub[len(vid):] if vid and sub.startswith(vid) else sub
    rest = rest.strip(" ._-")
    if not rest:
        return "Subtitles", None
    language = rest if _LANGUAGE_RE.fullmatch(rest) else None
    return rest[:200], language


async def resolve_sidecar_video(
    db: AsyncSession,
    *,
    user_id: int,
    subtitle_name: str,
    reply_file_unique_id: Optional[str],
) -> File:
    """Find the video a subtitle belongs to (W-D23).

    1. A reply to a video message wins: match on the replied file's unique id.
    2. Otherwise the subtitle's base name must equal exactly one of this user's
       video names. Several matches are refused and the person is asked to reply.
    """
    if reply_file_unique_id:
        result = await db.execute(
            select(File)
            .where(File.user_id == user_id, File.file_unique_id == reply_file_unique_id)
            .order_by(File.id.desc())
            .limit(1)
        )
        video = result.scalars().first()
        if video is None:
            raise SidecarLinkError(
                "❌ The message you replied to is not a video in your library. "
                "Reply to the video, or name the subtitle like the video."
            )
        return video

    base, lang_base = candidate_bases(subtitle_name)
    names = [base] if lang_base is None else [base, lang_base]
    clauses = []
    for name in names:
        clauses.append(func.lower(File.file_name).like(f"{name}.%"))
        clauses.append(func.lower(File.file_name) == name)
    result = await db.execute(
        select(File).where(
            File.user_id == user_id,
            File.file_type.in_(("video", "audio")),
            or_(*clauses),
        )
        .order_by(File.id.desc())
    )
    rows = result.scalars().all()
    # An exact base-name match wins. Only when there is none does a language
    # suffix ("Movie.en.srt" for "Movie.mkv") fall back to the bare name.
    matches = [f for f in rows if _stem(f.file_name) == base]
    if not matches and lang_base is not None:
        matches = [f for f in rows if _stem(f.file_name) == lang_base]
    if not matches:
        raise SidecarLinkError(
            "❌ No video in your library matches this subtitle's name. "
            "Upload the video first, or reply to the video with the subtitle."
        )
    if len(matches) > 1:
        raise SidecarLinkError(
            "❌ More than one video has this name. Reply to the video you want this subtitle for."
        )
    return matches[0]


async def insert_sidecar_row(
    db: AsyncSession,
    *,
    video: File,
    subtitle_name: str,
    fmt: str,
    channel_message_id: int,
    telegram_file_id: str,
) -> FileSubtitle:
    """Insert a sidecar row. Refuses a duplicate label for the same video."""
    label, language = derive_label(subtitle_name, video.file_name)
    existing = await db.execute(
        select(FileSubtitle.id).where(
            FileSubtitle.file_id == video.id,
            FileSubtitle.source == "sidecar",
            FileSubtitle.label == label,
        )
    )
    if existing.first() is not None:
        raise SidecarLinkError(f"❌ A subtitle labelled '{label}' is already attached to this video.")

    count = await db.execute(select(func.count(FileSubtitle.id)).where(FileSubtitle.file_id == video.id))
    row = FileSubtitle(
        file_id=video.id,
        label=label,
        language=language,
        source="sidecar",
        format=fmt,
        kind="subtitle",
        is_default=False,
        position=int(count.scalar() or 0),
        channel_message_id=channel_message_id,
        telegram_file_id=telegram_file_id,
        extra={},
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise SidecarLinkError(f"❌ A subtitle labelled '{label}' is already attached to this video.") from exc
    await db.refresh(row)
    return row


def listing_subtitle_rows(rows: list[FileSubtitle]) -> list[FileSubtitle]:
    """Rows shown in the player list (U3.2.3): an embedded track is dropped when a sidecar has the same label.

    The sidecar is the file the person chose, so it wins; the embedded copy of it would be a duplicate.
    Only an English sidecar can hide an embedded track, because embedded tracks are English-only.
    """
    sidecar_labels = {
        (r.label or "").strip().lower()
        for r in rows
        if r.source == "sidecar" and is_english_subtitle(r.label, r.language)
    }
    return [r for r in rows if not (r.source == "embedded" and (r.label or "").strip().lower() in sidecar_labels)]


async def insert_embedded_row(
    file_id: int,
    *,
    label: str,
    language: Optional[str],
    codec: Optional[str],
    channel_message_id: int,
    telegram_file_id: Optional[str],
) -> bool:
    """Record one extracted embedded track (U3.2.3). False when the video is gone or the label exists."""
    from .database import async_session  # local import: keeps this module free of engine setup

    async with async_session() as db:
        # Row lock: a concurrent file delete (bot.py) waits on this row, so an insert cannot land on a file
        # that is being removed. Ignored on SQLite (tests).
        if (await db.execute(select(File.id).where(File.id == file_id).with_for_update(read=True))).first() is None:
            return False
        duplicate = await db.execute(
            select(FileSubtitle.id).where(
                FileSubtitle.file_id == file_id,
                FileSubtitle.source == "embedded",
                FileSubtitle.label == label,
            )
        )
        if duplicate.first() is not None:
            return False
        count = await db.execute(select(func.count(FileSubtitle.id)).where(FileSubtitle.file_id == file_id))
        db.add(
            FileSubtitle(
                file_id=file_id,
                label=label,
                language=language,
                source="embedded",
                format="vtt",
                kind="subtitle",
                codec=codec,
                is_default=False,
                position=int(count.scalar() or 0),
                channel_message_id=channel_message_id,
                telegram_file_id=telegram_file_id,
                extra={},
            )
        )
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            return False
        return True


async def find_embedded_row(file_id: int, channel_message_id: int) -> bool:
    """True when an embedded subtitle row for this file already points at this storage message (U3.2.3)."""
    from .database import async_session  # local import: keeps this module free of engine setup

    async with async_session() as db:
        found = await db.execute(
            select(FileSubtitle.id).where(
                FileSubtitle.file_id == file_id,
                FileSubtitle.source == "embedded",
                FileSubtitle.channel_message_id == channel_message_id,
            )
        )
        return found.first() is not None


def srt_to_webvtt(text: str) -> str:
    """Convert SRT text to WebVTT (W3.3.5). Timestamps '00:00:01,000' become '00:00:01.000'."""
    body = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("﻿").strip("\n")
    body = re.sub(
        r"(\d{2}:\d{2}:\d{2}),(\d{3})",
        r"\1.\2",
        body,
    )
    return "WEBVTT\n\n" + body + "\n"

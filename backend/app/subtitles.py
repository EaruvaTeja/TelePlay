"""Subtitle helpers: sidecar linking (W3.3.4) and SRT to WebVTT conversion (W3.3.5).

Subtitle bytes are never stored in the database. The bot forwards the .srt or
.vtt document to the storage channel and keeps only its message id.
"""

from __future__ import annotations

import os
import re
from typing import Optional  # noqa: UP035

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from .filenames import sanitize_upload_name
from .models import File, FileSubtitle

SUBTITLE_EXTENSIONS = {".srt": "srt", ".vtt": "vtt"}
MAX_SUBTITLE_BYTES = 1024 * 1024  # subtitle files are tiny; refuse anything larger
_LANGUAGE_RE = re.compile(r"[a-z]{2,3}")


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

    base = _subtitle_stem(subtitle_name)
    result = await db.execute(
        select(File).where(
            File.user_id == user_id,
            File.file_type.in_(("video", "audio")),
            func.lower(File.file_name).like(f"{base}.%") | (func.lower(File.file_name) == base),
        )
        .order_by(File.id.desc())
    )
    matches = [f for f in result.scalars().all() if _stem(f.file_name) == base]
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


def srt_to_webvtt(text: str) -> str:
    """Convert SRT text to WebVTT (W3.3.5). Timestamps '00:00:01,000' become '00:00:01.000'."""
    body = text.replace("\r\n", "\n").replace("\r", "\n").lstrip("﻿").strip("\n")
    body = re.sub(
        r"(\d{2}:\d{2}:\d{2}),(\d{3})",
        r"\1.\2",
        body,
    )
    return "WEBVTT\n\n" + body + "\n"

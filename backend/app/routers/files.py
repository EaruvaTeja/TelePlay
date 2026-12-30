"""
backend/app/routers/files.py — flat shared library API.

Data model (deliberate, documented)
-----------------------------------
Hearth uses ONE shared household library, not per-user isolation:
  * READ  (list / get / continue-watching / progress): any authenticated user,
    family or guest.
  * WRITE (delete / batch-delete): family only (`require_admin`).
`File.user_id` records the UPLOADER, not an access boundary. Watch progress IS
per-user, so family and guest never share resume points.

Flat library
------------
There are no folders in the product. The legacy `folder_id` query parameter is
accepted for client compatibility but IGNORED: every file appears in the single
"All videos" list, newest first, so a fresh bot upload is immediately on top.

Delete semantics (two-system safety)
------------------------------------
Telegram is the source of truth for media bytes. Deletion is therefore:
  1. delete the storage-channel message(s) and CHECK the result;
  2. only on confirmed success, delete the database row(s) and commit;
  3. invalidate metadata / thumbnail / byte caches.
If Telegram deletion fails, nothing is removed from the database and the caller
gets 502 TELEGRAM_DELETE_FAILED so the operation can be retried. Rows whose
Telegram message was already removed externally are reconciled by `/sync`.
If the database commit fails after a confirmed Telegram delete, we log loudly
and return 500 DB_DELETE_FAILED; `/sync` will clean the dead row.

Removed endpoints (flat-library workflow)
-----------------------------------------
  PATCH  /files/{id}          (rename)      -> removed
  POST   /files/batch-move    (move)        -> removed
  GET    /files/recent                      -> never existed here; use /tv/recent
  GET    /files/storage                     -> removed ("unlimited" marketing)
"""

from __future__ import annotations

import base64
import json
import logging
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ..auth import get_current_user, require_admin
from ..database import get_db
from ..models import File, FileSubtitle, User, WatchProgress, utcnow_naive
from ..subtitle_cache import subtitle_text_cache
from ..schemas import (
    BatchDeleteResult,
    BatchDeleteRequest,
    FileCountsOut,
    FileListResponse,
    FileResponse,
    WatchProgressOut,
    WatchProgressUpdate,
)
from ..services import (
    add_urls_to_file,
    escape_like,
    fetch_continue_watching_files,
)
from ..subtitles import MAX_SUBTITLE_BYTES, srt_to_webvtt
from ..telegram import (
    delete_from_storage_channel_with_reason,
    get_message_from_channel,
    tg_client,
)
from .streaming import invalidate_meta

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/files", tags=["Files"])

# A video is "watched" at 95 % so credits/outros leave Continue Watching.
COMPLETE_RATIO = 0.95

# Hard cap on a single batch delete (protects Telegram + the DB transaction).
MAX_BATCH_DELETE = 200

# Telegram deleteMessages accepts at most 100 ids per call.
TELEGRAM_DELETE_CHUNK = 100

_ALLOWED_FILE_TYPES = {"video", "audio", "document", "image"}

# Watch filter values (W-D11). Definitions are in a removed doc:
#   watched     = the user's progress row is completed
#   in_progress = not completed and position > 0
#   unwatched   = no progress row, or position 0 and not completed
WATCH_PATTERN = "^(all|unwatched|in_progress|watched)$"


def _watch_clause(watch: str, user_id: int):
    """EXISTS / NOT EXISTS on the current user's WatchProgress row (one unique index: user_id, file_id)."""
    wp = WatchProgress
    mine = select(wp.id).where(wp.file_id == File.id, wp.user_id == user_id)
    if watch == "watched":
        return mine.where(wp.completed.is_(True)).exists()
    if watch == "in_progress":
        return mine.where(wp.completed.is_(False), wp.position > 0).exists()
    if watch == "unwatched":
        return ~mine.where(or_(wp.completed.is_(True), wp.position > 0)).exists()
    raise ValueError(f"unknown watch value: {watch}")


def _library_filters(file_type: Optional[str], search: Optional[str]) -> list:
    """Shared by the list and the counts so both always agree."""
    clauses = []
    if file_type:
        if file_type not in _ALLOWED_FILE_TYPES:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "file_type must be one of: video, audio, document, image",
            )
        clauses.append(File.file_type == file_type)
    if search:
        clauses.append(File.file_name.ilike(f"%{escape_like(search)}%", escape="\\"))
    return clauses


# Sort values (U2.4.1, O-44). `newest` is the historical default and is unchanged.
SORT_PATTERN = "^(newest|oldest|title|recent)$"
DEFAULT_SORT = "newest"
# Keyset (cursor) sorts. `recent` has no cursor: its key is the caller's watch time,
# which moves while the caller pages, so it pages by offset only (O-45).
_KEYSET_SORTS = ("newest", "oldest", "title")


def _sort_key(sort: str):
    """(sort expression, descending) for a keyset sort. Ties are broken by File.id in the same direction."""
    if sort == "newest":
        return File.created_at, True
    if sort == "oldest":
        return File.created_at, False
    if sort == "title":
        return func.lower(File.file_name), False
    raise ValueError(f"no keyset for sort: {sort}")


def _encode_cursor(sort: str, key_value, file_id: int) -> str:
    """Opaque, URL-safe cursor: the sort, the last row's key and its id."""
    if isinstance(key_value, datetime):
        key_value = key_value.isoformat()
    raw = json.dumps({"s": sort, "k": key_value, "i": file_id}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _decode_cursor(raw: str, sort: str):
    """Return (key_value, file_id). Any malformed or cross-sort cursor is a 422."""
    try:
        padded = raw + "=" * (-len(raw) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()).decode())
        if data["s"] != sort:
            raise ValueError("cursor was issued for another sort")
        key_value = data["k"]
        if sort == "title":
            if not isinstance(key_value, str):
                raise ValueError("title key must be a string")
        else:
            key_value = datetime.fromisoformat(key_value)
        return key_value, int(data["i"])
    except (ValueError, KeyError, TypeError):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "cursor is invalid for this sort")


def _keyset_clause(key_expr, descending: bool, key_value, file_id: int):
    """Rows strictly after the cursor in the sort order (ties resolved by id)."""
    if descending:
        return or_(key_expr < key_value, and_(key_expr == key_value, File.id < file_id))
    return or_(key_expr > key_value, and_(key_expr == key_value, File.id > file_id))


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _normalise_ids(payload: list[int] | BatchDeleteRequest) -> list[int]:
    """
    Accept both wire shapes the clients use:
      * a bare JSON array           [1, 2, 3]      (web api.ts)
      * a typed object              {"ids":[1,2]}  (BatchDeleteRequest)

    Returns a de-duplicated, order-preserving, bounded list of positive ids.
    """
    ids = payload.ids if isinstance(payload, BatchDeleteRequest) else list(payload)

    if not ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "ids must not be empty")
    if len(ids) > MAX_BATCH_DELETE:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"Cannot delete more than {MAX_BATCH_DELETE} files in one request",
        )
    if any(not isinstance(i, int) or i <= 0 for i in ids):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "ids must be positive integers")

    return list(dict.fromkeys(ids))


async def _confirm_telegram_delete_reason(message_ids: list[int]) -> str | None:
    """
    Delete storage-channel messages in Telegram-sized chunks.

    Returns None only if EVERY chunk was confirmed deleted. Otherwise returns the
    failure reason code of the first failed chunk, and the caller must preserve
    the database rows.
    """
    for i in range(0, len(message_ids), TELEGRAM_DELETE_CHUNK):
        chunk = message_ids[i : i + TELEGRAM_DELETE_CHUNK]
        ok, reason = await delete_from_storage_channel_with_reason(chunk)
        if not ok:
            logger.warning(
                "Telegram delete failed for %d message(s) (chunk starting at %d, reason %s); "
                "database rows preserved for retry",
                len(chunk),
                i,
                reason,
            )
            return reason or "NOT_CONFIRMED"
    return None


async def _confirm_telegram_delete(message_ids: list[int]) -> bool:
    """True only if every storage-channel message was confirmed deleted."""
    return await _confirm_telegram_delete_reason(message_ids) is None


async def _lock_file_and_late_subtitles(
    db: AsyncSession, file_id: int, known: list[int]
) -> tuple[File | None, list[int]]:
    """Lock the file row (an embedded subtitle insert waits on this lock) and return the subtitle messages
    that were not in `known`, the snapshot taken before the Telegram delete. Those are removed after commit."""
    row = (await db.execute(select(File).where(File.id == file_id).with_for_update())).scalar_one_or_none()
    if row is None:
        return None, []
    seen = set(known)
    current = (await _subtitle_message_ids(db, [file_id]))[file_id]
    return row, [mid for mid in current if mid not in seen]


async def _sweep_late_subtitles(file_id: int, message_ids: list[int]) -> None:
    """Best-effort delete of subtitle messages that appeared after the file row was removed."""
    if not message_ids:
        return
    reason = await _confirm_telegram_delete_reason(message_ids)
    if reason is not None:
        logger.warning("File %s deleted, but %d late subtitle message(s) stayed in the channel (reason %s)",
                       file_id, len(message_ids), reason)


async def _subtitle_message_ids(db: AsyncSession, file_ids: list[int]) -> dict[int, list[int]]:
    """Storage-channel message ids of each file's subtitle tracks (sidecar and embedded).

    Deleting a video must delete these too, or the subtitle messages stay in the channel with no row.
    """
    rows = (
        await db.execute(
            select(FileSubtitle.file_id, FileSubtitle.channel_message_id).where(
                FileSubtitle.file_id.in_(file_ids),
                FileSubtitle.channel_message_id.is_not(None),
            )
        )
    ).all()
    found: dict[int, list[int]] = {file_id: [] for file_id in file_ids}
    for file_id, message_id in rows:
        found[file_id].append(message_id)
    return found


def _file_payload(file: File, user_id: int) -> FileResponse:
    """Serialise a File with the caller's own watch progress attached."""
    return FileResponse(**add_urls_to_file(file, user_id))


# ─────────────────────────────────────────────────────────────────────────────
# Read endpoints (family + guest)
# ─────────────────────────────────────────────────────────────────────────────

@router.get("", response_model=FileListResponse)
async def list_files(
    folder_id: Optional[int] = Query(
        None,
        description="Legacy parameter — IGNORED. Hearth is a single flat library.",
    ),
    file_type: Optional[str] = Query(None, description="video | audio | document | image"),
    search: Optional[str] = Query(None, max_length=200, description="Filename contains"),
    watch: str = Query("all", pattern=WATCH_PATTERN, description="all | unwatched | in_progress | watched"),
    sort: str = Query(DEFAULT_SORT, pattern=SORT_PATTERN, description="newest | oldest | title | recent"),
    cursor: Optional[str] = Query(
        None,
        max_length=512,
        description="Keyset cursor from next_cursor (newest | oldest | title). When set, offset is ignored.",
    ),
    offset: int = Query(0, ge=0, description="Number of items to skip (ignored when cursor is set)"),
    limit: int = Query(24, ge=1, le=100, description="Max items per page"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FileListResponse:
    """
    The flat "All videos" list.

    `sort` (U2.4.1): newest (default, created_at DESC, id DESC), oldest, title
    (case-insensitive file name, then id), or recent (the caller's last watch time
    first, then newest). The applied sort is echoed back as `sort`.

    Paging (U2.4.2): for newest, oldest and title the response carries `next_cursor`
    and the next page is requested with `cursor`, so rows added or removed while
    paging neither repeat nor get skipped. `recent` pages by offset and returns no cursor.

    `folder_id` is intentionally ignored so older clients keep working while the
    product stays folder-free.
    """
    del folder_id  # explicitly unused: flat library
    uid = current_user.id

    clauses = _library_filters(file_type, search)
    if watch != "all":
        clauses.append(_watch_clause(watch, uid))

    def _filtered(q):
        return q.where(*clauses) if clauses else q

    total = (await db.execute(
        select(func.count()).select_from(_filtered(select(File.id)).subquery())
    )).scalar() or 0

    if sort == "recent":
        if cursor is not None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "cursor is not supported for sort=recent")
        key_expr, descending = None, True
        cols = [File]
    else:
        key_expr, descending = _sort_key(sort)
        cols = [File, key_expr.label("k")]

    query = _filtered(
        select(*cols).options(selectinload(File.watch_progress), selectinload(File.subtitles))
    )

    if sort == "recent":
        last = (
            select(WatchProgress.file_id.label("fid"), WatchProgress.updated_at.label("seen"))
            .where(WatchProgress.user_id == uid)
            .subquery()
        )
        query = query.outerjoin(last, last.c.fid == File.id)
        seen = last.c.seen
        order_by = [case((seen.is_(None), 1), else_=0), seen.desc(), File.created_at.desc(), File.id.desc()]
    else:
        if cursor is not None:
            key_value, last_id = _decode_cursor(cursor, sort)
            query = query.where(_keyset_clause(key_expr, descending, key_value, last_id))
        order_by = (
            [key_expr.desc(), File.id.desc()] if descending else [key_expr.asc(), File.id.asc()]
        )

    if cursor is None and offset:
        query = query.offset(offset)
    rows = (await db.execute(query.order_by(*order_by).limit(limit + 1))).unique().all()

    has_more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = None
    if has_more and key_expr is not None and rows:
        last_file, last_key = rows[-1][0], rows[-1][1]
        next_cursor = _encode_cursor(sort, last_key, last_file.id)

    return FileListResponse(
        files=[_file_payload(row[0], uid) for row in rows],
        total=int(total),
        page=(offset // limit) + 1,
        per_page=limit,
        sort=sort,
        next_cursor=next_cursor,
    )


@router.get("/continue-watching", response_model=FileListResponse)
async def get_continue_watching(
    limit: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FileListResponse:
    """In-progress, not-completed files for THIS user, most recently watched first."""
    files = await fetch_continue_watching_files(db, current_user.id, limit)
    return FileListResponse(
        files=[_file_payload(f, current_user.id) for f in files],
        total=len(files),
        page=1,
        per_page=limit,
    )


@router.get("/counts", response_model=FileCountsOut)
async def get_file_counts(
    file_type: Optional[str] = Query(None, description="video | audio | document | image"),
    search: Optional[str] = Query(None, max_length=200, description="Filename contains"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FileCountsOut:
    """Counts for the watch chips, in one aggregate query, honouring the same file_type and search as the list (W3.6.2)."""
    uid = current_user.id
    stmt = select(
        func.count(File.id),
        func.coalesce(func.sum(case((_watch_clause("unwatched", uid), 1), else_=0)), 0),
        func.coalesce(func.sum(case((_watch_clause("in_progress", uid), 1), else_=0)), 0),
        func.coalesce(func.sum(case((_watch_clause("watched", uid), 1), else_=0)), 0),
    ).select_from(File)
    clauses = _library_filters(file_type, search)
    if clauses:
        stmt = stmt.where(*clauses)
    all_n, unwatched, in_progress, watched = (await db.execute(stmt)).one()
    return FileCountsOut(
        all=int(all_n or 0),
        unwatched=int(unwatched or 0),
        in_progress=int(in_progress or 0),
        watched=int(watched or 0),
    )


@router.get("/{file_id}", response_model=FileResponse)
async def get_file(
    file_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FileResponse:
    """One file plus the caller's resume position (shared household library)."""
    result = await db.execute(
        select(File)
        .where(File.id == file_id)
        .options(selectinload(File.watch_progress), selectinload(File.subtitles))
    )
    file = result.scalar_one_or_none()
    if file is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return _file_payload(file, current_user.id)


@router.get("/{file_id}/subtitles/{sub_id}")
async def get_subtitle(
    file_id: int,
    sub_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    """
    One subtitle track as WebVTT (W3.3.5). SRT is converted here. Converted text is kept in memory
    (subtitle_cache) so a repeated open does not download from Telegram again; nothing is cached on disk.

    The track must belong to the file in the path, otherwise 404. The player
    fetches this with the bearer header and passes a blob URL to <track>.
    """
    del current_user  # shared library: any signed-in role may read a track of a file they can see
    row = (
        await db.execute(
            select(FileSubtitle).where(FileSubtitle.id == sub_id, FileSubtitle.file_id == file_id)
        )
    ).scalar_one_or_none()
    # Every stored subtitle row is served (owner rule, 27-12-2026); a row is only missing if it was never stored.
    if row is None or row.channel_message_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Subtitle not found")

    channel_message_id = row.channel_message_id
    sub_format = row.format
    # Release the pooled connection before the Telegram calls below.
    await db.close()
    cache_key = (sub_id, channel_message_id)
    cached_body = subtitle_text_cache.get(cache_key)
    if cached_body is not None:
        return _vtt_response(cached_body)
    message = await get_message_from_channel(channel_message_id)
    if message is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Subtitle not found")
    # Refuse oversized subtitles before downloading them; the byte check below stays as a backstop.
    declared_size = getattr(getattr(message, "document", None), "file_size", None)
    if isinstance(declared_size, int) and declared_size > MAX_SUBTITLE_BYTES:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Subtitle not available")
    try:
        buffer = await tg_client.download_media(message, in_memory=True)
    except Exception as e:  # noqa: BLE001
        logger.warning("subtitle download failed sub=%s: %s", sub_id, type(e).__name__)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "STREAM_UNAVAILABLE", "message": "Telegram client unavailable"},
        )
    if buffer is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Subtitle not found")

    raw = buffer.getvalue()
    if len(raw) > MAX_SUBTITLE_BYTES:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Subtitle not available")
    text = _decode_subtitle_text(raw)
    if sub_format == "srt":
        body = srt_to_webvtt(text)
    else:
        body = text if text.lstrip().startswith("WEBVTT") else "WEBVTT\n\n" + text
    subtitle_text_cache.put(cache_key, body)
    return _vtt_response(body)


def _vtt_response(body: str) -> Response:
    return Response(
        body,
        media_type="text/vtt; charset=utf-8",
        headers={
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        },
    )


# ─────────────────────────────────────────────────────────────────────────────
# Watch progress (family + guest, per-user, server-owned completion)
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/{file_id}/progress", response_model=WatchProgressOut)
@router.put("/{file_id}/progress", response_model=WatchProgressOut)
async def update_progress(
    file_id: int,
    progress: WatchProgressUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WatchProgressOut:
    """
    Save resume position. Accepts POST and PUT (web uses POST, older clients PUT).

    `completed` is NEVER taken from the client — it is derived from the 95 % rule
    so Continue Watching stays honest. Inputs are bounded by WatchProgressUpdate.

    Atomic upsert via ON CONFLICT (PostgreSQL) or ON CONFLICT DO UPDATE (SQLite)
    to eliminate the race where two concurrent requests both see no row and try to insert.
    """
    file = (await db.execute(select(File).where(File.id == file_id))).scalar_one_or_none()
    if file is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")

    position = int(progress.position)
    stored_duration = (
        await db.execute(
            select(WatchProgress.duration).where(
                WatchProgress.user_id == current_user.id, WatchProgress.file_id == file_id
            )
        )
    ).scalar_one_or_none()
    # A save without a duration (the player's first save, before metadata loads) keeps the stored duration.
    duration = int(progress.duration) if progress.duration else (stored_duration or None)

    known_duration = duration or 0
    completed = bool(known_duration and position >= known_duration * COMPLETE_RATIO)

    values = {
        "user_id": current_user.id,
        "file_id": file_id,
        "position": position,
        "duration": duration,
        "completed": completed,
        "updated_at": utcnow_naive(),
    }

    dialect_name = db.bind.dialect.name if db.bind else "postgresql"

    if dialect_name == "sqlite":
        stmt = (
            sqlite_insert(WatchProgress)
            .values(**values)
            .on_conflict_do_update(
                index_elements=["user_id", "file_id"],
                set_={
                    "position": position,
                    "duration": duration,
                    "completed": completed,
                    "updated_at": utcnow_naive(),
                },
            )
        )
    else:
        stmt = (
            pg_insert(WatchProgress)
            .values(**values)
            .on_conflict_do_update(
                index_elements=["user_id", "file_id"],
                set_={
                    "position": position,
                    "duration": duration,
                    "completed": completed,
                    "updated_at": utcnow_naive(),
                },
            )
        )

    await db.execute(stmt)
    await db.commit()

    return WatchProgressOut(
        position=position,
        duration=duration or 0,
        completed=completed,
    )


@router.get("/{file_id}/progress", response_model=WatchProgressOut)
async def get_progress(
    file_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WatchProgressOut:
    """This user's resume position for a file (zeros when never watched)."""
    wp = (
        await db.execute(
            select(WatchProgress).where(
                WatchProgress.file_id == file_id,
                WatchProgress.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()

    if wp is None:
        return WatchProgressOut(position=0, duration=0, completed=False)

    return WatchProgressOut(
        position=wp.position,
        duration=wp.duration or 0,
        completed=wp.completed,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Delete endpoints (FAMILY ONLY, Telegram-first)
# ─────────────────────────────────────────────────────────────────────────────

@router.delete("/{file_id}")
async def delete_file(
    file_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, str]:
    """
    Delete one file from Telegram AND the catalog. Family only.

    Order matters: Telegram first, result checked, then the database row.
    A Telegram failure preserves the row and returns 502 so it can be retried.
    """
    file = (await db.execute(select(File).where(File.id == file_id))).scalar_one_or_none()
    if file is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")

    message_id = file.channel_message_id
    file_name = file.file_name
    subtitle_ids = (await _subtitle_message_ids(db, [file_id]))[file_id]

    # Release the pooled connection before contacting Telegram; the row is re-read below.
    await db.close()
    # The video and its subtitle messages go in one confirmed Telegram delete. Absent messages count as deleted,
    # so a retry after a partial failure is safe.
    reason = await _confirm_telegram_delete_reason([message_id, *subtitle_ids])
    if reason is not None:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            detail={
                "code": "TELEGRAM_DELETE_FAILED",
                "message": "Could not delete the file from Telegram. Nothing was removed; please retry.",
                "reason": reason,
            },
        )

    late_subtitles: list[int] = []
    try:
        row, late_subtitles = await _lock_file_and_late_subtitles(db, file_id, subtitle_ids)
        if row is None:
            raise LookupError(f"file {file_id} vanished before its DB delete")
        await db.delete(row)
        await db.commit()
    except Exception:  # noqa: BLE001
        logger.exception(
            "DB delete failed AFTER Telegram delete (file=%s message=%s); "
            "row is now dead and will be reconciled by /sync",
            file_id,
            message_id,
        )
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "code": "DB_DELETE_FAILED",
                "message": "Removed from Telegram but the catalog update failed. Run /sync to clean up.",
            },
        ) from None

    invalidate_meta(file_id, message_id)
    await _sweep_late_subtitles(file_id, late_subtitles)
    logger.info("File deleted by admin %s: id=%s name=%r", admin.id, file_id, file_name)
    return {"message": "File deleted successfully"}


@router.post("/batch-delete")
async def batch_delete_files(
    payload: list[int] | BatchDeleteRequest = Body(
        ...,
        description="Bare array [1,2,3] or {\"ids\":[1,2,3]}",
    ),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(require_admin),
) -> JSONResponse:
    """
    Delete many files. Family only.

    Processes files one by one (not in chunks) for honest per-file error reporting.
    For each file:
      - Attempt Telegram delete first
      - If Telegram fails: retain DB row, add to failed_telegram list
      - If Telegram succeeds but DB fails: add to failed_db list, log the error
    Returns a structured response with 207 Multi-Status if any file failed.
    Never returns 200 if any file failed.
    """
    ids = _normalise_ids(payload)

    files = (
        await db.execute(select(File).where(File.id.in_(ids)))
    ).scalars().all()

    if not files:
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content=BatchDeleteResult(
                deleted=[],
                failed_telegram=[],
                failed_db=[],
                message="No files found to delete",
            ).model_dump(mode="json"),
        )

    # Snapshot the channel message ids now. A rollback (after a failed DB delete) expires every loaded
    # row, and reading an expired attribute in async code fails, so the loop must not read the ORM rows.
    message_by_id = {f.id: f.channel_message_id for f in files}
    subtitle_ids_by_file = await _subtitle_message_ids(db, list(message_by_id))

    # Release the pooled connection before the per-file Telegram calls. Each DB step
    # below re-reads its row, so the session reconnects as needed.
    await db.close()

    deleted: list[int] = []
    failed_telegram: list[int] = []
    failed_db: list[int] = []
    telegram_reasons: dict[int, str] = {}
    late_by_file: dict[int, list[int]] = {}

    for file_id in ids:
        if file_id not in message_by_id:
            # File not found in DB — treat as failed_db for reporting
            failed_db.append(file_id)
            continue

        message_id = message_by_id[file_id]

        # Step 1: Telegram delete
        reason = await _confirm_telegram_delete_reason([message_id, *subtitle_ids_by_file[file_id]])
        if reason is not None:
            failed_telegram.append(file_id)
            telegram_reasons[file_id] = reason
            logger.warning(
                "Batch delete: Telegram delete failed for file_id=%s; DB row preserved",
                file_id,
            )
            continue

        # Step 2: DB delete
        try:
            # Re-read the row: an earlier rollback in this loop expired the loaded one.
            row, late = await _lock_file_and_late_subtitles(db, file_id, subtitle_ids_by_file[file_id])
            if row is None:
                raise LookupError(f"file {file_id} vanished before its DB delete")
            await db.delete(row)
            await db.commit()
            late_by_file[file_id] = late
        except Exception:  # noqa: BLE001
            await db.rollback()
            failed_db.append(file_id)
            logger.exception(
                "Batch delete: DB delete failed AFTER Telegram delete (file=%s message=%s); "
                "row is now dead and will be reconciled by /sync",
                file_id,
                message_id,
            )
            continue

        # Step 3: Cache invalidation
        invalidate_meta(file_id, message_id)
        deleted.append(file_id)
        await _sweep_late_subtitles(file_id, late_by_file.pop(file_id, []))

    logger.info(
        "Batch delete by admin %s: deleted=%d failed_telegram=%d failed_db=%d",
        admin.id,
        len(deleted),
        len(failed_telegram),
        len(failed_db),
    )

    any_failed = bool(failed_telegram or failed_db)
    status_code = status.HTTP_207_MULTI_STATUS if any_failed else status.HTTP_200_OK

    return JSONResponse(
        status_code=status_code,
        content=BatchDeleteResult(
            deleted=deleted,
            failed_telegram=failed_telegram,
            failed_db=failed_db,
            telegram_reasons=telegram_reasons,
            message=(
                f"Deleted {len(deleted)} file(s)"
                + (f", {len(failed_telegram)} Telegram failure(s)" if failed_telegram else "")
                + (f", {len(failed_db)} DB failure(s)" if failed_db else "")
            ),
        ).model_dump(mode="json"),
    )


def _decode_subtitle_text(raw: bytes) -> str:
    """UTF-8 (with or without a BOM). A legacy single-byte file (Windows cp1252) is decoded as cp1252, not
    replaced with U+FFFD characters."""
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("cp1252", errors="replace")

"""
backend/app/routers/streaming.py — HTTP layer for media playback.

Security model (non-negotiable)
-------------------------------
1. AUTHENTICATE FIRST: every request (cache hit or miss) MUST pass through
   `_auth_stream()` which verifies the signed per-file/per-device token and
   registers/heartbeats the device session. NO BYTES are served before auth.

2. REVOCATION FLOOR: the media path calls `limiter.start(..., issued_at=iat,
   reactivate=False)`. If the device was kicked (admin revocation), any token
   issued before the kick is refused — even if it hasn't expired. A fresh
   authenticated `/playback/start` (reactivate=True) always works.

3. GUEST ENFORCEMENT: `ensure_stream_authorized()` checks the durable guest
   credential version against the token's `gv` claim. `/guest off` or PIN
   rotation kills the media path within one request.

4. FAMILY TOKEN VERSION + MEMBERSHIP: for family (admin) tokens, extract
   `ver` (auth_version) from the token claims, query the User row's current
   auth_version from DB. If token.ver < user.auth_version -> reject (401).
   Also query family_members to verify telegram_id is still active. If not in
   family_members or active=False -> reject (401). This closes the gap where
   removed family members could still use old stream URLs.

5. HEARTBEAT OWNERSHIP ENFORCEMENT: When heartbeat is called during streaming,
   pass the token's uid as owner_id to limiter.heartbeat(). If heartbeat returns
   False (owner mismatch, revoked, expired) -> reject the request. Do NOT
   silently ignore a failed heartbeat. This ensures session ownership is enforced
   on every chunk/range request.

6. PRIVATE MEDIA: all responses (cache hit or miss) use `Cache-Control: private,
   no-store` or `private, max-age=0`. Public caching of user media is forbidden.

7. NOSNIFF + CSP + SAFE DISPOSITION: add X-Content-Type-Options: nosniff and
   Content-Security-Policy headers. For non-video assets (audio, document,
   image, unknown), set Content-Disposition: attachment. Only video/* MIME types
   should be served inline. Never trust the stored mime_type to execute HTML/SVG/JS
   inline on the API origin.

8. CACHE INVALIDATION: `invalidate_meta()` clears metadata, thumbnail, and byte
   caches. Called on every delete/sync path.

Range and streaming
-------------------
- Suffix ranges (`bytes=-500`) and unsatisfiable ranges (416) are handled correctly.
- The 16 MiB window cap (`MAX_WINDOW`) prevents timeouts on large files and allows
  seeking without re-downloading the entire file. Browsers make multiple requests.
- The streaming engine (`app.streaming`) handles Telegram cross-DC access, retries,
  file-reference refresh, and bounded buffering.

Thumbnails
----------
- Fetched with `Authorization` header (no token in URL), cached in `_thumbs` dict.
- Header-auth means blob URLs in the browser are safe (no token leak).

Caching & Warmup
----------------
- _meta (metadata cache): LRU with max 1000 entries
- _thumb_miss (thumbnail miss cache): LRU with max 500 entries
- Head cache: the first HEAD_CACHE_SIZE bytes of a file are kept while the first
  playback read sends them (no separate download). Deleting a file clears it.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import OrderedDict
from dataclasses import dataclass
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import family_auth_cache, telegram
from ..auth import (
    ensure_stream_authorized,
    get_current_user,
    verify_stream_token,
)
from ..byte_cache import HEAD_CACHE_SIZE, cache_head, get_cached_head, invalidate_cache
from ..database import async_session, get_db
from ..models import File, User, FamilyMember
from ..playback import limiter
from ..config import get_settings
from ..remux import (
    MAX_AUDIO_TRACKS,
    PROBE_CACHE_TTL_S,
    RemuxLimiter,
    RemuxSession,
    RemuxUnavailable,
    SourceInfo,
    build_remux_argv,
    measure_start,
    mse_audio_codec,
    probe_source,
)
from ..streaming import (
    MessageGone,
    StreamUnavailable,
    forget_message,
    message_file_size,
    prepare_stream,
    stream_file as stream_file_generator,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/stream", tags=["Streaming"])

# Serve at most this many bytes per 206 response. A browser that asked "bytes=X-"
# accepts a shorter 206 and requests the next window itself (same trick nginx's
# slice module uses). A Telegram timeout then costs 16 MiB, not the whole file.
MAX_WINDOW = 16 * 1024 * 1024

# Cache bounds
META_MAX_ENTRIES = 1000
THUMB_MISS_MAX_ENTRIES = 500
META_TTL = 300
THUMB_CACHE_MAX = 64
THUMB_MISS_TTL = 60


# ───────────────────────── Range parsing ─────────────────────────────────────

_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


def parse_range_header(range_header: str | None, file_size: int) -> tuple[int, int, int]:
    """
    Returns (start, end, status).
    Supports open-ended (bytes=100-), exact (bytes=100-199), and suffix (bytes=-500).
    """
    if file_size <= 0:
        return 0, 0, 416
    if not range_header:
        return 0, file_size - 1, 200

    m = _RANGE_RE.match(range_header.strip())
    if not m or (m.group(1) == "" and m.group(2) == ""):
        return 0, file_size - 1, 200

    s, e = m.groups()
    if s == "":  # suffix: last N bytes
        n = int(e)
        if n == 0:
            return 0, 0, 416
        start, end = max(0, file_size - n), file_size - 1
    else:
        start = int(s)
        end = int(e) if e else file_size - 1

    if start >= file_size or start > end:
        return start, end, 416
    return start, min(end, file_size - 1), 206


# ───────────────────────── Metadata cache (LRU) ────────────────────────────────

@dataclass
class FileMeta:
    id: int
    size: int
    mime: str
    name: str
    message_id: int
    thumb_unique: str | None


_meta: OrderedDict[int, tuple[float, FileMeta]] = OrderedDict()
_thumbs: OrderedDict[int, bytes] = OrderedDict()
_thumb_miss: OrderedDict[int, float] = OrderedDict()
# A library page asks for every card's thumbnail at once. Each cache miss is one Telegram lookup
# plus one download on the same client that streams playback, so cap them: a page of cards
# queues here (no DB connection and no Telegram slot held while waiting) instead of starving video.
THUMB_FETCH_CONCURRENCY = 3
_thumb_fetch_sem = asyncio.Semaphore(THUMB_FETCH_CONCURRENCY)

# Open stream responses in this process. A paused player keeps its response, and its producer keeps
# up to one queue (8 MiB) of read-ahead, so the count is capped: a full gate answers 503 STREAM_BUSY
# instead of letting buffered bytes grow past the service memory budget.
_stream_responses = asyncio.Semaphore(get_settings().stream_responses_max)


class _ResponseSlot:
    """One open stream response. release() is idempotent: the body and the background task both call it."""

    def __init__(self, sem: asyncio.Semaphore):
        self._sem = sem
        self._held = True

    def release(self) -> None:
        if self._held:
            self._held = False
            self._sem.release()


def infer_stream_mime(stored_mime: str | None, file_name: str) -> str:
    """Infer a browser-safe media MIME from the extension for legacy/generic rows."""
    mime = (stored_mime or "").strip().lower()
    if mime and mime not in {"application/octet-stream", "binary/octet-stream"}:
        return mime

    name = (file_name or "").lower()
    if name.endswith(".mkv"):
        return "video/x-matroska"
    if name.endswith(".avi"):
        return "video/x-msvideo"
    if name.endswith(".mp4"):
        return "video/mp4"
    if name.endswith(".webm"):
        return "video/webm"
    if name.endswith(".m4v"):
        return "video/x-m4v"
    if name.endswith(".mov"):
        return "video/quicktime"
    if name.endswith(".mp3"):
        return "audio/mpeg"
    if name.endswith(".m4a"):
        return "audio/mp4"
    if name.endswith(".flac"):
        return "audio/flac"
    return mime or "application/octet-stream"


async def get_meta(file_id: int) -> FileMeta | None:
    """Fetch file metadata, cached for META_TTL seconds with LRU eviction."""
    hit = _meta.get(file_id)
    if hit and time.monotonic() - hit[0] < META_TTL:
        _meta.move_to_end(file_id)
        return hit[1]

    async with async_session() as db:
        f = (await db.execute(select(File).where(File.id == file_id))).scalar_one_or_none()
    if not f:
        return None

    m = FileMeta(
        f.id,
        int(f.file_size or 0),
        infer_stream_mime(f.mime_type, f.file_name),
        f.file_name,
        f.channel_message_id,
        f.thumbnail_file_id,
    )
    _meta[file_id] = (time.monotonic(), m)
    if len(_meta) > META_MAX_ENTRIES:
        _meta.popitem(last=False)
    return m


def _heal_size(file_id: int, meta: FileMeta, real_size: int) -> FileMeta:
    """Telegram is the source of truth for size; fix rows imported without one."""
    if real_size > 0 and meta.size != real_size:
        meta = FileMeta(meta.id, real_size, meta.mime, meta.name, meta.message_id, meta.thumb_unique)
        _meta[file_id] = (time.monotonic(), meta)
    return meta


def invalidate_meta(file_id: int, message_id: int | None = None) -> None:
    """Clear all caches for a file (metadata, thumbnail, byte cache, engine cache)."""
    _meta.pop(file_id, None)
    _thumbs.pop(file_id, None)
    _thumb_miss.pop(file_id, None)
    invalidate_cache(file_id)
    if message_id is not None:
        forget_message(message_id)


# ───────────────────────── Auth + device session ─────────────────────────────

# A family token's database check is remembered for a short time (see app/family_auth_cache.py).
# Each stream request used to pay about 2 s for those queries, and ffprobe and ffmpeg make many requests per seek.


async def _check_family_db(uid: int, ver: int) -> None:
    """The database checks for a family token. Raises 401 when the token no longer matches the account."""
    async with async_session() as db:
        user = (await db.execute(
            select(User).where(User.id == uid)
        )).scalar_one_or_none()

        if user is None:
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "User not found",
            )

        # Check auth_version
        if ver < int(user.auth_version or 0):
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "Session has been invalidated",
            )

        # Check family membership
        member = (await db.execute(
            select(FamilyMember).where(FamilyMember.telegram_id == user.telegram_id)
        )).scalar_one_or_none()

        if member is None or not member.active:
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "Family membership revoked",
            )


async def _auth_stream(file_id: int, t: str | None) -> dict:
    """
    SECURITY GATE — must run before ANY cache lookup or byte is served.

    Verifies the signed per-file/per-device token and enforces the device
    session policy (register or heartbeat). Returns the token claims.

    For family tokens: verify auth_version against DB and family membership.
    """
    if not t:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            "Missing stream token. Start playback via /api/playback/start.",
        )

    claims = verify_stream_token(t, file_id)
    device_id = claims["did"]
    role = claims["role"]
    token_uid = claims.get("uid")
    token_ver = claims.get("ver")

    # Family tokens must be versioned and bound to the database user ID.
    if role == "admin":
        if token_ver is None or token_uid is None:
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "Invalid token claims",
            )
        try:
            token_ver_int = int(token_ver)
            token_uid_int = int(token_uid)
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "Invalid token claims",
            )

        while not family_auth_cache.is_fresh(token_uid_int, token_ver_int):
            generation = family_auth_cache.generation()
            await _check_family_db(token_uid_int, token_ver_int)
            if generation != family_auth_cache.generation():
                # An overlapping revocation may have made this result stale.
                continue
            family_auth_cache.remember(token_uid_int, token_ver_int)

    # Server restarted, or the slot expired during a long pause: re-register silently.
    # But if the device was KICKED (revocation floor set), the old token is refused.
    if not limiter.is_active(device_id):
        ok, _active = limiter.start(
            device_id=device_id,
            label=claims.get("lbl", "Device"),
            role=role,
            file_id=file_id,
            owner_id=token_uid,
            issued_at=claims.get("iat"),
            reactivate=False,
        )
        if not ok:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                detail={"code": "DEVICE_LIMIT", "message": "Playback session revoked or device limit reached"},
            )
    else:
        # Enforce heartbeat ownership: pass uid from token claims
        if not limiter.heartbeat(device_id, file_id, owner_id=token_uid):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                detail={"code": "SESSION_INVALID", "message": "Playback session revoked or ownership mismatch"},
            )

    return claims


# ───────────────────────── Media resolution ──────────────────────────────────

async def _resolve_media(request: Request, file_id: int, download: int):
    """
    Resolve metadata, Telegram context, and the byte range.

    The caller MUST have already passed _auth_stream() for this request.
    """
    meta = await get_meta(file_id)
    if not meta:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")

    try:
        ctx = await prepare_stream(meta.message_id)
    except StreamUnavailable as e:
        logger.warning("stream unavailable file=%s: %s", file_id, e)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            # The exception text can carry operator runbook text and class names: the client gets a fixed line,
            # the log keeps the detail (logged above).
            detail={"code": "STREAM_UNAVAILABLE", "message": "Telegram is busy right now. Try again shortly."},
        )

    if not ctx:
        try:
            confirmation = await telegram.tg_client.get_messages(
                telegram.settings.telegram_storage_channel_id,
                meta.message_id,
            )
        except Exception as e:
            logger.warning(
                "authoritative stream lookup failed file=%s message=%s: %s",
                file_id,
                meta.message_id,
                e,
            )
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "code": "STREAM_UNAVAILABLE",
                    "message": "Telegram client unavailable",
                },
            )

        if confirmation and not getattr(confirmation, "empty", False):
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={
                    "code": "STREAM_UNAVAILABLE",
                    "message": "Telegram message exists but no streaming client is available",
                },
            )

        async with async_session() as db:
            f = (await db.execute(select(File).where(File.id == file_id))).scalar_one_or_none()
            if f:
                await db.delete(f)
                await db.commit()
        invalidate_meta(file_id, meta.message_id)
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail={"code": "FILE_GONE", "message": "File no longer exists in Telegram"},
        )

    meta = _heal_size(file_id, meta, message_file_size(ctx[0][2]))
    if meta.size <= 0:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "SIZE_UNKNOWN", "message": "Telegram reported no file size."},
        )

    start, end, stat = parse_range_header(request.headers.get("range"), meta.size)

    # Only a ranged request is windowed (a 206 must answer a Range header). A plain GET gets the whole file.
    if download == 0 and request.headers.get("range") and stat != 416 and (end - start + 1) > MAX_WINDOW:
        end = start + MAX_WINDOW - 1
        stat = 206
        logger.debug("stream window capped file=%s %s-%s/%s", file_id, start, end, meta.size)

    return meta, ctx, start, end, stat


def _headers(meta: FileMeta, start: int, end: int, stat: int, download: int) -> dict:
    """Build response headers. Cache-Control is always private for user media."""
    # Security headers: nosniff + CSP
    headers = {
        "Content-Type": meta.mime,
        "Content-Length": str(end - start + 1),
        "Accept-Ranges": "bytes",
        "X-Accel-Buffering": "no",
        "Cache-Control": "private, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    }

    # Safe disposition: only video/* inline, everything else attachment
    is_video = meta.mime.startswith("video/")
    if download or not is_video:
        disposition = "attachment"
    else:
        disposition = "inline"

    safe_name = quote(meta.name)
    headers["Content-Disposition"] = f"{disposition}; filename*=utf-8''{safe_name}"

    if stat == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{meta.size}"
    return headers


# ───────────────────────── P2: Byte cache helpers ─────────────────────────────

def _try_cache_hit(file_id: int, range_header: str | None, meta: FileMeta, download: int = 0) -> Response | None:
    """
    Check if this is a head request we can serve from cache.
    Returns Response or None.

    IMPORTANT: This is only called AFTER auth has succeeded (in stream_file).
    """
    if not range_header or download:
        # Downloads (download=1) need the bytes they asked for; a cached head would end them early.
        return None

    # One single range only, matched as a whole: anything else (multi-range, junk) takes the normal path.
    if "," in range_header:
        return None
    match = re.fullmatch(r"\s*bytes=(\d+)-(\d*)\s*", range_header)
    if not match:
        return None

    start_byte = int(match.group(1))
    end_byte_str = match.group(2) or None

    # Only serve from cache if requesting from byte 0 (the head)
    if start_byte != 0:
        return None

    cached = get_cached_head(file_id)
    if cached is None:
        return None

    if end_byte_str:
        end_byte = min(int(end_byte_str), len(cached) - 1)
    else:
        end_byte = len(cached) - 1

    if end_byte < start_byte:
        return None

    data = cached[start_byte : end_byte + 1]

    logger.info(
        "⚡ P2: Cache HIT for file_id=%d bytes=%d-%d (%d bytes)",
        file_id,
        start_byte,
        end_byte,
        len(data),
    )

    # Safe disposition: only video/* inline, everything else attachment
    is_video = meta.mime.startswith("video/")
    if download or not is_video:
        disposition = "attachment"
    else:
        disposition = "inline"

    safe_name = quote(meta.name)

    return Response(
        content=data,
        status_code=206,
        headers={
            "Content-Type": meta.mime,
            "Content-Range": f"bytes {start_byte}-{end_byte}/{meta.size}",
            "Content-Length": str(len(data)),
            "Content-Disposition": f"{disposition}; filename*=utf-8''{safe_name}",
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, no-store",
            "X-Accel-Buffering": "no",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        },
    )


# ───────────────────────── Stream endpoint ───────────────────────────────────

@router.get("/{file_id}")
async def stream_file(
    file_id: int,
    request: Request,
    t: str | None = Query(None, description="Signed per-file, per-device stream token"),
    download: int = Query(0),
):
    """
    Stream a file with Range support.

    Security flow:
    1. _auth_stream() verifies the token and registers/heartbeats the device.
       If the device was kicked, the old token is refused (revocation floor).
       Family tokens are checked for auth_version and membership.
    2. ensure_stream_authorized() checks guest credential version (durable).
    3. Cache lookup (only reached for authenticated requests).
    4. Resolve Telegram context and byte range.
    5. Stream the file (or serve from cache). The first HEAD_CACHE_SIZE bytes
       of a file's first read are kept for the next start (no second download).
    """
    t0 = time.perf_counter()

    # 1) SECURITY: authenticate + enforce device policy BEFORE any cache lookup.
    claims = await _auth_stream(file_id, t)

    # 2) Durable guest enforcement: check credential version against DB.
    #    No-op for family (admin) tokens.
    await ensure_stream_authorized(claims)
    auth_ms = (time.perf_counter() - t0) * 1000

    # 3) P2 cache: only reachable for an already-authorized request.
    meta = await get_meta(file_id)
    if meta:
        cache_response = _try_cache_hit(file_id, request.headers.get("range"), meta, download)
        if cache_response is not None:
            cache_response.headers["Server-Timing"] = _server_timing(auth_ms, None, cached=True)
            # Cache hits are the owner's fastest starts; they get the same timing line as Telegram-served ones.
            logger.info(
                "stream start file=%s range=%s cache=hit auth=%.0fms first_byte=%.0fms",
                file_id, request.headers.get("range") or "-", auth_ms, (time.perf_counter() - t0) * 1000,
            )
            return cache_response

    # 4) Cache miss (or not a head request) — resolve Telegram context + range.
    t1 = time.perf_counter()
    # Admission for a cache miss, before any Telegram work. The check and the acquire have no await
    # between them, so no other request can take the last slot in between. Cache hits (above) need no
    # Telegram work and no slot.
    if _stream_responses.locked():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "STREAM_BUSY", "message": "Too many streams are open. Try again shortly."},
            headers={"Retry-After": "3"},
        )
    await _stream_responses.acquire()
    slot = _ResponseSlot(_stream_responses)
    try:
        meta, ctx, start, end, stat = await _resolve_media(request, file_id, download)
    except BaseException:
        slot.release()
        raise
    resolve_ms = (time.perf_counter() - t1) * 1000

    if stat == 416:
        slot.release()  # no body follows, so the stream slot is free at once
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{meta.size}"},
        )

    # 5) Stream the file. Bytes of the head are kept while they are sent to the
    #    client, so the next start is served from memory. Only complete heads
    #    are kept: a cut-off read never reaches the cache.
    head_buf: bytearray | None = bytearray() if start == 0 else None

    # Read the first chunk before the response starts. Headers (206/200) are sent before the first
    # body byte, so a Telegram failure here must become a 503 now, not an aborted body later.
    gen = stream_file_generator(ctx, start, end)
    try:
        first_chunk = await gen.__anext__()
    except StopAsyncIteration:
        first_chunk = None
    except MessageGone:
        slot.release()
        invalidate_meta(file_id, meta.message_id)
        logger.warning("stream file=%s has no storage message", file_id)
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File is no longer available")
    except Exception as e:  # noqa: BLE001 - every pre-first-byte failure is a retryable 503
        slot.release()
        logger.warning("stream start failed file=%s: %s", file_id, type(e).__name__)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "STREAM_UNAVAILABLE", "message": "Telegram is not responding. Try again."},
            headers={"Retry-After": "2"},
        )
    except asyncio.CancelledError:
        slot.release()
        raise

    async def _all_chunks():
        if first_chunk is not None:
            yield first_chunk
        async for chunk in gen:
            yield chunk

    async def body():
        first_byte_ms: float | None = None
        try:
            async for chunk in _all_chunks():
                if first_byte_ms is None:
                    # Every request, not only byte 0: a resume or seek starts mid-file and is what the owner measures.
                    first_byte_ms = (time.perf_counter() - t0) * 1000
                    logger.info(
                        "stream start file=%s from=%s auth=%.0fms resolve=%.0fms first_byte=%.0fms",
                        file_id, start, auth_ms, resolve_ms, first_byte_ms,
                    )
                if head_buf is not None and len(head_buf) < HEAD_CACHE_SIZE:
                    head_buf.extend(chunk[: HEAD_CACHE_SIZE - len(head_buf)])
                    if len(head_buf) >= HEAD_CACHE_SIZE:
                        cache_head(file_id, bytes(head_buf))
                yield chunk
            if head_buf is not None and len(head_buf) < HEAD_CACHE_SIZE and len(head_buf) == meta.size:
                cache_head(file_id, bytes(head_buf))  # small file: the whole file is the head
        except asyncio.CancelledError:
            raise
        except MessageGone:
            invalidate_meta(file_id, meta.message_id)
            logger.warning("stream file=%s vanished mid-play", file_id)
            raise
        except Exception:  # noqa: BLE001
            logger.exception("stream failed file=%s range=%s-%s", file_id, start, end)
            raise
        finally:
            slot.release()

    async def _close_response():
        # Runs after the body finishes or the client disconnects: frees the producer and the slot now.
        try:
            await gen.aclose()
        finally:
            slot.release()

    headers = _headers(meta, start, end, stat, download)
    headers["Server-Timing"] = _server_timing(auth_ms, resolve_ms, cached=False)
    # The background task closes the generator after a client disconnect, so the producer task,
    # its queue and any slot are released now rather than when the garbage collector runs.
    return StreamingResponse(body(), status_code=stat, headers=headers, background=BackgroundTask(_close_response))


def _server_timing(auth_ms: float, resolve_ms: float | None, cached: bool) -> str:
    """Server-Timing header: durations only, no ids or tokens."""
    if cached:
        return f"auth;dur={auth_ms:.1f}, cache;desc=\"hit\""
    return f"auth;dur={auth_ms:.1f}, resolve;dur={resolve_ms:.1f}"


@router.head("/{file_id}")
async def stream_file_head(
    file_id: int,
    request: Request,
    t: str | None = Query(None),
    download: int = Query(0),
):
    """Some TV browsers probe with HEAD before playing. Same auth as GET."""
    claims = await _auth_stream(file_id, t)
    await ensure_stream_authorized(claims)
    meta, _ctx, start, end, stat = await _resolve_media(request, file_id, download)
    if stat == 416:
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{meta.size}"},
        )
    return Response(status_code=stat, headers=_headers(meta, start, end, stat, download))


# ───────────────────────── Thumbnails (header-auth) ─────────────────────────

@router.get("/{file_id}/thumbnail")
async def get_thumbnail(
    file_id: int,
    current_user: User = Depends(get_current_user),  # noqa: B008
    db: AsyncSession = Depends(get_db),  # noqa: B008
):
    """
    Serve a thumbnail with Authorization header (no token in URL).

    Cached in _thumbs dict (LRU, max 64 entries). Blob URLs in the browser are
    safe because the token never appears in the <img src> attribute.
    """
    cached = _thumbs.get(file_id)
    if cached is not None:
        _thumbs.move_to_end(file_id)
        return Response(
            cached,
            media_type="image/jpeg",
            headers={
                "Cache-Control": "private, max-age=604800",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
            },
        )

    miss = _thumb_miss.get(file_id)
    if miss and time.monotonic() - miss < THUMB_MISS_TTL:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not found")

    meta = await get_meta(file_id)
    if not meta or not meta.thumb_unique:
        _thumb_miss[file_id] = time.monotonic()
        if len(_thumb_miss) > THUMB_MISS_MAX_ENTRIES:
            _thumb_miss.popitem(last=False)
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not found")

    async with _thumb_fetch_sem:
        # Release the pooled connection before contacting Telegram (a slow call must not hold it).
        await db.close()
        try:
            message = await telegram.tg_client.get_messages(
                telegram.settings.telegram_storage_channel_id,
                meta.message_id,
            )
        except Exception as e:  # noqa: BLE001
            logger.warning("thumbnail lookup failed file=%s: %s", file_id, e)
            telegram.record_auth_key_failure(telegram.tg_client, e)
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "STREAM_UNAVAILABLE", "message": "Telegram client unavailable"},
            )

        if not message or getattr(message, "empty", False):
            _thumb_miss[file_id] = time.monotonic()
            if len(_thumb_miss) > THUMB_MISS_MAX_ENTRIES:
                _thumb_miss.popitem(last=False)
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")

        media = message.video or message.document or message.audio
        thumbs = getattr(media, "thumbs", None) or []
        if not thumbs:
            _thumb_miss[file_id] = time.monotonic()
            if len(_thumb_miss) > THUMB_MISS_MAX_ENTRIES:
                _thumb_miss.popitem(last=False)
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not found in message")

        try:
            buf = await telegram.tg_client.download_media(thumbs[-1].file_id, in_memory=True)
        except Exception as e:  # noqa: BLE001
            logger.warning("thumbnail download failed file=%s: %s", file_id, e)
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "STREAM_UNAVAILABLE", "message": "Thumbnail download failed"},
            )

        if buf is None:
            _thumb_miss[file_id] = time.monotonic()
            if len(_thumb_miss) > THUMB_MISS_MAX_ENTRIES:
                _thumb_miss.popitem(last=False)
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail not available")

    data = buf.getvalue()
    if not data:
        _thumb_miss[file_id] = time.monotonic()
        if len(_thumb_miss) > THUMB_MISS_MAX_ENTRIES:
            _thumb_miss.popitem(last=False)
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Thumbnail empty")

    while len(_thumbs) >= THUMB_CACHE_MAX:
        _thumbs.popitem(last=False)
    _thumbs[file_id] = data
    _thumb_miss.pop(file_id, None)

    return Response(
        data,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, max-age=604800",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        },
    )


# ───────────────────────── Audio-track remux (U3.2.1) ─────────────────────────────

_remux_settings = get_settings()
remux_limiter = RemuxLimiter(_remux_settings.remux_max_concurrent)
# The ffmpeg session that each device+file is currently playing through. A device's next switch replaces it,
# so one player's own earlier switch can never hold the only slot and cause "audio busy" (V2.4).
_viewer_sessions: dict[tuple[str, int], RemuxSession] = {}


def _viewer_key(claims: dict, file_id: int, token: str) -> tuple[str, int]:
    return (str(claims.get("did") or token), file_id)


async def _take_viewer_slot(key: tuple[str, int]) -> bool:
    """Free the device's own earlier session (if any), then take a slot for this one. False when all slots are used."""
    previous = _viewer_sessions.pop(key, None)
    if previous is not None:
        await previous.close()  # returns only after its ffmpeg is reaped and its slot is released
    return await remux_limiter.acquire_viewer()


async def _close_viewer_session(key: tuple[str, int], session: "RemuxSession") -> None:
    try:
        await session.close()
    finally:
        if _viewer_sessions.get(key) is session:
            _viewer_sessions.pop(key, None)
_source_cache: OrderedDict[int, tuple[float, SourceInfo]] = OrderedDict()
_SOURCE_CACHE_MAX = 64


def _ffmpeg_exe() -> str | None:
    import shutil

    return shutil.which("ffmpeg")


def _remux_source_url(file_id: int, t: str) -> str:
    """
    The loopback URL ffmpeg reads from. It goes through this same route, with the same token.
    download=1 lifts the 16 MiB window cap, and the head cache does not answer downloads, so ffmpeg
    reads the whole source (a capped or cached range ends the output early, and ffmpeg still exits 0).
    """
    base = _remux_settings.remux_source_base or f"http://127.0.0.1:{_remux_settings.server_port}"
    return f"{base}/api/stream/{file_id}?t={quote(t, safe='')}&download=1"


async def _file_source_info(file_id: int, source_url: str) -> SourceInfo:
    """Video and audio layout from the upload probe (U3.3.2): no ffprobe run in the playback path.

    A file whose probe never stored the video string (NULL) is probed live, as before; that is the only
    probe left on this path, and it is for rows probed before U3.3.2 or whose probe failed.
    """
    try:
        async with async_session() as db:
            row = (await db.execute(select(File.audio_tracks, File.video_string).where(File.id == file_id))).first()
    except Exception as exc:  # noqa: BLE001 — metadata unavailable is not media unavailable: probe live instead
        logger.warning("Stored media info unavailable for file %s (%s); probing live", file_id, type(exc).__name__)
        row = None
    if row is not None and row[0] is not None and row[1] is not None:
        audio = tuple(sorted(
            (int(t["index"]), str(t.get("codec") or ""))
            for t in row[0]
            if isinstance(t, dict) and isinstance(t.get("index"), int)
        ))
        return SourceInfo(video_string=row[1] or None, audio=audio)
    return await _source_info(file_id, source_url)


async def _source_info(file_id: int, source_url: str) -> SourceInfo:
    """Probe result, cached for PROBE_CACHE_TTL_S. Only called after the auth gate."""
    now = time.monotonic()
    hit = _source_cache.get(file_id)
    if hit is not None and now - hit[0] < PROBE_CACHE_TTL_S:
        return hit[1]
    info = await probe_source(source_url)
    _source_cache[file_id] = (now, info)
    _source_cache.move_to_end(file_id)
    while len(_source_cache) > _SOURCE_CACHE_MAX:
        _source_cache.popitem(last=False)
    return info


@router.get("/{file_id}/remux")
async def remux_file(
    file_id: int,
    t: str | None = Query(None, description="Signed per-file, per-device stream token"),
    track: int = Query(..., ge=0, le=MAX_AUDIO_TRACKS - 1, description="Audio track ordinal (0 = first audio stream)"),
    start: float = Query(0.0, ge=0, le=86400, description="Start time in seconds"),
):
    """
    Video copied, one audio track copied or re-encoded to AAC stereo, fragmented MP4 out (U3.2.1).

    The security gate is the same as the direct stream. Admission comes first: probing and measuring
    start ffmpeg too, so every ffmpeg run, including the preparation ones, holds a slot. A full limiter
    returns 503 REMUX_BUSY with Retry-After before any process starts.
    """
    claims = await _auth_stream(file_id, t)
    await ensure_stream_authorized(claims)

    exe = _ffmpeg_exe()
    if exe is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "REMUX_UNAVAILABLE", "message": "Audio switching is not available on this server"},
        )
    key = _viewer_key(claims, file_id, t or "")
    if not await _take_viewer_slot(key):
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "REMUX_BUSY", "message": "Too many audio switches are running. Try again in a moment."},
            headers={"Retry-After": "5"},
        )
    remux_t0 = time.perf_counter()  # time from admission to ffmpeg running (owner measures switch speed)
    # The slot is ours until the session takes it over; any earlier exit gives it back.
    handed_off = False
    try:
        source_url = _remux_source_url(file_id, t or "")
        try:
            info = await _file_source_info(file_id, source_url)
        except RemuxUnavailable:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "REMUX_UNAVAILABLE", "message": "Could not read this file's tracks"},
            )
        if info.video_string is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": "REMUX_UNSUPPORTED", "message": "This file's video cannot be switched in this browser"},
            )
        codec = dict(info.audio).get(track)
        if codec is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Audio track not found")

        # The output starts at the first sample of the real seek, which is measured with the same arguments.
        try:
            abs_start = await measure_start(exe, source_url, track, start, codec)
        except RemuxUnavailable:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "REMUX_UNAVAILABLE", "message": "Could not find a seek point in this file"},
            )
        if abs_start is None:
            raise HTTPException(status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE, "Start is past the end of the file")

        argv, mode = build_remux_argv(exe, source_url, track, start, codec)
        session = RemuxSession(argv, remux_limiter, log_label=f"file={file_id} track={track} from={start:.1f}")
        try:
            await session.start()
        except RemuxUnavailable:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                detail={"code": "REMUX_UNAVAILABLE", "message": "Audio switching could not start"},
            )
        handed_off = True  # the session now releases the slot when its ffmpeg is reaped
        _viewer_sessions[key] = session
        logger.info(
            "remux spawned file=%s track=%s from=%.1f spawn=%.0fms",
            file_id, track, start, (time.perf_counter() - remux_t0) * 1000,
        )
    finally:
        if not handed_off:
            remux_limiter.release()

    headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Remux-Codecs": f"{info.video_string},{mse_audio_codec(codec, mode)}",
        "X-Remux-Start": f"{abs_start:.3f}",
    }
    return StreamingResponse(
        session.chunks(), media_type="video/mp4", headers=headers,
        background=BackgroundTask(_close_viewer_session, key, session),
    )

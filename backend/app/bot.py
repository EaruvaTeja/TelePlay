"""
Telegram Bot handlers using PyroTGFork MTProto.
Handles commands, file uploads, and inline callbacks.

Production features:
- Telegram-first delete order with result checking
- Upload compensation (delete Telegram message if DB insert fails)
- Callback auth gate (P1-03): every callback requires an active family
  membership; destructive actions require the owner (admin_telegram_id).
  Revoked/removed users never execute a callback.
- Family membership management (owner-only): /users, /user_add, /user_remove.
- Playback management (owner-only): /sessions, /kick.
- Guest management: /guest, /guest status, /guest off.
- Help, paginated /myfiles, full /file <id> metadata.
"""

import asyncio
from types import SimpleNamespace
import os
import secrets
import socket
import time
import logging
from datetime import datetime, timedelta

from pyrogram import filters
from pyrogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    Message,
    WebAppInfo,
)
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError, IntegrityError, InterfaceError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from . import family_auth_cache
from .auth import hash_pin, revoke_guest_tokens
from .config import get_settings
from .database import async_session
from .models import FamilyMember, File, FileSubtitle, GuestCredential, LoginCode, User, utcnow_naive
from .filenames import sanitize_upload_name
from .media_probe import PROBED_TYPES, schedule_audio_probe
from .subtitles import (
    MAX_SUBTITLE_BYTES,
    SidecarLinkError,
    insert_sidecar_row,
    resolve_sidecar_video,
    subtitle_format,
)
from .playback import limiter
from .upload_queue import UploadQueue
from .telegram import (
    delete_from_storage_channel,
    delete_from_storage_channel_with_reason,
    forward_to_storage_channel,
    tg_client,
)

settings = get_settings()
logger = logging.getLogger(__name__)
_PROCESS_STARTED_AT = time.monotonic()

# Video extensions for file type detection
VIDEO_EXTS = {
    ".mp4",
    ".mkv",
    ".webm",
    ".mov",
    ".avi",
    ".m4v",
    ".ts",
    ".wmv",
    ".flv",
    ".3gp",
}

MYFILES_PAGE_SIZE = 10

# Callback actions that mutate state and require the owner (admin_telegram_id).
DESTRUCTIVE_CALLBACKS = {"confirmdelfile", "logout_all_confirm", "kick", "user_remove"}
_DB_CONNECTIVITY_ERRORS = (
    OperationalError,
    DBAPIError,
    InterfaceError,
    TimeoutError,
    socket.gaierror,
    ConnectionError,
    OSError,
)
_DB_WAKING_MESSAGE = (
    "⚠️ **Couldn't save your file**\n\n"
    "The database may be waking up or temporarily down "
    "(it sleeps after a few minutes of inactivity).\n\n"
    "Please wait ~30 seconds, send /start, then forward the file again."
)


class TelegramSyncLookupError(RuntimeError):
    """A Telegram-side sync lookup failed, rather than a database operation."""


class SyncSafetyAbort(RuntimeError):
    """The reconciliation safety guard prevented all database deletions."""


async def _reply_db_waking(
    target: Message,
    *,
    edit: bool = False,
    message: str = _DB_WAKING_MESSAGE,
) -> None:
    markup = InlineKeyboardMarkup(
        [[InlineKeyboardButton("🩺 Check Server Status", callback_data="server_status")]]
    )
    send = target.edit if edit else target.reply
    await send(message, reply_markup=markup)


def _process_uptime() -> str:
    elapsed = max(0, int(time.monotonic() - _PROCESS_STARTED_AT))
    days, remainder = divmod(elapsed, 86_400)
    hours, remainder = divmod(remainder, 3_600)
    minutes, seconds = divmod(remainder, 60)
    if days:
        return f"{days}d {hours}h"
    if hours:
        return f"{hours}h {minutes}m"
    if minutes:
        return f"{minutes}m {seconds}s"
    return f"{seconds}s"


def format_size(size_bytes: int) -> str:
    """Format bytes into human-readable size (KB/MB/GB/TB)."""
    for unit in ["B", "KB", "MB", "GB"]:
        if size_bytes < 1024:
            return f"{size_bytes:.1f} {unit}"
        size_bytes /= 1024
    return f"{size_bytes:.1f} TB"


def format_duration(seconds: int) -> str:
    """Format seconds into human-readable duration (Xh Ym or Xm Ys)."""
    if not seconds:
        return ""
    hours, remainder = divmod(seconds, 3600)
    minutes, secs = divmod(remainder, 60)
    if hours:
        return f"{hours}h {minutes}m"
    return f"{minutes}m {secs}s"


sanitize_filename = sanitize_upload_name  # same rules as stored names (app/filenames.py)


def detect_file_type(message, media) -> str:
    """
    Detect if a document is actually a video based on extension or MIME.

    Telegram sends many video files (especially MKV/AVI) as "document" rather than "video".
    This helper checks MIME type and file extension to correctly identify them as video.
    """
    if message.video:
        return "video"
    if message.audio:
        return "audio"
    mime = (getattr(media, "mime_type", None) or "").lower()
    ext = os.path.splitext((getattr(media, "file_name", None) or "").lower())[1]
    if mime.startswith("video/") or ext in VIDEO_EXTS:
        return "video"
    if mime.startswith("audio/"):
        return "audio"
    return "document"


async def _get_family_member(db: AsyncSession, telegram_id: int):
    """Return the FamilyMember row for a Telegram id, or None."""
    result = await db.execute(
        select(FamilyMember).where(FamilyMember.telegram_id == telegram_id)
    )
    return result.scalar_one_or_none()


async def is_active_member(telegram_id: int) -> bool:
    """Return whether the Telegram ID currently has active family membership."""
    async with async_session() as db:
        member = await _get_family_member(db, telegram_id)
        return member is not None and bool(member.active)


async def require_active_member(
    message: Message, telegram_id: int | None = None
) -> bool:
    """Allow active members, with the static bootstrap list only during DB outages."""
    sender_id = telegram_id if telegram_id is not None else message.from_user.id
    try:
        active = await is_active_member(sender_id)
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Family membership lookup failed (%s)", type(exc).__name__)
        active = sender_id in settings.auth_users

    if not active:
        await message.reply(
            "🚫 **Access Restricted**\n\n"
            "Sorry, this bot is limited to active family members only.\n"
            f"Your Telegram ID: `{sender_id}`"
        )
    return active


async def _require_upload_member(
    message: Message, *, status: Message | None = None
) -> bool:
    """Require durable membership for uploads, even during database outages."""
    sender_id = message.from_user.id
    try:
        active = await is_active_member(sender_id)
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Upload membership lookup failed (%s)", type(exc).__name__)
        await _reply_db_waking(status if status is not None else message, edit=status is not None)
        return False

    if not active:
        send = status.edit if status is not None else message.reply
        await send(
            "🚫 **Access Restricted**\n\n"
            "Sorry, this bot is limited to active family members only.\n"
            f"Your Telegram ID: `{sender_id}`"
        )
    return active


async def get_or_create_user(
    telegram_id: int,
    username: str = None,
    first_name: str = None,
    last_name: str = None,
) -> User:
    """Get or create a user record in the database.

    Role is derived from family_members (the single source of truth, reconciled
    by init_db on every boot): active family members are admins, everyone else
    is a guest. This converges with init_db's reconciliation logic.
    """
    async with async_session() as db:
        result = await db.execute(select(User).where(User.telegram_id == telegram_id))
        user = result.scalar_one_or_none()
        member = await _get_family_member(db, telegram_id)
        role = "admin" if (member is not None and member.active) else "guest"
        if not user:
            user = User(
                telegram_id=telegram_id,
                username=username,
                first_name=first_name,
                last_name=last_name,
                role=role,
            )
            db.add(user)
            try:
                await db.commit()
            except IntegrityError:
                # Another first contact of the same account committed first: use that row.
                await db.rollback()
                user = (await db.execute(select(User).where(User.telegram_id == telegram_id))).scalar_one()
                if user.role != role:
                    user.role = role
                    await db.commit()
                return user
            await db.refresh(user)
        elif user.role != role:
            user.role = role
            await db.commit()
        return user


async def get_web_app_button(
    telegram_id: int, text: str = "🌐 Open Web", *, target: Message
) -> InlineKeyboardButton | None:
    """
    Generate a one-time code bound to this Telegram user and return a WebAppInfo button.

    The code is 8 digits, expires after WEB_LINK_CODE_TTL_MINUTES, and is pre-bound to the user's Telegram ID.
    This allows one-click login from Telegram without the user needing to copy/paste a code.
    """
    code = "".join(secrets.choice("0123456789") for _ in range(8))

    async with async_session() as db:
        member = await _get_family_member(db, telegram_id)
        active = member is not None and member.active
        if active:
            db.add(
                LoginCode(
                    code=code,
                    telegram_id=telegram_id,
                    expires_at=utcnow_naive() + timedelta(minutes=settings.web_link_code_ttl_minutes),
                )
            )
            await db.commit()

    if not active:
        await target.reply(
            "🚫 **Access Restricted**\n\n"
            "Sorry, this bot is limited to active family members only.\n"
            f"Your Telegram ID: `{telegram_id}`"
        )
        return None

    web_url = f"{settings.web_base_url}/auth?code={code}"

    if "localhost" in web_url or "127.0.0.1" in web_url:
        return InlineKeyboardButton(
            "🌐 Web (Deploy to Cloudflare to use)", callback_data="show_files"
        )
    if web_url.startswith("https://"):
        return InlineKeyboardButton(text, web_app=WebAppInfo(url=web_url))
    return InlineKeyboardButton(text, url=web_url)


# ═════════════════════════════════════════════════════════════════════════════
# Authorization Middleware
# ═════════════════════════════════════════════════════════════════════════════

@tg_client.on_message(filters.private, group=-2)
async def check_auth(client, message: Message):
    """
    Block users without active family membership before any other handler.

    The static list is used only as a bootstrap fallback while the DB is down.
    """
    sender_id = message.from_user.id
    try:
        active = await is_active_member(sender_id)
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Bot authorization database failure (%s)", type(exc).__name__)
        active = sender_id in settings.auth_users

    if not active:
        if message.text and message.text.startswith("/start"):
            await message.reply(
                "🚫 **Access Restricted**\n\n"
                "Sorry, this bot is limited to authorized users only.\n"
                f"Your Telegram ID: `{sender_id}`"
            )
        message.stop_propagation()


# ════════════════════════════════════════════════════════════════════════════
# Command Handlers
# ════════════════════════════════════════════════════════════════════════════

@tg_client.on_message(filters.command("start") & filters.private)
async def start_command(client, message: Message):
    """Handle /start and /start CODE commands."""
    try:
        await get_or_create_user(
            message.from_user.id,
            message.from_user.username,
            message.from_user.first_name,
            message.from_user.last_name,
        )
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Start command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    if len(message.command) > 1:
        code_input = message.command[1].strip().upper()
        try:
            async with async_session() as db:
                result = await db.execute(
                    select(LoginCode).where(LoginCode.code == code_input)
                )
                login_code = result.scalar_one_or_none()
                if login_code:
                    if await _bind_login_code(db, code_input, message.from_user.id):
                        await message.reply(
                            "✅ **Success!**\nYou have successfully logged in on your device.\nYou can now enjoy watching! 🍿"
                        )
                        return
                    # The claim lost. The object read above is stale (another /start may have just
                    # bound it), so classify from a fresh read of the row.
                    current = (
                        await db.execute(
                            select(LoginCode.telegram_id, LoginCode.expires_at).where(
                                LoginCode.code == code_input
                            )
                        )
                    ).first()
                    if current is not None and current.telegram_id:
                        await message.reply("⚠️ This code has already been used.")
                    elif current is not None and current.expires_at <= utcnow_naive():
                        await message.reply("❌ This code has expired.")
                    else:
                        await message.reply("⚠️ This code has already been used or has expired.")
                    return
        except _DB_CONNECTIVITY_ERRORS as exc:
            logger.warning("Start command database failure (%s)", type(exc).__name__)
            await _reply_db_waking(message)
            return

    try:
        web_button = await get_web_app_button(
            message.from_user.id, "🌐 Open Web Interface", target=message
        )
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Start command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return
    if web_button is None:
        return

    await message.reply(
        "📺 **Welcome to Media Hub!**\n\n"
        "Your personal media streaming platform.\n"
        "Forward videos here to add them to your library.\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "🚀 **QUICK START**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "1️⃣ Forward any media file to upload\n"
        "2️⃣ Use /web to open web player\n"
        f"3️⃣ Use /login on your TV app (Family code: 8 digits, one-time, {settings.login_code_ttl_minutes} minutes)\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "📝 **COMMANDS**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "/myfiles - Shared library with IDs\n"
        "/file `<id>` - Manage a file\n"
        "/help - Full help guide\n\n"
        "💡 Use `/file <id>` to delete a file.",
        reply_markup=InlineKeyboardMarkup(
            [
                [web_button],
                [InlineKeyboardButton("📁 Library", callback_data="show_files")],
            ]
        ),
    )


@tg_client.on_message(filters.command("help") & filters.private)
async def help_command(client, message: Message):
    """Show help text documenting every command, grouped by category."""
    await message.reply(
        "📖 **Media Hub Help**\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "📋 **GENERAL**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "• /start - Welcome message\n"
        "• /help - This help guide\n"
        "• /web - Get authenticated web link\n"
        "• /login - Get/verify login code for TV\n"
        "• /logout_all - Invalidate all active sessions (Owner only)\n"
        "• /sync - Clean up dead links (Owner only)\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "📁 **FILE MANAGEMENT**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "• /myfiles - Recent library files with IDs (Family)\n"
        "• /file `<id>` - Full metadata and Delete for a file (Family)\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "👥 **FAMILY MANAGEMENT**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "• /users - List active family members with owner flag (Owner only)\n"
        "• /user_add `<telegram_id>` - Add a family member as admin (Owner only)\n"
        "• /user_remove `<telegram_id>` - Remove member and kill sessions (Owner only)\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "▶️ **PLAYBACK**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "• /sessions - List active playback sessions (Owner only)\n"
        "• /kick `<device_id>` - Kick a playback device (Owner only)\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "🎟 **GUEST**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "• /guest - Generate a Guest PIN (Owner only)\n"
        "• /guest status - Show current PIN state and expiry (Owner only)\n"
        "• /guest off - Disable Guest access (Owner only)\n"
        "• Guests are watch-only: no add or delete.\n\n"
        "🔐 **LOGIN EXPIRY**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        f"• Family login code: 8 digits, ONE-TIME, valid {settings.login_code_ttl_minutes} minutes (/login)\n"
        "• Guest PIN: 6 digits, valid 24 hours (/guest)\n\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "📁 **SUPPORTED FILES**\n"
        "━━━━━━━━━━━━━━━━━━━━\n"
        "• Videos, audio and documents (max 2 GB per file)\n"
        "• Photos sent as photos are not supported.\n"
    )


async def _show_myfiles(target, telegram_id: int, offset: int = 0, edit: bool = False) -> None:
    """Render a page of 10 library files with an optional Next button."""
    async with async_session() as db:
        result = await db.execute(
            select(File)
            .order_by(File.created_at.desc(), File.id.desc())
            .offset(offset)
            .limit(MYFILES_PAGE_SIZE + 1)
        )
        files = result.scalars().all()

    has_next = len(files) > MYFILES_PAGE_SIZE
    files = files[:MYFILES_PAGE_SIZE]

    if not files:
        text = "📭 The shared library is empty.\n\nSend me a video to get started!"
        web_button = await get_web_app_button(
            telegram_id, "🌐 Open Web", target=target
        )
        if web_button is None:
            return
        markup = InlineKeyboardMarkup([[web_button]])
    else:
        text = "📁 **Recent Library Files:**\n\n"
        for f in files:
            emoji = {"video": "🎬", "audio": "🎵", "document": "📄", "image": "🖼"}.get(
                f.file_type, "📎"
            )
            text += f"{emoji} `{f.id}` | {f.file_name}\n   └ {format_size(f.file_size)}"
            if f.duration:
                text += f" • {format_duration(f.duration)}"
            text += "\n\n"
        text += "💡 Use /file <id> to manage a file"

        web_button = await get_web_app_button(
            telegram_id, "🌐 Open Web", target=target
        )
        if web_button is None:
            return
        buttons = [[web_button]]
        if has_next:
            buttons.append(
                [
                    InlineKeyboardButton(
                        "Next ➡️", callback_data=f"myfiles_next:{offset + MYFILES_PAGE_SIZE}"
                    )
                ]
            )
        markup = InlineKeyboardMarkup(buttons)

    if edit:
        await target.edit(text, reply_markup=markup)
    else:
        await target.reply(text, reply_markup=markup)


@tg_client.on_message(filters.command("myfiles") & filters.private)
async def myfiles_command(client, message: Message):
    """List recent library files with IDs for management (first page)."""
    if not await require_active_member(message):
        return
    try:
        await _show_myfiles(message, message.from_user.id, offset=0, edit=False)
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("My files command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)


@tg_client.on_message(filters.command("guest") & filters.private)
async def guest_command(client, message: Message):
    """Generate, show status, or disable guest PIN (admin only)."""
    # Only the owner can manage guest access
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Owner only.")

    arg = message.command[1].lower() if len(message.command) > 1 else ""

    if arg == "status":
        try:
            async with async_session() as db:
                cred = await db.get(GuestCredential, 1)
        except _DB_CONNECTIVITY_ERRORS as exc:
            logger.warning("Guest status database failure (%s)", type(exc).__name__)
            await _reply_db_waking(message)
            return

        now = utcnow_naive()
        if not cred or not cred.pin_hash or not cred.expires_at:
            text = "🚫 Guest access is currently off."
        elif cred.expires_at <= now:
            text = f"🚫 Guest PIN expired at {cred.expires_at}."
        else:
            text = f"🎟 Guest PIN is active, expires at {cred.expires_at}."
        return await message.reply(text)

    try:
        async with async_session() as db:
            cred = await db.get(GuestCredential, 1)
            if not cred:
                cred = GuestCredential(id=1, version=0)
                db.add(cred)

            cred.version += 1

            if arg == "off":
                cred.pin_hash, cred.expires_at = None, None
                text = "🚫 Guest access disabled."
            else:
                pin = "".join(secrets.choice("0123456789") for _ in range(6))
                cred.pin_hash = hash_pin(pin)
                cred.expires_at = utcnow_naive() + timedelta(
                    hours=settings.guest_pin_hours
                )
                text = (
                    f"🎟 **Guest PIN:** `{pin}`\n\n"
                    f"Valid for {settings.guest_pin_hours} hours. Old guest sessions were ended."
                )

            await db.commit()
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Guest access database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    revoke_guest_tokens()
    limiter.stop_role("guest")

    await message.reply(text)


@tg_client.on_message(filters.command("users") & filters.private)
async def users_command(client, message: Message):
    """List active family members with owner flag (owner only)."""
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Owner only.")

    try:
        async with async_session() as db:
            result = await db.execute(
                select(FamilyMember)
                .where(FamilyMember.active == True)  # noqa: E712
                .order_by(FamilyMember.added_at)
            )
            members = result.scalars().all()
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Users command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    if not members:
        return await message.reply("No active family members.")

    text = "👥 **Active Family Members:**\n\n"
    for m in members:
        flag = "👑 owner" if m.is_owner else "member"
        text += f"• `{m.telegram_id}` ({flag})\n"
    await message.reply(text)


async def _remove_family_member(db: AsyncSession, telegram_id: int) -> bool:
    """Deactivate a family member, demote their user row, bump auth_version, revoke sessions."""
    result = await db.execute(
        select(FamilyMember).where(FamilyMember.telegram_id == telegram_id)
    )
    member = result.scalar_one_or_none()
    if not member or not member.active:
        return False

    member.active = False

    result = await db.execute(select(User).where(User.telegram_id == telegram_id))
    user = result.scalar_one_or_none()
    owner_id = None
    if user is not None:
        user.role = "guest"
        user.auth_version = int(user.auth_version or 0) + 1
        owner_id = user.id

    await db.commit()

    if owner_id is not None:
        limiter.stop_owner(owner_id)
        family_auth_cache.forget_user(owner_id)  # stream URLs of this account stop at once

    return True


@tg_client.on_message(filters.command("user_add") & filters.private)
async def user_add_command(client, message: Message):
    """Add a family member (owner only)."""
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Owner only.")

    if len(message.command) < 2:
        return await message.reply("Usage: /user_add <telegram_id>")

    try:
        telegram_id = int(message.command[1])
    except ValueError:
        return await message.reply("❌ Invalid telegram ID.")

    try:
        async with async_session() as db:
            member = await _get_family_member(db, telegram_id)
            if member is None:
                db.add(
                    FamilyMember(
                        telegram_id=telegram_id, is_owner=False, active=True
                    )
                )
            else:
                member.active = True
                member.is_owner = False

            result = await db.execute(select(User).where(User.telegram_id == telegram_id))
            user = result.scalar_one_or_none()
            if user is not None:
                user.role = "admin"

            await db.commit()
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("User add database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    await message.reply("Added")


@tg_client.on_message(filters.command("user_remove") & filters.private)
async def user_remove_command(client, message: Message):
    """Remove a family member and kill their sessions (owner only)."""
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Owner only.")

    if len(message.command) < 2:
        return await message.reply("Usage: /user_remove <telegram_id>")

    try:
        telegram_id = int(message.command[1])
    except ValueError:
        return await message.reply("❌ Invalid telegram ID.")

    try:
        async with async_session() as db:
            ok = await _remove_family_member(db, telegram_id)
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("User remove database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    if ok:
        await message.reply("Removed and sessions killed")
    else:
        await message.reply("Not a family member.")


@tg_client.on_message(filters.command("sessions") & filters.private)
async def sessions_command(client, message: Message):
    """List active playback sessions (owner only)."""
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Owner only.")

    try:
        sessions = limiter.active()
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Sessions command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return
    if not sessions:
        return await message.reply("No active playback sessions.")

    now = time.monotonic()
    text = "🎬 **Active Playback Sessions:**\n\n"
    for s in sessions:
        started_ago = int(now - s.started_at)
        text += (
            f"• `{s.device_id}` owner={s.owner_id} file={s.file_id} "
            f"started {started_ago}s ago\n"
        )

    buttons = [
        [
            InlineKeyboardButton(
                f"Kick {s.device_id}", callback_data=f"kick:{s.device_id}"
            )
        ]
        for s in sessions
    ]
    await message.reply(text, reply_markup=InlineKeyboardMarkup(buttons))


@tg_client.on_message(filters.command("kick") & filters.private)
async def kick_command(client, message: Message):
    """Kick a playback device (owner only)."""
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Owner only.")

    if len(message.command) < 2:
        return await message.reply("Usage: /kick <device_id>")

    device_id = message.command[1]
    limiter.kick(device_id)
    await message.reply("Kicked")


@tg_client.on_message(filters.command("web") & filters.private)
async def web_command(client, message: Message):
    """Generate a web login link with a one-time code."""
    if not await require_active_member(message):
        return

    try:
        await get_or_create_user(
            message.from_user.id,
            message.from_user.username,
            message.from_user.first_name,
            message.from_user.last_name,
        )
        btn = await get_web_app_button(
            message.from_user.id, "🚀 Open Web Interface", target=message
        )
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Web command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return
    if btn is None:
        return
    await message.reply(
        "🌐 **Web Interface**\n\nClick the button below to log in instantly.",
        reply_markup=InlineKeyboardMarkup([[btn]]),
    )


@tg_client.on_message(filters.command("login") & filters.private)
async def login_command(client, message: Message):
    """Generate a TV login code or claim a code from /start."""
    if not await require_active_member(message):
        return

    try:
        await get_or_create_user(
            message.from_user.id,
            message.from_user.username,
            message.from_user.first_name,
            message.from_user.last_name,
        )

        if len(message.command) > 1:
            code_input = message.command[1].strip().upper()
            async with async_session() as db:
                result = await db.execute(
                    select(LoginCode).where(LoginCode.code == code_input)
                )
                login_code = result.scalar_one_or_none()
                if not login_code:
                    return await message.reply("❌ **Invalid code.**")
                if login_code.expires_at < utcnow_naive():
                    return await message.reply("❌ **Code expired.**")
                if login_code.telegram_id:
                    return await message.reply("❌ **Code already used.**")
                if not await _bind_login_code(db, code_input, message.from_user.id):
                    return await message.reply("❌ **Code already used or expired.**")
                await message.reply(
                    "✅ **Success!**\nYou have successfully logged in on your TV."
                )
            return

        # Generate new 8-digit code
        code = "".join(secrets.choice("0123456789") for _ in range(8))

        async with async_session() as db:
            db.add(
                LoginCode(
                    code=code,
                    telegram_id=message.from_user.id,
                    expires_at=utcnow_naive() + timedelta(minutes=settings.login_code_ttl_minutes),
                )
            )
            await db.commit()

        await message.reply(
            f"🔑 **Your Family Code:**\n\n`{code}`\n\nEnter this 8-digit code on the TV/Web login screen.\n__(Expires in {settings.login_code_ttl_minutes} minutes)__"
        )
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Login command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)


@tg_client.on_message(filters.command("logout_all") & filters.private)
async def logout_all_command(client, message: Message):
    """Invalidate all active sessions (with confirmation)."""
    try:
        await get_or_create_user(
            message.from_user.id,
            message.from_user.username,
            message.from_user.first_name,
            message.from_user.last_name,
        )
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Logout-all command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    await message.reply(
        "⚠️ **Confirm Global Logout**\n\nAre you sure you want to log out from **ALL** devices?",
        reply_markup=InlineKeyboardMarkup(
            [
                [
                    InlineKeyboardButton(
                        "✅ Yes, Logout", callback_data="logout_all_confirm"
                    ),
                    InlineKeyboardButton(
                        "❌ Cancel", callback_data="logout_all_cancel"
                    ),
                ]
            ]
        ),
    )


@tg_client.on_message(filters.command("sync") & filters.private)
async def sync_command(client, message: Message):
    """Preview orphaned rows; require `/sync confirm` before deleting any."""
    if message.from_user.id != settings.admin_telegram_id:
        return await message.reply("Admin only.")

    args = message.command[1:]
    if args not in ([], ["confirm"]):
        return await message.reply("Usage: /sync [confirm]")

    confirm = args == ["confirm"]
    status = await message.reply(
        "🔄 Confirming Telegram library state..."
        if confirm
        else "🔎 Checking Telegram library (dry run)..."
    )
    try:
        if confirm:
            n = await sync_with_channel(confirm=True)
        else:
            n = await sync_with_channel(confirm=False)
    except SyncSafetyAbort:
        return await status.edit("aborted for safety")
    except TelegramSyncLookupError as exc:
        logger.error("Sync Telegram lookup failed (%s)", type(exc).__name__)
        return await status.edit("⚠️ Sync failed; check server logs before retrying.")
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Sync database failure (%s)", type(exc).__name__)
        await _reply_db_waking(status, edit=True)
        return
    except Exception as e:
        logger.error("Sync command failed (%s)", type(e).__name__)
        return await status.edit("⚠️ Sync failed; check server logs before retrying.")

    if confirm:
        await status.edit(f"✅ Sync confirmed. Removed {n} dead entr{'y' if n == 1 else 'ies'}.")
    else:
        await status.edit(
            f"🔎 Dry run found {n} candidate entr{'y' if n == 1 else 'ies'}. "
            "Nothing was deleted. Use /sync confirm to apply the guarded cleanup."
        )


async def sync_with_channel(*, confirm: bool = False) -> int:
    """Report candidate deletions, or delete them after a confirmed safe scan."""
    # Snapshot only the two columns the scan needs, then release the connection: the scan makes
    # many Telegram calls and must not pin one of the pooled connections while it runs.
    async with async_session() as db:
        rows = [
            SimpleNamespace(id=r.id, channel_message_id=r.channel_message_id)
            for r in (await db.execute(select(File.id, File.channel_message_id))).all()
        ]
    gone = []
    alive_count = 0
    batch_size = settings.sync_batch_size
    for i in range(0, len(rows), batch_size):
        batch = rows[i : i + batch_size]
        message_ids = [r.channel_message_id for r in batch]
        try:
            msgs = await tg_client.get_messages(
                settings.telegram_storage_channel_id,
                message_ids,
            )
        except Exception as exc:
            logger.warning(
                "Sync lookup failed for batch starting at file_id=%s; "
                "no rows changed (%s)",
                batch[0].id,
                type(exc).__name__,
            )
            raise TelegramSyncLookupError(str(exc)) from exc
        if not isinstance(msgs, (list, tuple)):
            raise RuntimeError("Telegram returned an invalid sync batch response")

        expected_ids = set(message_ids)
        alive = set()
        for msg in msgs:
            if not msg or getattr(msg, "empty", False):
                continue
            message_id = getattr(msg, "id", None)
            if message_id not in expected_ids or message_id in alive:
                raise RuntimeError("Telegram returned an invalid sync batch result")
            alive.add(message_id)
        alive_count += len(alive)
        gone += [r for r in batch if r.channel_message_id not in alive]

    for row in gone:
        logger.info(
            "Sync audit proposed deletion file_id=%s channel_message_id=%s",
            row.id,
            row.channel_message_id,
        )

    if not confirm:
        return len(gone)

    if rows and (alive_count == 0 or len(gone) > 0.30 * len(rows)):
        logger.warning(
            "Sync safety guard: %d/%d rows appear gone — aborting without deletes",
            len(gone),
            len(rows),
        )
        raise SyncSafetyAbort("aborted for safety")

    subtitle_msgs: list[int] = []
    if gone:
        async with async_session() as db:
            # The subtitle messages of the removed rows are in the storage channel too: snapshot them before the rows go.
            sub_rows = await db.execute(
                select(FileSubtitle.channel_message_id).where(
                    FileSubtitle.file_id.in_([r.id for r in gone]),
                    FileSubtitle.channel_message_id.is_not(None),
                )
            )
            subtitle_msgs = [mid for (mid,) in sub_rows.all()]
            for r in gone:
                obj = await db.get(File, r.id)
                if obj is not None:
                    await db.delete(obj)
            await db.commit()
        # Best effort after the commit: the rows are already gone, so a failure only leaves those messages in the channel.
        for i in range(0, len(subtitle_msgs), 100):
            ok, reason = await delete_from_storage_channel_with_reason(subtitle_msgs[i : i + 100])
            if not ok:
                logger.warning("Sync: %d subtitle message(s) left in the storage channel (reason %s)", len(subtitle_msgs[i : i + 100]), reason)

    # Clear metadata + thumbnail + byte caches for every removed row.
    from .routers.streaming import invalidate_meta

    for r in gone:
        invalidate_meta(r.id, r.channel_message_id)
        logger.info(
            "Sync audit deleted file_id=%s channel_message_id=%s",
            r.id,
            r.channel_message_id,
        )

    return len(gone)


async def _handle_subtitle_upload(message: Message, media) -> None:
    """Attach a .srt/.vtt document to a video in the library (W3.3.4).

    Link rule (W-D23): a reply to the video wins; otherwise the subtitle's base
    name must match exactly one of the sender's videos. Refusals store nothing.
    """
    status_msg = await message.reply("📥 Processing subtitle...")
    if (media.file_size or 0) > MAX_SUBTITLE_BYTES:
        await status_msg.edit("❌ Subtitle files must be 1 MB or smaller.")
        return

    user = await get_or_create_user(
        message.from_user.id,
        message.from_user.username,
        message.from_user.first_name,
        message.from_user.last_name,
    )
    reply_unique_id = None
    if message.reply_to_message is not None:
        replied = message.reply_to_message
        replied_media = replied.video or replied.audio or replied.document
        reply_unique_id = getattr(replied_media, "file_unique_id", None)

    try:
        async with async_session() as db:
            video = await resolve_sidecar_video(
                db,
                user_id=user.id,
                subtitle_name=media.file_name or "",
                reply_file_unique_id=reply_unique_id,
            )
            video_id, video_name = video.id, video.file_name
    except SidecarLinkError as e:
        await status_msg.edit(e.message)
        return

    if not await _require_upload_member(message, status=status_msg):
        return
    forwarded = await forward_to_storage_channel(message)
    if not forwarded:
        await status_msg.edit("❌ Failed to forward subtitle to storage channel.")
        return

    try:
        async with async_session() as db:
            video = await db.get(File, video_id)
            row = await insert_sidecar_row(
                db,
                video=video,
                subtitle_name=media.file_name or "",
                fmt=subtitle_format(media.file_name),
                channel_message_id=forwarded.id,
                telegram_file_id=media.file_id,
            )
    except SidecarLinkError as e:
        await delete_from_storage_channel(forwarded.id)
        await status_msg.edit(e.message)
        return
    except Exception as e:  # noqa: BLE001
        logger.warning("Subtitle row insert failed (%s)", type(e).__name__)
        removed = await delete_from_storage_channel(forwarded.id)
        await status_msg.edit(
            "❌ Failed to save the subtitle. "
            + ("It was removed from the storage channel. " if removed else "An admin must clean up the storage channel. ")
            + "Please try again later."
        )
        return

    await status_msg.edit(f"✅ Subtitle '{row.label}' attached to {video_name}.")


# ════════════════════════════════════════════════════════════════════════════
# File Upload Handler
# ════════════════════════════════════════════════════════════════════════════

upload_queue = UploadQueue(lambda item: _process_upload(item))


@tg_client.on_message(
    filters.private & (filters.video | filters.audio | filters.document | filters.photo)
)
async def handle_file(client, message: Message):
    """
    Accept an upload and queue it. Uploads are saved one at a time, in the order
    Telegram sent them (see upload_queue.py), so a forwarded burst keeps its order.
    """
    if not await _require_upload_member(message):
        return

    if message.video:
        media = message.video
    elif message.audio:
        media = message.audio
    elif message.document:
        media = message.document
    elif message.photo:
        return await message.reply("❌ Photos are not supported yet.")
    else:
        return

    if message.document and subtitle_format(media.file_name):
        # Subtitles share the queue so they keep their place in a burst.
        upload_queue.submit(_upload_sort_key(message), (message, media, None, False))
        return

    ahead = upload_queue.pending()
    if ahead:
        status_msg = await message.reply(f"⏳ Queued: {ahead} ahead of this file.")
    else:
        status_msg = await message.reply("📥 Processing file...")
    upload_queue.submit(_upload_sort_key(message), (message, media, status_msg, ahead > 0))


def _upload_sort_key(message: Message) -> tuple:
    """Message date, then chat, then message id: forwarded bursts sort in send order."""
    sent = getattr(message, "date", None) or datetime.min
    chat = getattr(message, "chat", None)
    return (sent, getattr(chat, "id", 0) or 0, message.id)


async def _process_upload(item) -> None:
    """Save one queued upload: forward to the storage channel, then write its row."""
    message, media, status_msg, queued = item
    if status_msg is None:  # subtitle upload: it reports its own progress
        try:
            await _handle_subtitle_upload(message, media)
        except _DB_CONNECTIVITY_ERRORS as exc:
            logger.warning("Subtitle upload database failure (%s)", type(exc).__name__)
            await _reply_db_waking(message)
        return

    file_type = detect_file_type(message, media)

    if queued:  # the reply said "Queued"; now this file is being processed
        await status_msg.edit("📥 Processing file...")
    forwarded = None
    db_committed = False
    commit_attempted = False

    try:
        user = await get_or_create_user(
            message.from_user.id,
            message.from_user.username,
            message.from_user.first_name,
            message.from_user.last_name,
        )
        if not await _require_upload_member(message, status=status_msg):
            return
        forwarded = await forward_to_storage_channel(message)
        if not forwarded:
            await status_msg.edit("❌ Failed to forward file to storage channel.")
            return

        raw_filename = getattr(media, "file_name", None) or f"{file_type}_{message.id}"
        file_info = {
            "file_id": media.file_id,
            "file_unique_id": media.file_unique_id,
            "file_name": sanitize_filename(raw_filename),
            "file_size": media.file_size,
            "mime_type": getattr(media, "mime_type", None),
            "duration": getattr(media, "duration", None),
            "width": getattr(media, "width", None),
            "height": getattr(media, "height", None),
            "thumbnail_file_id": media.thumbs[0].file_id
            if getattr(media, "thumbs", None)
            else None,
        }

        async with async_session() as db:
            existing = await db.execute(
                select(File)
                .where(File.channel_message_id == forwarded.id)
                .order_by(File.id)
                .limit(1)
            )
            file = existing.scalars().first()
            if file is None:
                dialect_name = db.get_bind().dialect.name
                if dialect_name == "postgresql":
                    from sqlalchemy.dialects.postgresql import insert as dialect_insert
                elif dialect_name == "sqlite":
                    from sqlalchemy.dialects.sqlite import insert as dialect_insert
                else:
                    raise RuntimeError(
                        f"Unsupported upload database dialect: {dialect_name}"
                    )

                statement = dialect_insert(File).values(
                    user_id=user.id,
                    channel_message_id=forwarded.id,
                    file_type=file_type,
                    **file_info,
                )
                await db.execute(statement.on_conflict_do_nothing())

            commit_attempted = True
            await db.commit()
            if file is None:
                result = await db.execute(
                    select(File)
                    .where(File.channel_message_id == forwarded.id)
                    .order_by(File.id)
                    .limit(1)
                )
                file = result.scalars().first()
            if file is None:
                raise RuntimeError(
                    "Upload row missing after channel-message upsert"
                )
            await db.refresh(file)
            db_committed = True

        # W3.3.3: probe audio tracks in the background; the upload never waits for it.
        if file.audio_tracks is None and file_type in PROBED_TYPES:
            schedule_audio_probe(file.id, media.file_size, forwarded)

    except Exception as e:
        db_waking = isinstance(e, _DB_CONNECTIVITY_ERRORS)
        if db_waking:
            logger.warning("File upload database failure (%s)", type(e).__name__)

        if forwarded is not None and commit_attempted and not db_committed:
            try:
                async with async_session() as db:
                    result = await db.execute(
                        select(File)
                        .where(File.channel_message_id == forwarded.id)
                        .order_by(File.id)
                        .limit(1)
                    )
                    file = result.scalars().first()
            except _DB_CONNECTIVITY_ERRORS as lookup_error:
                logger.warning(
                    "Could not determine upload commit outcome (%s)",
                    type(lookup_error).__name__,
                )
                try:
                    await message.reply(
                        "⚠️ Upload status could not be verified. The forwarded file "
                        "was kept to avoid deleting a possibly saved file. Check "
                        "/myfiles before retrying."
                    )
                except Exception as reply_error:
                    logger.warning(
                        "Upload outcome notification failed (%s)",
                        type(reply_error).__name__,
                    )
                return

            if file is not None:
                db_committed = True
                logger.warning(
                    "Upload row exists despite commit failure (%s); keeping Telegram file",
                    type(e).__name__,
                )
                try:
                    await message.reply(
                        "✅ File saved to the shared library, but the normal success "
                        "notification failed. Check /myfiles for its entry."
                    )
                except Exception as reply_error:
                    logger.warning(
                        "Upload success notification failed (%s)",
                        type(reply_error).__name__,
                    )
                return

        if db_committed:
            logger.warning(
                "File upload saved but processing failed after commit (%s)",
                type(e).__name__,
            )
            try:
                await message.reply(
                    "✅ File saved to the shared library, but the normal success "
                    "notification failed. Check /myfiles for its entry."
                )
            except Exception as reply_error:
                logger.warning(
                    "Upload success notification failed (%s)",
                    type(reply_error).__name__,
                )
            return

        if forwarded is not None and not db_committed:
            delete_ok = await delete_from_storage_channel(forwarded.id)
            if delete_ok:
                if db_waking:
                    await _reply_db_waking(status_msg, edit=True)
                else:
                    await status_msg.edit(
                        "❌ **Database error**\n\n"
                        "Failed to save file metadata. The file has been removed from the "
                        "storage channel. Please try again later."
                    )
            else:
                cleanup_message = (
                    "❌ **Database and Telegram error**\n\n"
                    "Failed to save file metadata, and failed to remove the orphaned "
                    "Telegram message. An admin will need to manually clean up."
                )
                if db_waking:
                    await _reply_db_waking(
                        status_msg, edit=True, message=cleanup_message
                    )
                else:
                    await status_msg.edit(cleanup_message)
        elif db_waking:
            await _reply_db_waking(status_msg, edit=True)
        else:
            await status_msg.edit(f"❌ Failed to process file: {e!s}")
        return

    try:
        emoji = {"video": "🎬", "audio": "🎵", "document": "📄", "image": "🖼"}.get(
            file.file_type, "📎"
        )
        response = (
            f"✅ **File saved to shared library!**\n\n"
            f"{emoji} **{file.file_name}**\n"
            f"🆔 File ID: `{file.id}`\n"
            f"📦 Size: {format_size(file.file_size)}\n"
            f"🎭 Type: {file.file_type}\n"
        )
        if file.duration:
            response += f"⏱ Duration: {format_duration(file.duration)}\n"

        risky = file.mime_type == "video/x-matroska" or file.file_name.lower().endswith(
            (".mkv", ".avi")
        )
        if risky:
            response += "\n⚠️ MKV/AVI: Plays in Chrome & Android TV; may not play in some TV browsers."

        response += (
            f"\n📁 Folder: / (root)\n\n💡 Use `/file {file.id}` to manage this file"
        )
        await status_msg.edit(
            response,
            reply_markup=InlineKeyboardMarkup(
                [
                    [
                        InlineKeyboardButton(
                            "🗑 Delete", callback_data=f"delfile:{file.id}"
                        )
                    ],
                ]
            ),
        )
    except Exception as e:
        logger.warning(
            "File upload saved but status notification failed (%s)",
            type(e).__name__,
        )
        try:
            await message.reply(
                "✅ File saved to the shared library, but the status message "
                "could not be updated. Check /myfiles for its entry."
            )
        except Exception as reply_error:
            logger.warning(
                "Upload success notification failed (%s)",
                type(reply_error).__name__,
            )


# ════════════════════════════════════════════════════════════════════════════
# Callback Query Handlers
# ════════════════════════════════════════════════════════════════════════════

@tg_client.on_callback_query()
async def handle_callback(client, callback: CallbackQuery):
    """Handle inline keyboard button presses."""
    data = callback.data or ""
    sender_id = callback.from_user.id

    if data == "server_status":
        try:
            active_member = await is_active_member(sender_id)
        except _DB_CONNECTIVITY_ERRORS as exc:
            logger.warning(
                "Server status membership lookup failed (%s)", type(exc).__name__
            )
            # Bootstrap owners retain this read-only probe during a DB outage.
            active_member = sender_id in settings.auth_users

        if not active_member:
            await callback.answer("Unauthorized", show_alert=True)
            return

        async def probe_database():
            async with async_session() as db:
                await db.execute(text("SELECT 1"))

        try:
            await asyncio.wait_for(probe_database(), timeout=8)
        except _DB_CONNECTIVITY_ERRORS as exc:
            logger.warning(
                "Server status database probe failed (%s)", type(exc).__name__
            )
            await callback.answer(
                "🔴 Server status: WAKING/DOWN — database not ready "
                f"(~30s to wake). Try again shortly. Uptime: {_process_uptime()}.",
                show_alert=True,
            )
        else:
            if getattr(tg_client, "is_connected", False):
                status_message = (
                    "🟢 Server status: ACTIVE — database ready, bot connected."
                )
            else:
                status_message = (
                    "🟡 Server status: ACTIVE (DB) — bot reconnecting."
                )
            await callback.answer(
                f"{status_message} Uptime: {_process_uptime()}.",
                show_alert=True,
            )
        return

    # ═══ Callback auth gate (P1-03) ═══
    # Every callback requires an active family membership. Destructive actions
    # additionally require the owner (admin_telegram_id). Revoked/removed users
    # (active=False) are never allowed to execute a callback.
    try:
        async with async_session() as db:
            member = await _get_family_member(db, sender_id)
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("Callback membership lookup failed (%s)", type(exc).__name__)
        await callback.answer(
            "⏳ Database is waking up — try again in ~30 seconds.",
            show_alert=True,
        )
        return
    if not member or not member.active:
        await callback.answer("Unauthorized", show_alert=True)
        return

    is_owner = sender_id == settings.admin_telegram_id
    action = data.split(":")[0]

    if action in DESTRUCTIVE_CALLBACKS and not is_owner:
        await callback.answer("Unauthorized", show_alert=True)
        return

    if data == "logout_all_confirm":
        async with async_session() as db:
            result = await db.execute(
                select(User).where(User.telegram_id == callback.from_user.id)
            )
            user = result.scalar_one_or_none()
            if user:
                user.auth_version += 1
                await db.commit()
                await callback.message.edit("✅ **All sessions invalidated!**")
            else:
                await callback.answer("User not found", show_alert=True)
        await callback.answer()

    elif data == "logout_all_cancel":
        await callback.message.edit("❌ **Global logout cancelled.**")
        await callback.answer()

    elif data == "get_web_link":
        btn = await get_web_app_button(
            callback.from_user.id,
            "🚀 Open Web Interface",
            target=callback.message,
        )
        if btn is None:
            return
        await callback.message.reply(
            "🌐 **Web Interface**\n\nClick the button below to log in instantly.",
            reply_markup=InlineKeyboardMarkup([[btn]]),
        )
        await callback.answer()

    elif data == "show_files":
        await _show_myfiles(callback.message, callback.from_user.id, offset=0, edit=False)
        await callback.answer()

    elif data.startswith("myfiles_next:"):
        offset = int(data.split(":", 1)[1])
        await _show_myfiles(callback.message, callback.from_user.id, offset=offset, edit=True)
        await callback.answer()

    elif data.startswith("delfile:"):
        file_id = int(data.split(":")[1])
        async with async_session() as db:
            result = await db.execute(select(File).where(File.id == file_id))
            file = result.scalar_one_or_none()
            if not file:
                return await callback.answer("File not found", show_alert=True)
            file_name = file.file_name

        await callback.message.edit(
            f"🗑 **Delete File?**\n\nAre you sure you want to delete:\n`{file_name}`\n\n⚠️ This action cannot be undone!",
            reply_markup=InlineKeyboardMarkup(
                [
                    [
                        InlineKeyboardButton(
                            "✅ Yes, Delete", callback_data=f"confirmdelfile:{file_id}"
                        ),
                        InlineKeyboardButton("❌ Cancel", callback_data="canceldel"),
                    ]
                ]
            ),
        )
        await callback.answer()

    elif data.startswith("confirmdelfile:"):
        file_id = int(data.split(":")[1])
        async with async_session() as db:
            result = await db.execute(select(File).where(File.id == file_id))
            file = result.scalar_one_or_none()
            if not file:
                return await callback.answer("File not found", show_alert=True)
            file_name = file.file_name
            channel_msg_id = file.channel_message_id

        # Delete from Telegram FIRST
        telegram_ok = await delete_from_storage_channel(channel_msg_id)

        if not telegram_ok:
            # Telegram delete failed — preserve DB row for retry
            await callback.message.edit(
                f"⚠️ **Delete pending**\n\n"
                f"Failed to delete **{file_name}** from Telegram. The file record "
                "has been preserved for retry. Please try again later."
            )
            await callback.answer("Delete pending - Telegram unavailable", show_alert=True)
            return

        # Telegram delete succeeded — now delete DB row
        try:
            embedded_msgs: list[int] = []
            async with async_session() as db:
                # Lock the row before snapshotting embedded messages: a concurrent insert_embedded_row
                # waits on this lock and then finds no file, so no storage message is orphaned.
                result = await db.execute(select(File).where(File.id == file_id).with_for_update())
                file = result.scalar_one_or_none()
                if file:
                    # Every subtitle track (sidecar and embedded) has a message in the storage channel.
                    sub_result = await db.execute(
                        select(FileSubtitle.channel_message_id).where(
                            FileSubtitle.file_id == file_id, FileSubtitle.channel_message_id.is_not(None)
                        )
                    )
                    embedded_msgs = [mid for (mid,) in sub_result.all()]
                    await db.delete(file)
                    await db.commit()
            if embedded_msgs:
                # Best effort: the video is already gone, so a failure here only leaves storage behind.
                await delete_from_storage_channel(embedded_msgs)

            from .routers.streaming import invalidate_meta

            invalidate_meta(file_id, channel_msg_id)

            await callback.message.edit(f"✅ File **{file_name}** deleted successfully!")
            await callback.answer("File deleted", show_alert=True)
        except Exception:
            await callback.message.edit(
                f"❌ **Database error**\n\n"
                f"Deleted **{file_name}** from Telegram, but failed to remove the "
                "database record. The file may appear in the library but will not play. "
                "An admin will need to manually clean up the database."
            )
            await callback.answer("Database error", show_alert=True)

    elif data == "canceldel":
        await callback.message.edit("❌ Deletion cancelled.")
        await callback.answer()

    elif data.startswith("kick:"):
        device_id = data.split(":", 1)[1]
        limiter.kick(device_id)
        await callback.message.edit("✅ Kicked.")
        await callback.answer("Kicked")

    else:
        await callback.answer("Unknown action.", show_alert=True)


# ════════════════════════════════════════════════════════════════════════════
# File Action Command
# ════════════════════════════════════════════════════════════════════════════

@tg_client.on_message(filters.command("file") & filters.private)
async def file_command(client, message: Message):
    """Manage a specific file by ID."""
    if not await require_active_member(message):
        return

    if len(message.command) < 2:
        return await message.reply("Usage: /file <file_id>")

    try:
        file_id = int(message.command[1])
    except ValueError:
        return await message.reply("❌ Invalid file ID.")

    try:
        async with async_session() as db:
            result = await db.execute(select(File).where(File.id == file_id))
            file = result.scalar_one_or_none()
    except _DB_CONNECTIVITY_ERRORS as exc:
        logger.warning("File command database failure (%s)", type(exc).__name__)
        await _reply_db_waking(message)
        return

    if not file:
        return await message.reply("❌ File not found in library.")

    emoji = {"video": "🎬", "audio": "🎵", "document": "📄", "image": "🖼"}.get(
        file.file_type, "📎"
    )
    text = (
        f"{emoji} **{file.file_name}**\n\n"
        f"🆔 ID: `{file.id}`\n"
        f"📦 Size: {format_size(file.file_size)}\n"
        f"🎭 Type: {file.file_type}\n"
    )
    if file.duration:
        text += f"⏱ Duration: {format_duration(file.duration)}\n"
    if file.mime_type:
        text += f"📄 MIME: {file.mime_type}\n"
    text += f"📅 Added: {file.created_at}\n"

    await message.reply(
        text,
        reply_markup=InlineKeyboardMarkup(
            [
                [InlineKeyboardButton("🗑 Delete", callback_data=f"delfile:{file.id}")],
            ]
        ),
    )


async def _bind_login_code(db, code: str, telegram_id: int) -> bool:
    """Claim an unused, unexpired login code for this Telegram account in one guarded UPDATE.

    Only the UPDATE that finds telegram_id still NULL succeeds, so two members sending the same
    code at once cannot both bind it (the earlier read-then-write let the last commit win).
    """
    from sqlalchemy import update as sa_update

    result = await db.execute(
        sa_update(LoginCode)
        .where(
            LoginCode.code == code,
            LoginCode.telegram_id.is_(None),
            LoginCode.expires_at > utcnow_naive(),
        )
        .values(telegram_id=telegram_id)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return result.rowcount == 1

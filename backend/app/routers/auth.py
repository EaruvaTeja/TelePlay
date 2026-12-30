"""
backend/app/routers/auth.py — authentication endpoints.

Canonical contract (must match web/src/lib/api.ts exactly)
----------------------------------------------------------
  POST /api/auth/verify-code   {code: 8 digits}   -> AuthResponse   (family)
  POST /api/auth/guest/login   {pin: 6 digits}    -> AuthResponse   (guest, no refresh)
  POST /api/auth/refresh       {refresh_token}    -> Token
  GET  /api/auth/me                               -> UserResponse
  GET  /api/auth/bot/info                         -> BotInfoResponse
  POST /api/auth/logout        {refresh_token?}   -> 204  THIS device only
  POST /api/auth/logout-all                       -> 200  every family device (admin only; guests get 403)

Login codes
-----------
Codes are minted ONLY by the Telegram bot (/login, /web) and are pre-bound to a
whitelisted Telegram ID. Consumption is a single atomic
`DELETE ... WHERE code = ? AND expires_at > now RETURNING telegram_id`, so two
concurrent requests can never both succeed. Failure messages are generic to
avoid code enumeration.

Brute force
-----------
`app.ratelimit` enforces 5 attempts/hour per DEVICE (X-Device-Id) plus a wider
per-IP ceiling. A SUCCESSFUL login resets the bucket, so honest family usage
never locks itself out. Family and guest have independent scopes.

Logout semantics
----------------
`/logout` ends THIS device: it releases the device's playback slot and the
client discards its tokens. It deliberately does NOT bump `auth_version`, so
signing out on a phone never interrupts the TV.
`/logout-all` (admin only) bumps `auth_version`, invalidating every issued family token.

Note on stateless JWTs: a copied access/refresh token remains cryptographically
valid until its own expiry. Per-token blacklisting would require an extra table;
for this private, whitelist-only household service the durable controls are
`auth_version` (family), `GuestCredential.version` (guest) and device revocation.

Removed in this revision: POST /auth/generate-code, legacy POST /auth/code,
the duplicate module-level SlowAPI limiter, and the unused local request models.
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import family_auth_cache, telegram
from ..auth import (
    GUEST_TELEGRAM_ID,
    create_access_token,
    create_refresh_token,
    get_current_user,
    require_admin,
    security,
    verify_pin,
    verify_token_payload,
)
from ..config import get_settings
from ..errors import (
    GUEST_DISABLED,
    INVALID_CODE,
    REFRESH_INVALID,
    SERVICE_UNAVAILABLE,
    SESSION_REVOKED,
    WRONG_PIN,
    api_error,
)
from ..database import get_db
from ..models import FamilyMember, GuestCredential, LoginCode, RefreshToken, User
from ..playback import limiter
from ..ratelimit import SCOPE_FAMILY, SCOPE_GUEST, enforce, reset
from ..ratelimit import device_id as _valid_device_id
from ..schemas import (
    AuthResponse,
    BotInfoResponse,
    GuestLoginRequest,
    LogoutRequest,
    RefreshTokenRequest,
    Token,
    UserResponse,
    VerifyCodeRequest,
)

logger = logging.getLogger(__name__)
settings = get_settings()

router = APIRouter(prefix="/auth", tags=["Authentication"])

# Opportunistic expired-code cleanup (at most once per 5 minutes per process).
_PURGE_EVERY_SECONDS = 300
_last_purge: float | None = None  # None: never purged (monotonic time can be small after a reboot)

# Bot identity rarely changes; cache it so the login screen costs no Telegram RTT.
_BOT_CACHE_TTL = 300
_bot_cache: tuple[float, BotInfoResponse] | None = None


def _utcnow() -> datetime:
    """Naive UTC — matches the naive DateTime columns in models.py."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


# ─────────────────────────────────────────────────────────────────────────────
# Identity helpers
# ─────────────────────────────────────────────────────────────────────────────

async def _get_or_create_guest_user(db: AsyncSession) -> User:
    """The single shared guest account (telegram_id = -1, role = guest)."""
    result = await db.execute(select(User).where(User.telegram_id == GUEST_TELEGRAM_ID))
    user = result.scalar_one_or_none()
    if user is None:
        user = User(
            telegram_id=GUEST_TELEGRAM_ID,
            username="guest",
            first_name="Guest",
            role="guest",
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
    elif (user.role or "guest") != "guest":
        # Never let the shared guest row drift into admin.
        user.role = "guest"
        await db.commit()
        await db.refresh(user)
    return user


async def _get_or_create_family_user(db: AsyncSession, telegram_id: int) -> User:
    """
    Resolve family authorization from the live membership row for every login.
    If the id is not an active family member the code is invalid.
    """
    # One round trip for the membership row and the user row (both unique on telegram_id).
    result = await db.execute(
        select(FamilyMember, User)
        .outerjoin(User, User.telegram_id == FamilyMember.telegram_id)
        .where(FamilyMember.telegram_id == telegram_id)
    )
    row = result.first()
    member = row[0] if row is not None else None
    if member is None or not member.active:
        raise api_error(status.HTTP_400_BAD_REQUEST, INVALID_CODE, "Invalid or expired code")

    user = row[1]
    if user is None:
        user = User(telegram_id=telegram_id, role="admin")
        db.add(user)
        await db.commit()
        await db.refresh(user)
    elif user.role != "admin":
        user.role = "admin"
        await db.commit()
        await db.refresh(user)
    return user


async def _purge_expired_codes(db: AsyncSession) -> None:
    """Bounded, opportunistic cleanup so login_codes cannot grow without limit."""
    global _last_purge
    now = time.monotonic()
    if _last_purge is not None and (now - _last_purge) < _PURGE_EVERY_SECONDS:
        return
    _last_purge = now
    try:
        now = _utcnow()
        await db.execute(
            delete(LoginCode)
            .where(LoginCode.expires_at <= now)
            .execution_options(synchronize_session=False)
        )
        # Expired sessions are also refused by /auth/refresh (expires_at check), so removing them
        # every few minutes for all accounts keeps the table small without a statement per sign-in.
        await db.execute(
            delete(RefreshToken)
            .where(RefreshToken.expires_at <= now)
            .execution_options(synchronize_session=False)
        )
    except Exception:  # noqa: BLE001 — cleanup must never block a login
        logger.warning("Expired login-code cleanup failed", exc_info=True)
        # A failed statement aborts the PostgreSQL transaction; roll back so the sign-in that calls
        # this helper can still read the user and issue its session. The code is already consumed.
        try:
            await db.rollback()
        except Exception:  # noqa: BLE001 — nothing further to do here
            logger.debug("Rollback after failed cleanup also failed", exc_info=True)


def _device_header(request: Request) -> str:
    """The device id, when it is well-formed (1-64 safe characters); otherwise empty (no device)."""
    return _valid_device_id(request) or ""


async def _issue_refresh_token(db: AsyncSession, telegram_id: int, version: int, device_id: str | None) -> str:
    """Mint a family refresh token and store its session row (U1.1.3)."""
    now = _utcnow()
    jti = uuid.uuid4().hex
    token = create_refresh_token(telegram_id, version=version, jti=jti, device_id=device_id)
    db.add(
        RefreshToken(
            jti=jti,
            telegram_id=telegram_id,
            device_id=device_id,
            expires_at=now + timedelta(days=int(settings.refresh_token_days)),
        )
    )
    await db.commit()
    return token


async def _revoke_refresh_tokens(
    db: AsyncSession,
    telegram_id: int,
    device_id: str | None = None,
    *,
    commit: bool = True,
) -> None:
    """Revoke the account's refresh sessions: one device when `device_id` is given, else all.
    Pass commit=False to include the change in the caller's transaction."""
    # Lock the same stable row as refresh before starting the UPDATE. At READ COMMITTED,
    # an UPDATE that waits on a token row cannot see new token rows inserted during the wait.
    await db.execute(select(User.id).where(User.telegram_id == telegram_id).with_for_update())
    stmt = update(RefreshToken).where(
        RefreshToken.telegram_id == telegram_id,
        RefreshToken.revoked_at.is_(None),
    )
    if device_id is not None:
        stmt = stmt.where(RefreshToken.device_id == device_id)
    await db.execute(stmt.values(revoked_at=_utcnow()).execution_options(synchronize_session=False))
    if commit:
        await db.commit()


# ─────────────────────────────────────────────────────────────────────────────
# Public: bot identity (login screen)
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/bot/info", response_model=BotInfoResponse)
async def get_bot_info() -> BotInfoResponse:
    """Bot username for the 'forward a video to @bot' instructions."""
    global _bot_cache

    now = time.monotonic()
    if _bot_cache is not None and (now - _bot_cache[0]) < _BOT_CACHE_TTL:
        return _bot_cache[1]

    client = getattr(telegram, "tg_client", None)
    if client is None:
        raise api_error(status.HTTP_503_SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE, "Bot is starting up. Try again shortly.")

    try:
        me = await client.get_me()
    except Exception:  # noqa: BLE001 — never leak internal error text to clients
        logger.warning("bot/info: get_me() failed", exc_info=True)
        raise api_error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            SERVICE_UNAVAILABLE,
            "Bot is not connected yet. Try again shortly.",
        ) from None

    info = BotInfoResponse(
        username=me.username or "",
        name=f"{me.first_name or ''} {me.last_name or ''}".strip() or None,
        server_version="1.0.0",
        login_code_ttl_minutes=get_settings().login_code_ttl_minutes,
    )
    _bot_cache = (now, info)
    return info


# ─────────────────────────────────────────────────────────────────────────────
# Family sign-in — one-time 8-digit code
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/verify-code", response_model=AuthResponse)
async def verify_login_code(
    request: Request,
    body: VerifyCodeRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """Exchange a bot-issued family code for a session. One-time, atomic."""
    enforce(SCOPE_FAMILY, request)

    # Atomic consume: the row is gone for everyone the instant this commits.
    result = await db.execute(
        delete(LoginCode)
        .where(LoginCode.code == body.code, LoginCode.expires_at > _utcnow())
        .returning(LoginCode.telegram_id)
        .execution_options(synchronize_session=False)
    )
    row = result.first()
    await db.commit()

    # Cleanup runs after the login is committed, so a cleanup failure cannot abort it.
    await _purge_expired_codes(db)

    if row is None or row[0] is None:
        # Unknown / expired / already used / not bound — one generic message.
        raise api_error(status.HTTP_400_BAD_REQUEST, INVALID_CODE, "Invalid or expired code")

    telegram_id = int(row[0])
    user = await _get_or_create_family_user(db, telegram_id)
    version = int(user.auth_version or 0)

    reset(SCOPE_FAMILY, request)  # success clears this device's attempt bucket

    access_token = create_access_token(user.telegram_id, role="admin", version=version)
    refresh_token = await _issue_refresh_token(
        db, user.telegram_id, version, _device_header(request) or None
    )
    return AuthResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        user=UserResponse.model_validate(user),
    )


# ─────────────────────────────────────────────────────────────────────────────
# Guest sign-in — 6-digit PIN
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/guest/login", response_model=AuthResponse)
async def guest_login(
    request: Request,
    body: GuestLoginRequest,
    db: AsyncSession = Depends(get_db),
) -> AuthResponse:
    """Guest PIN login. Short-lived access token, NO refresh token."""
    enforce(SCOPE_GUEST, request)

    cred = await db.get(GuestCredential, 1)
    now = _utcnow()
    if not cred or not cred.pin_hash or not cred.expires_at or cred.expires_at <= now:
        raise api_error(status.HTTP_401_UNAUTHORIZED, GUEST_DISABLED, "Guest access is currently off")

    if not verify_pin(body.pin, cred.pin_hash):
        raise api_error(status.HTTP_401_UNAUTHORIZED, WRONG_PIN, "Wrong PIN")

    guest = await _get_or_create_guest_user(db)
    lifetime = cred.expires_at - now

    reset(SCOPE_GUEST, request)

    return AuthResponse(
        access_token=create_access_token(
            GUEST_TELEGRAM_ID,
            role="guest",
            expires_delta=lifetime,
            extra_claims={"gv": int(cred.version or 0)},
        ),
        refresh_token=None,
        user=UserResponse.model_validate(guest),
    )


# ─────────────────────────────────────────────────────────────────────────────
# Session maintenance
# ─────────────────────────────────────────────────────────────────────────────

async def _get_refresh_session(db: AsyncSession, token: str) -> tuple[User, RefreshToken]:
    claims = verify_token_payload(token, token_type="refresh")
    if claims is None:
        raise api_error(status.HTTP_401_UNAUTHORIZED, REFRESH_INVALID, "Invalid refresh token")

    sub = claims.get("sub")
    try:
        telegram_id = int(sub) if sub is not None else None
    except (TypeError, ValueError):
        telegram_id = None
    if telegram_id is None or telegram_id == GUEST_TELEGRAM_ID:
        raise api_error(status.HTTP_401_UNAUTHORIZED, REFRESH_INVALID, "Invalid refresh token")

    token_version = claims.get("ver")
    if token_version is None:
        raise api_error(status.HTTP_401_UNAUTHORIZED, REFRESH_INVALID, "Invalid refresh token")

    result = await db.execute(select(User).where(User.telegram_id == telegram_id).with_for_update())
    user = result.scalar_one_or_none()
    if user is None or (user.role or "guest") != "admin":
        raise api_error(status.HTTP_401_UNAUTHORIZED, REFRESH_INVALID, "Invalid refresh token")

    current_version = int(user.auth_version or 0)
    if int(token_version) < current_version:
        raise api_error(status.HTTP_401_UNAUTHORIZED, SESSION_REVOKED, "Refresh token has been invalidated")

    # The token must have a stored session that is still open (U1.1.3). A signed token
    # without one, or one whose device has logged out, is refused.
    jti = claims.get("jti")
    # The user row stays locked until issuing or revoking the refresh sessions commits.
    session = await db.get(RefreshToken, str(jti)) if jti else None
    if (
        session is None
        or session.telegram_id != telegram_id
        or session.revoked_at is not None
        or session.expires_at <= _utcnow()
    ):
        raise api_error(status.HTTP_401_UNAUTHORIZED, REFRESH_INVALID, "Invalid refresh token")

    return user, session


@router.post("/refresh", response_model=Token)
async def refresh_token(
    body: RefreshTokenRequest,
    db: AsyncSession = Depends(get_db),
) -> Token:
    """Family only. Guests must re-enter a PIN when their token expires."""
    user, session = await _get_refresh_session(db, body.refresh_token)
    current_version = int(user.auth_version or 0)
    # No rotation in V2 (O-4 option b): the old token stays valid until logout or expiry.
    access_token = create_access_token(user.telegram_id, role="admin", version=current_version)
    refresh_token = await _issue_refresh_token(
        db, user.telegram_id, current_version, session.device_id
    )
    return Token(access_token=access_token, refresh_token=refresh_token)


@router.get("/me", response_model=UserResponse)
async def get_current_user_info(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Authoritative identity + role for the web client."""
    return UserResponse.model_validate(current_user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    request: Request,
    body: LogoutRequest | None = None,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Sign out this device using its refresh credential or the legacy access credential."""
    device_id = _device_header(request)
    if body is not None and body.refresh_token is not None:
        current_user, session = await _get_refresh_session(db, body.refresh_token)
        # A caller can only revoke the device bound to this stored session.
        if not device_id or session.device_id != device_id:
            raise api_error(status.HTTP_401_UNAUTHORIZED, REFRESH_INVALID, "Invalid refresh token")
    else:
        current_user = await get_current_user(credentials, db)

    if device_id:
        await _revoke_refresh_tokens(db, current_user.telegram_id, device_id)
        limiter.stop(device_id, owner_id=current_user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/logout-all")
async def logout_all(
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Sign out EVERY family device (invalidates all issued family tokens).

    Admin only (bug B-1). Guests share one User row, so bumping its version or
    stopping its playback would sign out every other guest. Guests are view-only
    and sign out per device with /logout, so this endpoint refuses them with 403
    before any state changes.

    Note: "Already-issued family STREAM URLs are revoked in T6 (family
    ver/membership check on the media path); this endpoint currently
    invalidates API tokens and stops this account's playback sessions."
    """
    current_user.auth_version = int(current_user.auth_version or 0) + 1
    db.add(current_user)
    # One transaction: the version bump and the session revocation land together.
    await _revoke_refresh_tokens(db, current_user.telegram_id, commit=False)
    await db.commit()

    limiter.stop_owner(current_user.id)
    family_auth_cache.forget_user(current_user.id)  # stream URLs of this account stop at once
    logger.info("logout-all: invalidated every session for user %s", current_user.id)
    return {"message": "All sessions have been invalidated"}
"""Account and device session revocation shared by HTTP and Telegram."""

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from . import family_auth_cache
from .models import RefreshToken, User, utcnow_naive
from .playback import limiter


async def revoke_refresh_tokens(
    db: AsyncSession,
    telegram_id: int,
    device_id: str | None = None,
    *,
    commit: bool = True,
) -> None:
    """Revoke the account's refresh sessions: one device when `device_id` is given, else all.
    Pass commit=False to include the change in the caller's transaction."""
    stmt = update(RefreshToken).where(
        RefreshToken.telegram_id == telegram_id,
        RefreshToken.revoked_at.is_(None),
    )
    if device_id is not None:
        stmt = stmt.where(RefreshToken.device_id == device_id)
    await db.execute(stmt.values(revoked_at=utcnow_naive()).execution_options(synchronize_session=False))
    if commit:
        await db.commit()


async def revoke_account_sessions(db: AsyncSession, user: User) -> None:
    """Commit family token revocation, then drop this account's local playback state."""
    user_id = user.id
    user.auth_version = int(user.auth_version or 0) + 1
    db.add(user)
    await revoke_refresh_tokens(db, user.telegram_id, commit=False)
    await db.commit()

    family_auth_cache.forget_user(user_id)
    limiter.stop_owner(user_id)

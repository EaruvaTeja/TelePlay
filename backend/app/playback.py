"""
backend/app/playback.py — concurrent-playback limiter with ownership + revocation.

What this enforces
------------------
1. CONCURRENCY: at most `settings.max_playback_devices` distinct devices play at
   once. A device is a stable client-generated id (localStorage UUID), so a
   refresh, a new tab or the next episode never consumes a second slot.

2. OWNERSHIP: every session records the owning User.id. Heartbeat/stop can be
   scoped to the caller so one account cannot manipulate another's device.

3. REVOCATION: `kick()` replaces the device's stream token generation and
   frees its slot. The media gate checks the signed generation on every
   request. An authenticated start can mint a token for the new generation.

Three distinct lifecycle events (do not conflate them)
------------------------------------------------------
  stop()      normal end of playback / logout  -> slot freed, device may return
  TTL expiry  device went silent               -> slot freed, silent re-register
  kick()      deliberate admin revocation      -> slot freed + old tokens dead

Process model
-------------
State is process-local by design. Run uvicorn with --workers 1. Restarting
clears both playback slots and device kick records; account-level revocation
is enforced separately.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Callable, Optional
from uuid import uuid4

from .config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

__all__ = ["PlaybackSession", "PlaybackLimiter", "limiter"]

# Keep each kick record until all stream tokens minted before it have expired.
_REVOCATION_KEEP_SECONDS = max(1, int(settings.stream_token_hours)) * 3600 + 3600


@dataclass
class PlaybackSession:
    device_id: str
    label: str
    role: str                       # "admin" | "guest"
    file_id: int
    owner_id: Optional[int] = None  # User.id of the account that started it
    last_seen: float = field(default_factory=time.monotonic)
    started_at: float = field(default_factory=time.monotonic)


class PlaybackLimiter:
    """In-memory device slots + per-device kick generations."""

    def __init__(
        self,
        max_devices: int = 2,
        ttl: float = 75.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_devices = max(1, int(max_devices))
        self.ttl = max(1.0, float(ttl))
        self.clock = clock
        self._sessions: dict[str, PlaybackSession] = {}
        # device_id -> (generation, kick time)
        self._kicks: dict[str, tuple[str, float]] = {}

    # ── internal maintenance ────────────────────────────────────────────────

    def _purge(self) -> None:
        """Drop sessions that stopped heartbeating."""
        now = self.clock()
        for key in [k for k, s in self._sessions.items() if now - s.last_seen > self.ttl]:
            del self._sessions[key]

    def _prune_revocations(self) -> None:
        """Forget kicks only after the tokens they revoked have expired."""
        if not self._kicks:
            return
        cutoff = time.time() - _REVOCATION_KEEP_SECONDS
        for device_id in [key for key, (_, kicked_at) in self._kicks.items() if kicked_at < cutoff]:
            del self._kicks[device_id]

    # ── revocation ──────────────────────────────────────────────────────────

    def stream_generation(self, device_id: str) -> str | None:
        """Return the generation to sign into a newly issued stream token."""
        self._prune_revocations()
        kick = self._kicks.get(device_id)
        return kick[0] if kick else None

    def is_revoked(self, device_id: str, generation: object) -> bool:
        current = self.stream_generation(device_id)
        return current is not None and generation != current

    def kick(self, device_id: str) -> None:
        """Free the slot and invalidate every stream token already issued for it."""
        self._kicks[device_id] = (uuid4().hex, time.time())
        self._sessions.pop(device_id, None)
        self._prune_revocations()
        logger.info("Playback device kicked and revoked: %s", device_id)

    # ── queries ─────────────────────────────────────────────────────────────

    def active(self) -> list[PlaybackSession]:
        self._purge()
        return list(self._sessions.values())

    def active_for(self, owner_id: int | None) -> list[PlaybackSession]:
        """Sessions belonging to one account (used to scope /playback/active)."""
        return [s for s in self.active() if s.owner_id == owner_id]

    def get(self, device_id: str) -> PlaybackSession | None:
        self._purge()
        return self._sessions.get(device_id)

    def is_active(self, device_id: str) -> bool:
        self._purge()
        return device_id in self._sessions

    def owns(self, device_id: str, owner_id: int | None) -> bool:
        """True only when the session exists AND belongs to this account."""
        session = self.get(device_id)
        return session is not None and session.owner_id == owner_id

    # ── lifecycle ───────────────────────────────────────────────────────────

    def start(
        self,
        device_id: str,
        label: str,
        role: str,
        file_id: int,
        *,
        owner_id: int | None = None,
    ) -> tuple[bool, list[PlaybackSession]]:
        """
        Acquire or refresh a slot. Returns (ok, active_sessions).

        Media callers must check the signed generation before calling start.

        Re-starting the SAME device never consumes a second slot.
        """
        self._purge()
        existing = self._sessions.get(device_id)
        if existing is not None and existing.owner_id != owner_id:
            logger.warning("Refused playback device ID owner conflict")
            return False, list(self._sessions.values())

        if device_id not in self._sessions and len(self._sessions) >= self.max_devices:
            return False, list(self._sessions.values())

        now = self.clock()
        self._sessions[device_id] = PlaybackSession(
            device_id=device_id,
            label=(label or "Device")[:40],
            role="admin" if role == "admin" else "guest",
            file_id=int(file_id),
            owner_id=owner_id if owner_id is not None else (existing.owner_id if existing else None),
            last_seen=now,
            started_at=existing.started_at if existing else now,
        )
        return True, list(self._sessions.values())

    def heartbeat(
        self,
        device_id: str,
        file_id: int | None = None,
        *,
        owner_id: int | None = None,
    ) -> bool:
        """
        Keep a session alive. False => expired, kicked or not yours.

        owner_id=None keeps backwards compatibility with older callers; the
        playback router (chat #7) always passes it.
        """
        self._purge()
        session = self._sessions.get(device_id)
        if session is None:
            return False
        if owner_id is not None and session.owner_id != owner_id:
            logger.warning("Heartbeat owner mismatch for device %s", device_id)
            return False
        session.last_seen = self.clock()
        if file_id is not None:
            session.file_id = int(file_id)
        return True

    def stop(self, device_id: str, *, owner_id: int | None = None) -> bool:
        """
        Normal end of playback (player closed, logout, next file).

        Frees the slot WITHOUT revoking — the device may start again freely.
        Returns False when the session is not yours.
        """
        session = self._sessions.get(device_id)
        if session is None:
            return True
        if owner_id is not None and session.owner_id != owner_id:
            logger.warning("Stop owner mismatch for device %s", device_id)
            return False
        self._sessions.pop(device_id, None)
        return True

    def stop_role(self, role: str) -> None:
        """Drop every session of a role (guest PIN rotated / disabled)."""
        for key in [k for k, s in self._sessions.items() if s.role == role]:
            del self._sessions[key]

    def stop_owner(self, owner_id: int) -> None:
        """
        Drop every session belonging to one account (logout-all).

        Does NOT revoke: no kick is recorded, so the account's devices may start
        again freely once they obtain fresh tokens. All guests share one
        User.id, so stop_owner(guest_id) ends every guest session — that is
        the intended shared-guest design.
        """
        for key in [k for k, s in self._sessions.items() if s.owner_id == owner_id]:
            del self._sessions[key]

    # ── diagnostics ─────────────────────────────────────────────────────────

    def stats(self) -> dict[str, int]:
        """Non-sensitive counters for admin/health output."""
        self._purge()
        self._prune_revocations()
        return {
            "active_devices": len(self._sessions),
            "max_devices": self.max_devices,
            "ttl_seconds": int(self.ttl),
            "heartbeat_seconds": int(settings.playback_heartbeat_seconds),
            "revoked_devices": len(self._kicks),
        }


# Single process-wide instance, wired to validated settings.
limiter = PlaybackLimiter(
    max_devices=settings.max_playback_devices,
    ttl=settings.playback_session_ttl_seconds,
)

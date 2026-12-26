"""Stable error contract for the auth surface (U1.1.5).

Every error on the auth surface is raised with `api_error`, which produces:

    {"detail": {"code": "<STABLE_CODE>", "message": "<text the user sees>"}}

The codes are the contract: the web client maps on `code`, and the message is shown as is.
Changing a code is a breaking change. Add a code instead of renaming one. The full table is in
docs/v2/ERROR_CODES.md; tests/test_auth_error_contract.py checks it.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException

# Family sign-in (8-digit code). Unknown, used and expired codes share one code on purpose:
# a separate "expired" code would tell an attacker that a code once existed.
INVALID_CODE = "INVALID_CODE"

# Guest sign-in (6-digit PIN).
GUEST_DISABLED = "GUEST_DISABLED"
WRONG_PIN = "WRONG_PIN"
GUEST_ENDED = "GUEST_ENDED"

# Rate limiting (also carries retry_after_seconds).
RATE_LIMITED = "RATE_LIMITED"

# Server availability.
SERVICE_UNAVAILABLE = "SERVICE_UNAVAILABLE"

# Tokens and sessions.
TOKEN_MISSING = "TOKEN_MISSING"
TOKEN_INVALID = "TOKEN_INVALID"
REFRESH_INVALID = "REFRESH_INVALID"
SESSION_REVOKED = "SESSION_REVOKED"
STREAM_TOKEN_INVALID = "STREAM_TOKEN_INVALID"

# Permissions.
ADMIN_REQUIRED = "ADMIN_REQUIRED"

# Request body rejected by validation (422). `fields` lists what failed, never the value.
VALIDATION_FAILED = "VALIDATION_FAILED"

# Playback device limit (409; carries its active list). Defined in routers/playback.py.
DEVICE_LIMIT = "DEVICE_LIMIT"


def api_error(
    status_code: int,
    code: str,
    message: str,
    *,
    headers: dict[str, str] | None = None,
    **extra: Any,
) -> HTTPException:
    """Build the one documented error shape. `extra` adds fields such as retry_after_seconds."""
    return HTTPException(
        status_code=status_code,
        detail={"code": code, "message": message, **extra},
        headers=headers,
    )

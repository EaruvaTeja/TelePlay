"""Overall time budget for /api/auth/* requests (U1.1.6).

A request that runs past AUTH_REQUEST_TIMEOUT_SECONDS is cancelled and answered with
503 SERVICE_UNAVAILABLE in the documented error shape (docs/v2/ERROR_CODES.md). The internal
reason is logged server-side and never sent to the client.
"""

from __future__ import annotations

import asyncio
import json
import logging

from .config import get_settings
from .errors import SERVICE_UNAVAILABLE

logger = logging.getLogger("hearth.auth")

AUTH_PREFIX = "/api/auth/"
MESSAGE = "Service is temporarily unavailable. Please try again in a moment."


class AuthRequestBudget:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope.get("path", "").startswith(AUTH_PREFIX):
            await self.app(scope, receive, send)
            return

        budget = get_settings().auth_request_timeout_seconds
        started = False

        async def tracking_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        timer = asyncio.timeout(budget)
        try:
            async with timer:
                await self.app(scope, receive, tracking_send)
        except TimeoutError:
            # Only this budget's own expiry is a "busy" answer. Other TimeoutErrors (for example a
            # database connect timeout, or the pool's DB_BUSY) must reach their own handlers.
            if not timer.expired():
                raise
            logger.warning("auth request %s exceeded its %ss budget", scope.get("path"), budget)
            if started:
                # Headers already sent: the connection is closed without a body.
                return
            body = json.dumps({"detail": {"code": SERVICE_UNAVAILABLE, "message": MESSAGE}}).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 503,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(body)).encode()),
                        (b"cache-control", b"no-store"),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})

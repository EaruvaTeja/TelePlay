"""Refuse request bodies over a size limit before FastAPI buffers them.

Every route in this API takes small JSON bodies (or none). Without a limit, an unauthenticated client can
send hundreds of megabytes to a public route, and the whole body is buffered in memory before validation
(the production VPS has a 400 MB memory limit). The limit applies to the declared Content-Length and to the
bytes actually received, so a chunked body without a length is refused too.
"""

import json

DEFAULT_MAX_BODY_BYTES = 1024 * 1024  # 1 MiB: far above any JSON body this API accepts


class _BodyTooLarge(Exception):
    pass


class BodyLimitMiddleware:
    """ASGI middleware: answers 413 when a request body is larger than `max_bytes`."""

    def __init__(self, app, max_bytes: int = DEFAULT_MAX_BODY_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        declared = dict(scope.get("headers") or []).get(b"content-length")
        if declared is not None:
            try:
                too_large = int(declared) > self.max_bytes
            except ValueError:
                too_large = True
            if too_large:
                await self._reject(send)
                return

        received = 0
        response_started = False

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    raise _BodyTooLarge()
            return message

        async def tracking_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracking_send)
        except _BodyTooLarge:
            if response_started:
                raise
            await self._reject(send)

    async def _reject(self, send) -> None:
        body = json.dumps({"detail": {"code": "BODY_TOO_LARGE", "message": "Request body is too large."}}).encode()
        await send({
            "type": "http.response.start",
            "status": 413,
            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
        })
        await send({"type": "http.response.body", "body": body})

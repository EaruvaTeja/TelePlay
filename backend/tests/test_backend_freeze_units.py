"""Unit checks for the backend freeze fixes (28-12-2026): body limit, log redaction, IPv6 buckets,
subtitle decoding. Pure functions and ASGI calls only; no database or Telegram needed."""

import asyncio
import logging

from app.body_limit import BodyLimitMiddleware
from app.ratelimit import _ip_bucket
from app.routers.files import _decode_subtitle_text


def _run_asgi(app, chunks, content_length=None):
    headers = []
    if content_length is not None:
        headers.append((b"content-length", str(content_length).encode()))
    scope = {"type": "http", "headers": headers}
    pending = list(chunks)
    sent = []

    async def receive():
        if pending:
            body = pending.pop(0)
            return {"type": "http.request", "body": body, "more_body": bool(pending)}
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    asyncio.run(app(scope, receive, send))
    status = next((m["status"] for m in sent if m["type"] == "http.response.start"), None)
    return status


async def _echo_app(scope, receive, send):
    while True:
        message = await receive()
        if not message.get("more_body"):
            break
    await send({"type": "http.response.start", "status": 200, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})


def test_declared_oversize_body_is_rejected_before_reading():
    app = BodyLimitMiddleware(_echo_app, max_bytes=10)
    assert _run_asgi(app, [b"x"], content_length=11) == 413


def test_declared_small_body_passes():
    app = BodyLimitMiddleware(_echo_app, max_bytes=10)
    assert _run_asgi(app, [b"12345"], content_length=5) == 200


def test_streamed_oversize_body_without_content_length_is_rejected():
    app = BodyLimitMiddleware(_echo_app, max_bytes=10)
    assert _run_asgi(app, [b"123456", b"789012"]) == 413


def test_non_http_scope_is_passed_through():
    seen = {}

    async def app(scope, receive, send):
        seen["type"] = scope["type"]

    middleware = BodyLimitMiddleware(app, max_bytes=1)

    async def receive():
        return {"type": "lifespan.startup"}

    async def send(message):
        pass

    asyncio.run(middleware({"type": "lifespan", "headers": []}, receive, send))
    assert seen["type"] == "lifespan"


def test_stream_token_is_redacted_in_access_log_args():
    from app.main import _RedactStreamTokens

    record = logging.LogRecord("uvicorn.access", logging.INFO, __file__, 1, "%s", (), None)
    record.args = ('GET /api/stream/1?t=abc.def.ghi&x=1 HTTP/1.1',)
    _RedactStreamTokens().filter(record)
    assert "abc.def.ghi" not in record.args[0]
    assert "t=<redacted>&x=1" in record.args[0]


def test_ipv6_addresses_in_one_slash_64_share_a_bucket():
    assert _ip_bucket("2001:db8:1:2::1") == _ip_bucket("2001:db8:1:2:ffff::9")
    assert _ip_bucket("2001:db8:1:2::1") != _ip_bucket("2001:db8:1:3::1")


def test_ipv4_bucket_is_the_address_itself():
    assert _ip_bucket("203.0.113.7") == "203.0.113.7"


def test_subtitle_decode_accepts_utf8_with_bom():
    assert _decode_subtitle_text("héllo".encode("utf-8-sig")) == "héllo"


def test_subtitle_decode_falls_back_to_cp1252_not_replacement_chars():
    raw = "café".encode("cp1252")  # 0xE9 is invalid UTF-8
    decoded = _decode_subtitle_text(raw)
    assert decoded == "café"
    assert "\ufffd" not in decoded

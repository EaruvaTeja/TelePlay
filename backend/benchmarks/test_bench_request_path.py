"""Benchmarks for the per-request work of the media endpoint.

A TV browser sends many range requests per video. Each one verifies the signed
stream token, heartbeats the playback slot, parses the Range header and builds
response headers; requests for the file head are served from the byte cache.
Login attempts go through the in-memory rate limiter.
"""
from starlette.requests import Request

from app import ratelimit
from app.config import get_settings
from app.auth import create_stream_token, hash_pin, verify_pin, verify_stream_token
from app.byte_cache import cache_head
from app.playback import PlaybackLimiter
from app.routers.streaming import FileMeta, _headers, _try_cache_hit, parse_range_header

FILE_SIZE = 3 * 1024**3
RANGE_HEADERS = [
    None,
    "bytes=0-",
    "bytes=0-1",
    "bytes=1048576-",
    "bytes=1048576-17825791",
    "bytes=-500",
    "bytes=3221225000-",
    "bytes=abc",
    " bytes=200-100 ",
    "bytes=-0",
]
HEAD_BENCH_BYTES = 256 * 1024  # fixed head workload, see test_bench_streaming.py
META = FileMeta(
    id=42,
    size=FILE_SIZE,
    mime="video/mp4",
    name="Family Holiday 2024 — Episode 1 (1080p).mp4",
    message_id=4242,
    thumb_unique=None,
)


def test_parse_range_header(benchmark):
    def run():
        return [parse_range_header(h, FILE_SIZE) for h in RANGE_HEADERS]

    results = benchmark(run)
    assert results[0] == (0, FILE_SIZE - 1, 200)


def test_response_headers(benchmark):
    def run():
        return [
            _headers(META, 0, FILE_SIZE - 1, 200, 0),
            _headers(META, 1048576, 17825791, 206, 0),
            _headers(META, 0, FILE_SIZE - 1, 200, 1),
        ]

    headers = benchmark(run)
    assert headers[1]["Content-Range"] == f"bytes 1048576-17825791/{FILE_SIZE}"


def test_head_cache_hit(benchmark):
    cache_head(META.id, b"\x01" * HEAD_BENCH_BYTES)

    def run():
        return [
            _try_cache_hit(META.id, "bytes=0-", META),
            _try_cache_hit(META.id, "bytes=0-65535", META),
        ]

    responses = benchmark(run)
    assert all(r is not None and r.status_code == 206 for r in responses)


def test_stream_token_verify(benchmark):
    token = create_stream_token(META.id, "tv-device-0001", "admin", "Living room TV", uid=1, ver=0)

    claims = benchmark(verify_stream_token, token, META.id)
    assert claims["fid"] == META.id


def test_stream_token_create(benchmark):
    token = benchmark(
        create_stream_token, META.id, "tv-device-0001", "guest", "Guest phone", gv=3, uid=2
    )
    assert token


def test_playback_start_and_heartbeat(benchmark):
    # Ten devices compete for two slots, as on a busy evening.
    devices = [f"device-{i:04d}" for i in range(10)]

    def run():
        limiter = PlaybackLimiter(max_devices=2)
        accepted = 0
        for i, dev in enumerate(devices):
            ok, _ = limiter.start(dev, "TV", "admin", META.id, owner_id=i % 3, issued_at=0.0)
            accepted += ok
        for _ in range(20):
            for i, dev in enumerate(devices[:2]):
                limiter.heartbeat(dev, META.id, owner_id=i % 3, issued_at=0.0)
        return accepted

    assert benchmark(run) == 2


def _request(peer: str, device: str, forwarded: str | None = None) -> Request:
    headers = [(b"x-device-id", device.encode())]
    if forwarded:
        headers.append((b"x-forwarded-for", forwarded.encode()))
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/auth/login",
            "headers": headers,
            "client": (peer, 50000),
            "query_string": b"",
        }
    )


def test_login_rate_limit(benchmark):
    # Realistic mix that hits BOTH limiter branches (allowed and denied):
    #  - one attacker IP inventing a new device per attempt: capped by the IP window;
    #  - one household TV retrying from one device: capped by the device window.
    attacker = [_request("127.0.0.1", f"device-{i:04d}", forwarded="203.0.113.9") for i in range(40)]
    household = [_request("127.0.0.1", "tv-living-room", forwarded="198.51.100.7") for _ in range(10)]
    requests = attacker + household

    # Expected allowed count, derived from the configured limits (not hard-coded).
    settings = get_settings()
    ip_limit = max(settings.login_attempt_limit * 4, 20)
    expected = min(len(attacker), ip_limit) + min(len(household), settings.login_attempt_limit)

    def run():
        ratelimit.reset_all()
        return sum(ratelimit.consume("login", req).allowed for req in requests)

    assert benchmark(run) == expected


def test_guest_pin_verify(benchmark):
    stored = hash_pin("482913")

    def run():
        return verify_pin("482913", stored), verify_pin("000000", stored)

    assert benchmark(run) == (True, False)

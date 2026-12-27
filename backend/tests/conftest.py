"""Offline test environment — set BEFORE any app module is imported.
SQLite + dummy Telegram values so tests need no network, no Neon, no bot.
"""
import pytest
import os

os.environ.setdefault("TELEGRAM_API_ID", "12345")
os.environ.setdefault("TELEGRAM_API_HASH", "test-api-hash")
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "123456:TEST-TOKEN")
os.environ.setdefault("TELEGRAM_STORAGE_CHANNEL_ID", "-1001234567890")
os.environ.setdefault("DATABASE_URL", "sqlite:///./data/test.db")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-" + "x" * 40)
os.environ.setdefault("AUTH_USERS", "123456789")
# TEST-ONLY: config.py rejects sqlite DATABASE_URL unless this is set.
os.environ.setdefault("HEARTH_ALLOW_SQLITE", "1")


@pytest.fixture(autouse=True)
def _fresh_stream_response_gate():
    """Each test gets its own open-response gate: a test that starts a stream and does not read the
    body would otherwise leave a slot taken for every later test in the process."""
    import asyncio as _asyncio

    from app.routers import streaming as _streaming
    from app.config import get_settings as _get_settings

    original = _streaming._stream_responses
    _streaming._stream_responses = _asyncio.Semaphore(_get_settings().stream_responses_max)
    try:
        yield
    finally:
        _streaming._stream_responses = original

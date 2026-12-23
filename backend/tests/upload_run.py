"""Test helper: run one upload through the ordered upload queue and wait until it is saved.

Uploads are processed by a background worker (app/upload_queue.py). Tests that check the
database after a single upload call this helper inside the same event loop, so the worker
finishes before the loop closes. The settle window is removed for tests.

The bot module is looked up at call time: fixtures re-import app.bot per test (to bind a
fresh database engine), so a module object captured at import would be stale.
"""
import asyncio
import sys


def _bot():
    import app.bot  # noqa: F401  (ensures the module is loaded)
    return sys.modules["app.bot"]


async def handle_and_drain(message, client=None, bot_module=None):
    bot = bot_module or _bot()
    bot.upload_queue._settle = 0.0
    await bot.handle_file(client, message)
    await bot.upload_queue.drain()


def run_upload(message, client=None, *, bot_module=None):
    """Run one upload. Pass bot_module when the test holds its own app.bot reference."""
    return asyncio.run(handle_and_drain(message, client, bot_module))

"""Benchmarks for the media byte pump (app.streaming.stream_file).

Every video play and seek goes through stream_file: it pulls 1 MiB parts from
Telegram through a bounded queue, trims them to the requested byte range and
yields them to the HTTP response. A fake client serves the parts from memory,
so these benchmarks measure only Hearth's own code, not the network.
"""
import asyncio

import pytest

from app import streaming
from app.routers.streaming import MAX_WINDOW

CHUNK = streaming.CHUNK_SIZE
FILE_SIZE = 64 * CHUNK
# Fixed head workload. Not tied to the production cache constant, because production
# may change it (PR #82 did), and this benchmark must keep measuring the same work.
HEAD_BENCH_BYTES = 256 * 1024
_PART = b"\x00" * CHUNK


class MemoryClient:
    """Stands in for a Pyrogram client: yields 1 MiB parts from `offset` on."""

    session = None

    def stream_media(self, message, offset):
        async def parts():
            for _ in range(offset, FILE_SIZE // CHUNK):
                yield _PART

        return parts()


CTX = [(0, MemoryClient(), object())]


@pytest.fixture(scope="module")
def loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


def _pump(loop, start: int, end: int) -> int:
    async def drain() -> int:
        total = 0
        async for part in streaming.stream_file(CTX, start, end):
            total += len(part)
        return total

    return loop.run_until_complete(drain())


@pytest.mark.parametrize(
    "start,end",
    [
        pytest.param(0, HEAD_BENCH_BYTES - 1, id="head_256k"),
        pytest.param(0, MAX_WINDOW - 1, id="window_16m_aligned"),
        # Seek into the middle of a part: first part is sliced, last is cut.
        pytest.param(5 * CHUNK + 12345, 5 * CHUNK + 12345 + MAX_WINDOW - 1, id="window_16m_seek"),
    ],
)
def test_stream_file(benchmark, loop, start, end):
    total = benchmark(_pump, loop, start, end)
    assert total == end - start + 1

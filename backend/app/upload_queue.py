"""
backend/app/upload_queue.py — ordered upload worker.

Why: Pyrogram runs each incoming message in its own task. When the owner forwards
ten videos at once, the handlers race: each one forwards to the storage channel and
writes its database row whenever it finishes, so the library order is random.

What this does:
  * Each upload is queued with a sort key (date, chat, message id), so a burst is
    processed in the order Telegram sent it.
  * A single worker takes one item at a time. Before it takes the next item it waits
    for a quiet interval to sort a burst, capped at twice that interval from the
    oldest pending arrival so new arrivals cannot stall the worker indefinitely.
  * A failing item is logged and the queue moves on. Waiting is allowed (the server may
    take a minute to wake); the queue never drops an item.

Limit: the queue is in memory. Items not yet processed are lost if the process
restarts; the owner forwards them again (the same as before this change).
"""

from __future__ import annotations

import asyncio
import heapq
import itertools
import logging
import time
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger(__name__)

SETTLE_SECONDS = 1.0
MAX_SETTLE_INTERVALS = 2


@dataclass(order=True)
class _Item:
    sort_key: tuple
    seq: int
    payload: Any = field(compare=False)


class UploadQueue:
    def __init__(
        self,
        process: Callable[[Any], Awaitable[None]],
        *,
        settle_seconds: float = SETTLE_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._process = process
        self._settle = settle_seconds
        self._clock = clock
        self._heap: list[_Item] = []
        self._arrivals: OrderedDict[int, float] = OrderedDict()
        self._seq = itertools.count()
        self._last_arrival = 0.0
        self._task: asyncio.Task | None = None
        self._active = False  # an item is being processed right now

    def pending(self) -> int:
        """Items waiting, plus the one being processed now."""
        return len(self._heap) + (1 if self._active else 0)

    def submit(self, sort_key: tuple, payload: Any) -> int:
        """Queue an item. Returns how many items were already waiting."""
        ahead = self.pending()
        seq = next(self._seq)
        heapq.heappush(self._heap, _Item(sort_key, seq, payload))
        self._last_arrival = self._clock()
        self._arrivals[seq] = self._last_arrival
        self._ensure_worker()
        return ahead

    async def drain(self) -> None:
        """Wait until every queued item has been processed (used by tests and shutdown)."""
        while self._heap or self._active:
            self._ensure_worker()
            await asyncio.sleep(0.005)

    def _ensure_worker(self) -> None:
        loop = asyncio.get_running_loop()
        # A worker left behind on a closed loop never finishes, so check its loop too.
        if self._task is None or self._task.done() or self._task.get_loop() is not loop:
            if self._task is not None and not self._task.done():
                # The old worker died with its loop mid-item: its finally never ran.
                self._active = False
            self._task = loop.create_task(self._run(), name="upload_queue")

    async def _run(self) -> None:
        while self._heap:
            while True:
                # Arrival order differs from the heap's Telegram message order.
                oldest_arrival = next(iter(self._arrivals.values()))
                deadline = min(
                    self._last_arrival + self._settle,
                    oldest_arrival + self._settle * MAX_SETTLE_INTERVALS,
                )
                remaining = deadline - self._clock()
                if remaining <= 0:
                    break
                await asyncio.sleep(remaining)
            item = heapq.heappop(self._heap)
            del self._arrivals[item.seq]
            self._active = True
            try:
                await self._process(item.payload)
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 — one bad item must not stop the queue
                logger.exception("upload queue: item failed; continuing with the next one")
            finally:
                self._active = False

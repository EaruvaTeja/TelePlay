"""Small in-memory cache of converted subtitle text (WebVTT).

A subtitle track is a few kilobytes, but each request used to download it from Telegram again. This cache keeps
the converted text for a bounded number of tracks and bytes, so repeated opens of a file cost no Telegram call.

Keys are (subtitle row id, storage-channel message id): a row that is replaced or re-stored gets a new message id
and therefore never serves stale text. The cache is per process and is lost on restart, which is harmless.
"""

from __future__ import annotations

import threading
from collections import OrderedDict

MAX_ENTRIES = 256
MAX_TOTAL_CHARS = 8 * 1024 * 1024  # text characters; subtitle files are at most 1 MiB each (subtitles.py)


class SubtitleTextCache:
    def __init__(self, max_entries: int = MAX_ENTRIES, max_chars: int = MAX_TOTAL_CHARS) -> None:
        self._max_entries = max_entries
        self._max_chars = max_chars
        self._items: OrderedDict[tuple[int, int], str] = OrderedDict()
        self._chars = 0
        self._lock = threading.Lock()

    def get(self, key: tuple[int, int]) -> str | None:
        with self._lock:
            text = self._items.get(key)
            if text is not None:
                self._items.move_to_end(key)
            return text

    def put(self, key: tuple[int, int], text: str) -> None:
        if len(text) > self._max_chars:
            return  # larger than the whole cache: never cached
        with self._lock:
            old = self._items.pop(key, None)
            if old is not None:
                self._chars -= len(old)
            self._items[key] = text
            self._chars += len(text)
            while self._items and (len(self._items) > self._max_entries or self._chars > self._max_chars):
                _, dropped = self._items.popitem(last=False)
                self._chars -= len(dropped)

    def __len__(self) -> int:
        with self._lock:
            return len(self._items)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
            self._chars = 0


subtitle_text_cache = SubtitleTextCache()

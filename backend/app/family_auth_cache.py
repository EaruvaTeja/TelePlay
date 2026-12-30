"""Short-lived memory of a family token's database check (user row, auth version, membership).

The stream route used to make those database queries on every request (about 2 s each on the VPS, V2.2 logs).
A check that passed is remembered for TTL_S. The server clears a user's entries itself when it revokes them
(logout-all, membership removal), so in-process revocations are immediate. A change made directly in the
database takes effect within TTL_S. Device kicks are not in this cache: they are checked in memory on every
request.
"""

from __future__ import annotations

import time

TTL_S = 30.0
MAX_ENTRIES = 512

_expiry: dict[tuple[int, int], float] = {}  # (user id, token version) -> monotonic expiry
_generation = 0


def generation() -> int:
    """Detect invalidations while a streaming request awaits its database check."""
    return _generation


def is_fresh(uid: int, ver: int) -> bool:
    return _expiry.get((uid, ver), 0.0) > time.monotonic()


def remember(uid: int, ver: int) -> None:
    _expiry[(uid, ver)] = time.monotonic() + TTL_S
    while len(_expiry) > MAX_ENTRIES:
        _expiry.pop(next(iter(_expiry)))


def forget_user(uid: int) -> None:
    """Drop every remembered check for one account (called when the server revokes that account)."""
    global _generation
    _generation += 1
    for key in [k for k in _expiry if k[0] == uid]:
        _expiry.pop(key, None)


def clear() -> None:
    global _generation
    _generation += 1
    _expiry.clear()

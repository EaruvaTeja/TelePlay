"""Bounded in-memory cache of converted subtitle text."""

from app.subtitle_cache import SubtitleTextCache


def test_least_recently_used_entry_is_evicted_first():
    cache = SubtitleTextCache(max_entries=2, max_chars=1000)
    cache.put((1, 1), "a")
    cache.put((2, 2), "b")
    assert cache.get((1, 1)) == "a"  # touch: (2, 2) is now the oldest
    cache.put((3, 3), "c")
    assert cache.get((2, 2)) is None
    assert cache.get((1, 1)) == "a" and cache.get((3, 3)) == "c"


def test_total_characters_are_bounded():
    cache = SubtitleTextCache(max_entries=10, max_chars=10)
    cache.put((1, 1), "x" * 6)
    cache.put((2, 2), "y" * 6)  # 12 > 10: the older entry goes
    assert cache.get((1, 1)) is None
    assert cache.get((2, 2)) == "y" * 6


def test_text_larger_than_the_whole_cache_is_not_stored():
    cache = SubtitleTextCache(max_entries=10, max_chars=10)
    cache.put((1, 1), "z" * 11)
    assert len(cache) == 0


def test_replacing_a_key_updates_the_size_accounting():
    cache = SubtitleTextCache(max_entries=10, max_chars=10)
    cache.put((1, 1), "x" * 8)
    cache.put((1, 1), "x" * 4)
    cache.put((2, 2), "y" * 6)  # 4 + 6 = 10: both fit
    assert cache.get((1, 1)) == "x" * 4 and cache.get((2, 2)) == "y" * 6

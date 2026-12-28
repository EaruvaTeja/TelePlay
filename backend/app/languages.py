"""Language tags: identity, menu names and the sidecar suffixes accepted, in one table.

Each group lists the codes that name one language (ISO 639-1 and 639-2, bibliographic and terminology
forms). The first code is the canonical one. Two tags are the same language when their canonical codes
match, so "nl" (sidecar) and "nld" (embedded) are one track. Unknown tags are their own identity and
are shown as the tag itself. Keep this table in step with web/src/lib/audioTracks.ts.
"""

_LANGUAGE_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("English", ("en", "eng")),
    ("Hindi", ("hi", "hin")),
    ("Telugu", ("te", "tel")),
    ("Tamil", ("ta", "tam")),
    ("Malayalam", ("ml", "mal")),
    ("Kannada", ("kn", "kan")),
    ("Bengali", ("bn", "ben")),
    ("Marathi", ("mr", "mar")),
    ("Gujarati", ("gu", "guj")),
    ("Punjabi", ("pa", "pan")),
    ("Urdu", ("ur", "urd")),
    ("Spanish", ("es", "spa")),
    ("French", ("fr", "fra", "fre")),
    ("German", ("de", "deu", "ger")),
    ("Italian", ("it", "ita")),
    ("Portuguese", ("pt", "por")),
    ("Russian", ("ru", "rus")),
    ("Japanese", ("ja", "jpn")),
    ("Korean", ("ko", "kor")),
    ("Chinese", ("zh", "zho", "chi")),
    ("Arabic", ("ar", "ara")),
    ("Turkish", ("tr", "tur")),
    ("Indonesian", ("id", "ind")),
    ("Thai", ("th", "tha")),
    ("Vietnamese", ("vi", "vie")),
    ("Dutch", ("nl", "nld", "dut")),
    ("Swedish", ("sv", "swe")),
    ("Polish", ("pl", "pol")),
    ("Persian", ("fa", "fas", "per")),
    ("Hebrew", ("he", "heb")),
    ("Greek", ("el", "ell", "gre")),
)

# Every accepted tag -> its canonical code (the group's first code).
_CANONICAL: dict[str, str] = {code: group[0] for _, group in _LANGUAGE_GROUPS for code in group}

# Menu name for each accepted tag, e.g. "hin" -> "Hindi".
LANGUAGE_NAMES: dict[str, str] = {code: name for name, group in _LANGUAGE_GROUPS for code in group}

# Tags accepted as a trailing name part of a sidecar ("Movie.en.srt"). Derived from the table above.
LANGUAGE_SUFFIXES: frozenset[str] = frozenset(_CANONICAL)

# Full names as they appear in a sidecar name ("Movie.English.srt") -> canonical code.
_CANONICAL_BY_NAME: dict[str, str] = {name.lower(): group[0] for name, group in _LANGUAGE_GROUPS}

# Longest tag the subtitle table stores (FileSubtitle.language is String(35)). Longer tags are dropped, not truncated.
MAX_LANGUAGE_TAG_LENGTH = 35


def canonical_from_name(name: str | None) -> str | None:
    """'English' -> 'en', 'hindi' -> 'hi'. None when the name is not a known language name."""
    if not name:
        return None
    return _CANONICAL_BY_NAME.get(name.strip().lower())


def canonical_language(tag: str | None) -> str | None:
    """The identity of a language tag: 'nld' and 'nl' both give 'nl'. None stays None; unknown tags are kept."""
    if not tag:
        return None
    return _CANONICAL.get(tag, tag)


def language_menu_name(language: str | None) -> str | None:
    """'hin' -> 'Hindi'. A tag with no known name is returned unchanged; None stays None."""
    if not language:
        return None
    return LANGUAGE_NAMES.get(language, language)

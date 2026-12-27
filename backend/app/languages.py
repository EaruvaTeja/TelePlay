"""Language tags and their menu names, shared by audio tracks, subtitles and their duplicate rule.

Unknown tags are shown as the tag itself. Keep this table in step with LANGUAGE_NAMES in
web/src/lib/audioTracks.ts.
"""

# Menu names for language tags that carry no title. Unknown tags are shown as the tag itself.
LANGUAGE_NAMES = {
    "en": "English", "eng": "English",
    "hi": "Hindi", "hin": "Hindi",
    "te": "Telugu", "tel": "Telugu",
    "ta": "Tamil", "tam": "Tamil",
    "ml": "Malayalam", "mal": "Malayalam",
    "kn": "Kannada", "kan": "Kannada",
    "bn": "Bengali", "ben": "Bengali",
    "mr": "Marathi", "mar": "Marathi",
    "ur": "Urdu", "urd": "Urdu",
    "es": "Spanish", "spa": "Spanish",
    "fr": "French", "fra": "French", "fre": "French",
    "de": "German", "deu": "German", "ger": "German",
    "it": "Italian", "ita": "Italian",
    "pt": "Portuguese", "por": "Portuguese",
    "ru": "Russian", "rus": "Russian",
    "ja": "Japanese", "jpn": "Japanese",
    "ko": "Korean", "kor": "Korean",
    "zh": "Chinese", "zho": "Chinese", "chi": "Chinese",
    "ar": "Arabic", "ara": "Arabic",
}


def language_menu_name(language: str | None) -> str | None:
    """'hin' -> 'Hindi'. A tag with no known name is returned unchanged; None stays None."""
    if not language:
        return None
    return LANGUAGE_NAMES.get(language, language)

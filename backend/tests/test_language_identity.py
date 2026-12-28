"""One language table for names, identity and sidecar suffixes (27-12-2026 review).

A sidecar "Movie.nl.srt" and an embedded track tagged "nld" are the same language: the sidecar must hide
the embedded copy. Every suffix a sidecar may carry must also have a menu name.
"""
from app.languages import LANGUAGE_SUFFIXES, canonical_language, language_menu_name
from app.models import FileSubtitle
from app.subtitles import _same_language, listing_subtitle_rows


def _row(source, label, language, rid):
    return FileSubtitle(id=rid, file_id=1, source=source, label=label, language=language,
                        format="vtt", kind="subtitle", position=rid, channel_message_id=rid, extra={})


def test_two_letter_and_three_letter_codes_are_one_language():
    assert _same_language("nl", "nld")
    assert _same_language("en", "eng")
    assert _same_language("pa", "pan")
    assert canonical_language("dut") == "nl"


def test_different_languages_and_missing_tags_never_match():
    assert not _same_language("hi", "te")
    assert not _same_language(None, None)
    assert not _same_language("", "")
    assert not _same_language(None, "en")


def test_every_suffix_has_a_menu_name_and_unknown_tags_stay_as_they_are():
    for code in LANGUAGE_SUFFIXES:
        assert language_menu_name(code) != code, code  # a readable name, not the bare tag
    assert language_menu_name("nl") == "Dutch"
    assert language_menu_name("gu") == "Gujarati"
    assert language_menu_name("xyz") == "xyz"
    assert language_menu_name(None) is None


def test_a_dutch_sidecar_hides_the_embedded_dutch_track_with_a_different_code():
    rows = [_row("sidecar", "nl", "nl", 1), _row("embedded", "nl", "nld", 2)]
    assert [r.id for r in listing_subtitle_rows(rows)] == [1]


def test_same_label_with_a_different_language_is_kept():
    rows = [_row("sidecar", "English", "en", 1), _row("embedded", "English", "hi", 2)]
    assert [r.id for r in listing_subtitle_rows(rows)] == [1, 2]


def test_a_full_language_name_in_a_sidecar_name_is_the_same_language_as_its_code():
    from app.subtitles import derive_label
    label, language = derive_label("Movie.English.srt", "Movie.mkv")
    assert (label.lower(), language) == ("english", "en")  # sidecar names are case-folded
    rows = [_row("sidecar", label, language, 1), _row("embedded", "English", "eng", 2)]
    assert [r.id for r in listing_subtitle_rows(rows)] == [1]


def test_an_over_long_language_tag_is_treated_as_missing_and_the_track_is_kept():
    from app.media_probe import parse_text_subtitles
    long_tag = "x" * 40
    data = {"streams": [{"codec_type": "subtitle", "codec_name": "subrip",
                         "tags": {"language": long_tag}}]}
    tracks = parse_text_subtitles(data)
    assert len(tracks) == 1
    assert tracks[0]["language"] is None
    assert tracks[0]["label"] == "Subtitle 1"

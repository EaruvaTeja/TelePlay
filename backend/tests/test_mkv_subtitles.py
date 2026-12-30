"""Pure-Python Matroska subtitle reader: synthetic files built here, fed in small pieces."""

import asyncio

import pytest

from app import mkv_subtitles
from app.mkv_subtitles import MatroskaError, SubtitleBudgetExceeded, read_subrip_tracks


def _id(value: int) -> bytes:
    return value.to_bytes((value.bit_length() + 7) // 8, "big")


def _size(n: int) -> bytes:
    return b"\x01" + n.to_bytes(7, "big")  # always the 8-byte form


def _el(eid: int, payload: bytes) -> bytes:
    return _id(eid) + _size(len(payload)) + payload


def _uint(n: int) -> bytes:
    return n.to_bytes(max(1, (n.bit_length() + 7) // 8), "big")


def _block(track: int, rel_ms: int, payload: bytes, flags: int = 0x80) -> bytes:
    return bytes([0x80 | track]) + rel_ms.to_bytes(2, "big", signed=True) + bytes([flags]) + payload


def _track(number: int, ttype: int, codec: str) -> bytes:
    return _el(0xAE, _el(0xD7, _uint(number)) + _el(0x83, _uint(ttype)) + _el(0x86, codec.encode()))


def _matroska(clusters: list[bytes], subtitle_codec: str = "S_TEXT/UTF8") -> bytes:
    tracks = _el(0x1654AE6B, _track(1, 1, "V_MPEG4/ISO/AVC") + _track(2, 2, "A_AAC")
                 + _track(3, 17, "S_TEXT/UTF8") + _track(4, 17, subtitle_codec))
    info = _el(0x1549A966, _el(0x2AD7B1, _uint(1_000_000)))  # 1 ms per tick
    segment_body = info + tracks + b"".join(clusters)
    return _el(0x1A45DFA3, _el(0x4282, b"matroska")) + _el(0x18538067, segment_body)


def _pieces(data: bytes, step: int):
    async def gen():
        for i in range(0, len(data), step):
            yield data[i:i + step]
    return gen()


def _read(data: bytes, ordinals, step: int = 7, *, max_output_bytes: int = 1024 * 1024):
    result = asyncio.run(read_subrip_tracks(_pieces(data, step), ordinals, max_output_bytes=max_output_bytes))
    return {ordinal: vtt.decode() for ordinal, vtt in result.items()}


def _sample_file() -> bytes:
    video_payload = b"VIDEO-FRAME-" * 40  # must be skipped, never read as text
    cluster1 = _el(0x1F43B675,
                   _el(0xE7, _uint(0))
                   + _el(0xA3, _block(1, 0, video_payload))
                   + _el(0xA3, _block(3, 1000, b"Hello"))
                   + _el(0xA3, _block(2, 1500, b"audio-bytes")))
    group = _el(0xA0, _el(0xA1, _block(3, 4000, b"Second line")) + _el(0x9B, _uint(2500)))
    cluster2 = _el(0x1F43B675, _el(0xE7, _uint(10_000)) + group)
    return _matroska([cluster1, cluster2])


def test_subrip_track_becomes_webvtt_with_correct_timing():
    out = _read(_sample_file(), [0])
    assert out == {0: (
        "WEBVTT\n\n"
        "00:00:01.000 --> 00:00:14.000\nHello\n\n"
        "00:00:14.000 --> 00:00:16.500\nSecond line\n\n"
    )}


def test_video_and_audio_blocks_are_not_read_as_text():
    out = _read(_sample_file(), [0])
    assert "VIDEO" not in out[0]
    assert "audio" not in out[0]


def test_result_does_not_depend_on_how_the_source_is_split():
    data = _sample_file()
    reference = _read(data, [0], step=len(data))
    for step in (1, 3, 64, 1024):
        assert _read(data, [0], step=step) == reference


def test_text_is_escaped_for_webvtt():
    cluster = _el(0x1F43B675, _el(0xE7, _uint(0)) + _el(0xA3, _block(3, 0, "a < b & c > d".encode())))
    out = _read(_matroska([cluster]), [0])
    assert "a &lt; b &amp; c > d" in out[0]


def test_italic_and_bold_tags_stay_as_webvtt_tags_like_ffmpeg_output():
    text = "<i>Hello</i> <b>there</b> <u>you</u>".encode()
    cluster = _el(0x1F43B675, _el(0xE7, _uint(0)) + _el(0xA3, _block(3, 0, text)))
    out = _read(_matroska([cluster]), [0])
    assert "<i>Hello</i> <b>there</b> <u>you</u>" in out[0]
    assert "&lt;i" not in out[0]


def test_last_cue_without_duration_gets_the_default_length():
    cluster = _el(0x1F43B675, _el(0xE7, _uint(0)) + _el(0xA3, _block(3, 2000, b"Only line")))
    out = _read(_matroska([cluster]), [0])
    assert "00:00:02.000 --> 00:00:06.000" in out[0]


def test_ass_track_is_refused_so_the_caller_can_fall_back_to_ffmpeg():
    cluster = _el(0x1F43B675, _el(0xE7, _uint(0)) + _el(0xA3, _block(4, 0, b"ass line")))
    with pytest.raises(MatroskaError):
        _read(_matroska([cluster], subtitle_codec="S_TEXT/ASS"), [1])


def test_ordinal_beyond_the_subtitle_tracks_is_refused():
    with pytest.raises(MatroskaError):
        _read(_sample_file(), [5])


def test_laced_subtitle_block_is_refused():
    cluster = _el(0x1F43B675, _el(0xE7, _uint(0)) + _el(0xA3, _block(3, 0, b"x", flags=0x82)))
    with pytest.raises(MatroskaError):
        _read(_matroska([cluster]), [0])


def test_non_matroska_input_is_refused():
    with pytest.raises(MatroskaError):
        _read(b"\x00\x00\x00 not a container at all", [0])


def test_truncated_file_is_refused():
    data = _sample_file()
    with pytest.raises(MatroskaError):
        _read(data[: len(data) // 2], [0])


def test_track_with_no_cues_is_left_out():
    cluster = _el(0x1F43B675, _el(0xE7, _uint(0)) + _el(0xA3, _block(1, 0, b"video only")))
    assert _read(_matroska([cluster]), [0]) == {}


def test_retention_budget_is_shared_across_tracks(monkeypatch):
    data = _matroska([_el(0x1F43B675, _el(0xA3, _block(3, 0, b"first")) + _el(0xA3, _block(4, 0, b"other")))])
    monkeypatch.setattr(mkv_subtitles, "MAX_RETAINED_CUE_BYTES", 2 * mkv_subtitles.CUE_OVERHEAD_BYTES + 9)
    assert set(_read(data, [0])) == {0}
    assert set(_read(data, [1])) == {1}
    with pytest.raises(SubtitleBudgetExceeded):
        _read(data, [0, 1])


def test_output_limit_counts_escaped_utf8_and_keeps_other_tracks():
    data = _matroska([_el(0x1F43B675, _el(0xA3, _block(3, 0, "&🌱".encode())) + _el(0xA3, _block(4, 0, b"ok")))])
    expected = "WEBVTT\n\n00:00:00.000 --> 00:00:04.000\n&amp;🌱\n\n"
    size = len(expected.encode())
    assert _read(data, [0, 1], max_output_bytes=size)[0] == expected
    assert set(_read(data, [0, 1], max_output_bytes=size - 1)) == {1}

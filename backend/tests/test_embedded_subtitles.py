"""U3.2.3 — embedded English subtitles (O-50): detection, extraction, storage rules and the listing.

Real ffmpeg runs on small generated Matroska files. Skipped when ffmpeg or ffprobe is missing.
Telegram calls are replaced by fakes; the database is not touched.
"""

import asyncio
import json
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from app import embedded_subtitles as es
from app import media_probe
from app.remux import RemuxLimiter

needs_ffmpeg = pytest.mark.skipif(
    not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="ffmpeg/ffprobe not installed"
)

EN_CUE = "Hello English"
HI_CUE = "Namaste"


def _stream(index, codec, **tags):
    return {"index": index, "codec_type": "subtitle", "codec_name": codec, "tags": tags}


def test_all_text_tracks_keep_their_subtitle_ordinal():
    data = {"streams": [
        {"codec_type": "video", "codec_name": "h264"},
        _stream(2, "subrip", language="hin"),            # ordinal 0: Hindi text
        _stream(3, "subrip", language="eng"),            # ordinal 1: English text
        _stream(4, "hdmv_pgs_subtitle", language="eng"), # ordinal 2: image subtitle, skipped
        _stream(5, "ass", language="eng", title="English (SDH)"),  # ordinal 3
    ]}
    found = media_probe.parse_text_subtitles(data)
    assert [(f["ordinal"], f["codec"], f["label"]) for f in found] == [
        (0, "subrip", "Hindi"),
        (1, "subrip", "English"),
        (3, "ass", "English (SDH)"),
    ]


def test_labels_use_title_then_language_name_and_duplicates_get_track_numbers():
    data = {"streams": [
        _stream(0, "subrip", title="English"),
        _stream(1, "subrip", language="en"),
        _stream(2, "subrip", language="en"),
    ]}
    labels = [f["label"] for f in media_probe.parse_text_subtitles(data)]
    assert labels == ["English (Track 1)", "English (Track 2)", "English (Track 3)"]


def test_unknown_language_tag_is_shown_as_the_tag():
    assert media_probe.language_menu_name("ky") == "ky"
    assert media_probe.language_menu_name(None) is None


def test_undetermined_language_is_kept_with_a_numbered_label():
    data = {"streams": [_stream(0, "subrip", language="und")]}
    assert [f["label"] for f in media_probe.parse_text_subtitles(data)] == ["Subtitle 1"]


def test_only_matroska_is_extracted():
    assert media_probe.is_matroska({"format": {"format_name": "matroska,webm"}})
    assert not media_probe.is_matroska({"format": {"format_name": "mov,mp4,m4a"}})
    assert not media_probe.is_matroska({})


def test_extract_argv_copies_timestamps_and_maps_each_track():
    tracks = [{"ordinal": 1}, {"ordinal": 3}]
    argv = es.build_extract_argv("ffmpeg", tracks, {1: "/w/a.vtt", 3: "/w/b.vtt"})
    assert "-copyts" in argv
    assert argv[argv.index("-i") + 1] == "pipe:0"
    assert argv.count("-map") == 2
    assert "0:s:1" in argv and "0:s:3" in argv
    assert argv[-1] == "/w/b.vtt"
    assert argv[argv.index("-fs") + 1] == str(es.OUTPUT_LIMIT_BYTES)


@pytest.fixture(scope="module")
def sample(tmp_path_factory) -> Path:
    if needs_ffmpeg.args[0]:  # the skipif condition is True when ffmpeg is missing
        pytest.skip("ffmpeg/ffprobe not installed")
    d = tmp_path_factory.mktemp("subs")
    en, hi = d / "en.srt", d / "hi.srt"
    en.write_text("1\n00:00:01,000 --> 00:00:03,000\nHello English\n\n2\n00:00:05,000 --> 00:00:07,000\nSecond cue\n")
    hi.write_text("1\n00:00:02,000 --> 00:00:04,000\nNamaste\n")
    out = d / "src.mkv"
    subprocess.run([
        "ffmpeg", "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=12",
        "-f", "lavfi", "-i", "sine=duration=12",
        "-i", str(en), "-i", str(hi),
        "-map", "0:v", "-map", "1:a", "-map", "2:s", "-map", "3:s",
        "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-c:s", "srt",
        "-metadata:s:s:0", "language=eng", "-metadata:s:s:1", "language=hin",
        "-f", "matroska", str(out),
    ], check=True)
    return out


async def _chunks(path: Path):
    with open(path, "rb") as f:
        while True:
            part = f.read(64 * 1024)
            if not part:
                return
            yield part


@needs_ffmpeg
def test_extraction_writes_only_the_requested_english_track(sample, tmp_path):
    tracks = [{"ordinal": 0, "codec": "subrip", "label": "English", "language": "eng"}]
    outputs = asyncio.run(
        es.extract_embedded_tracks("ffmpeg", _chunks(sample), tracks, tmp_path, sample.stat().st_size)
    )
    assert set(outputs) == {0}
    text = Path(outputs[0]).read_text()
    assert text.startswith("WEBVTT")
    assert EN_CUE in text and HI_CUE not in text
    # -copyts keeps the container time: the first cue stays at 1.000, not shifted by audio priming.
    assert "00:01.000 --> 00:03.000" in text


@needs_ffmpeg
def test_failed_source_read_keeps_nothing(sample, tmp_path):
    async def broken():
        yield b"\x1a\x45\xdf\xa3" + b"\x00" * 1000  # a few bytes, then the stream fails
        raise OSError("telegram read failed")

    tracks = [{"ordinal": 0, "codec": "subrip", "label": "English", "language": "eng"}]
    assert asyncio.run(es.extract_embedded_tracks("ffmpeg", broken(), tracks, tmp_path, 10_000)) == {}


@needs_ffmpeg
def test_garbage_input_keeps_nothing(tmp_path):
    async def garbage():
        yield b"not a media file" * 100

    tracks = [{"ordinal": 0, "codec": "subrip", "label": "English", "language": "eng"}]
    data = b"not a media file" * 100
    assert asyncio.run(es.extract_embedded_tracks("ffmpeg", garbage(), tracks, tmp_path, len(data))) == {}


def test_usable_vtt_needs_a_header_and_a_cue(tmp_path):
    empty = tmp_path / "empty.vtt"
    empty.write_text("WEBVTT\n\n")
    no_header = tmp_path / "nohead.vtt"
    no_header.write_text("00:01.000 --> 00:02.000\nx\n")
    good = tmp_path / "good.vtt"
    good.write_text("WEBVTT\n\n00:01.000 --> 00:02.000\nx\n")
    assert not es._usable_vtt(str(empty))
    assert not es._usable_vtt(str(no_header))
    assert es._usable_vtt(str(good))


@needs_ffmpeg
def test_full_pipeline_stores_every_text_track_once(sample, monkeypatch):
    """Probe result -> extraction -> send to storage -> row. Telegram and the database are fakes."""
    data = json.loads(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(sample)]))
    subtitles = media_probe.parse_text_subtitles(data)
    assert [s["label"] for s in subtitles] == ["English", "Hindi"]

    sent, rows, deleted = [], [], []

    class FakeClient:
        def stream_media(self, message, **_kw):
            return _chunks(sample)

        async def send_document(self, chat_id, document, file_name):
            sent.append((chat_id, Path(document).read_text(), file_name))
            return SimpleNamespace(id=900 + len(sent), document=SimpleNamespace(file_id=f"fid{len(sent)}"))

    async def fake_insert(file_id, **kwargs):
        rows.append((file_id, kwargs))
        return True

    async def fake_delete(message_id):
        deleted.append(message_id)
        return True

    monkeypatch.setattr("app.telegram.tg_client", FakeClient())
    monkeypatch.setattr("app.telegram.delete_from_storage_channel", fake_delete)
    monkeypatch.setattr("app.subtitles.insert_embedded_row", fake_insert)
    monkeypatch.setattr("app.config.get_settings", lambda: SimpleNamespace(telegram_storage_channel_id=-100))
    from app.routers import streaming as streaming_routes
    lim = RemuxLimiter(1)
    monkeypatch.setattr(streaming_routes, "remux_limiter", lim)

    stored = asyncio.run(es.run_embedded_extraction(42, 1234, object(), subtitles))
    assert stored == 2
    assert lim.active == 0  # the shared slot is given back
    assert len(sent) == 2 and all(s[0] == -100 for s in sent)
    assert [s[2] for s in sent] == ["embedded-42-0.vtt", "embedded-42-1.vtt"]
    assert EN_CUE in sent[0][1] and HI_CUE not in sent[0][1]
    assert HI_CUE in sent[1][1] and EN_CUE not in sent[1][1]
    file_id, kwargs = rows[0]
    assert file_id == 42
    assert kwargs["label"] == "English" and kwargs["channel_message_id"] == 901
    assert kwargs["telegram_file_id"] == "fid1"
    assert deleted == []


def test_refused_row_removes_the_storage_copy(monkeypatch, tmp_path):
    vtt = tmp_path / "t.vtt"
    vtt.write_text("WEBVTT\n\n00:01.000 --> 00:02.000\nx\n")
    deleted = []

    class FakeClient:
        async def send_document(self, chat_id, document, file_name):
            return SimpleNamespace(id=7, document=None)

    async def refuse(file_id, **kwargs):
        return False

    async def fake_delete(message_id):
        deleted.append(message_id)
        return True

    monkeypatch.setattr("app.telegram.tg_client", FakeClient())
    monkeypatch.setattr("app.telegram.delete_from_storage_channel", fake_delete)
    monkeypatch.setattr("app.subtitles.insert_embedded_row", refuse)
    monkeypatch.setattr("app.config.get_settings", lambda: SimpleNamespace(telegram_storage_channel_id=-100))
    kept = asyncio.run(es.store_embedded_track(5, {"ordinal": 0, "label": "English", "language": "eng", "codec": "subrip"}, str(vtt)))
    assert kept is False
    assert deleted == [7]


def test_probe_runs_extraction_only_for_matroska_with_text_subtitles(monkeypatch):
    mkv = {"format": {"format_name": "matroska,webm"}, "streams": [_stream(0, "subrip", language="eng")]}
    mp4 = {"format": {"format_name": "mov,mp4"}, "streams": [_stream(0, "mov_text", language="eng")]}
    hindi_only = {"format": {"format_name": "matroska,webm"}, "streams": [_stream(0, "subrip", language="hin")]}
    calls = []

    async def fake_extract(file_row_id, size, message, subtitles):
        calls.append((file_row_id, len(subtitles)))
        return 1

    async def fake_store(file_row_id, tracks):
        return None

    monkeypatch.setattr("app.embedded_subtitles.run_embedded_extraction", fake_extract)
    monkeypatch.setattr(media_probe, "store_audio_tracks", fake_store)

    for data, expect in ((mkv, 1), (mp4, None), (hindi_only, 1)):
        calls.clear()

        async def probe(_m, _s, data=data):
            return data

        monkeypatch.setattr(media_probe, "probe_telegram_json", probe)
        asyncio.run(media_probe.run_media_probe(3, 100, object()))
        assert calls == ([(3, 1)] if expect else [])

    calls.clear()
    monkeypatch.setattr(media_probe, "probe_telegram_json", lambda m, s: _ok(mkv))
    monkeypatch.setattr(media_probe, "get_settings", lambda: SimpleNamespace(embedded_subtitles_enabled=False))
    asyncio.run(media_probe.run_media_probe(3, 100, object()))
    assert calls == []


async def _ok(value):
    return value


def test_listing_hides_an_embedded_track_that_a_sidecar_already_provides():
    # Same track = same label AND same language ('eng' and 'en' are the same language).
    rows = [
        SimpleNamespace(source="embedded", label="English", language="en", position=0, id=1),
        SimpleNamespace(source="sidecar", label="english", language="eng", position=1, id=2),
        SimpleNamespace(source="embedded", label="English (SDH)", language="en", position=2, id=3),
    ]
    kept = [r.id for r in __import__("app.subtitles", fromlist=["x"]).listing_subtitle_rows(rows)]
    assert kept == [2, 3]


def test_background_acquire_gives_up_when_no_slot_frees_up():
    async def run():
        lim = RemuxLimiter(1)
        assert lim.try_acquire()
        waited = await lim.acquire_background(0.2)
        lim.release()
        got = await lim.acquire_background(0.2)
        return waited, got is not None, lim.active

    assert asyncio.run(run()) == (None, True, 1)


@needs_ffmpeg
def test_detection_works_on_a_large_file_read_only_at_head_and_tail(tmp_path):
    """Above 16 MiB the probe reads only the first and last 8 MiB: the subtitle tracks must still be found."""
    en = tmp_path / "en.srt"
    en.write_text("1\n00:00:01,000 --> 00:00:03,000\nHello English\n")
    big = tmp_path / "big.mkv"
    subprocess.run([
        "ffmpeg", "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=25:duration=60",
        "-f", "lavfi", "-i", "sine=duration=60",
        "-i", str(en),
        "-map", "0:v", "-map", "1:a", "-map", "2:s",
        "-c:v", "libx264", "-b:v", "4M", "-maxrate", "4M", "-bufsize", "4M", "-preset", "ultrafast",
        "-c:a", "aac", "-c:s", "srt", "-metadata:s:s:0", "language=eng", "-f", "matroska", str(big),
    ], check=True)
    size = big.stat().st_size
    assert size > (media_probe.HEAD_CHUNKS + media_probe.TAIL_CHUNKS) * media_probe.CHUNK_SIZE

    reads = []

    async def fetch(start_chunk, limit_chunks):
        reads.append((start_chunk, limit_chunks))
        with open(big, "rb") as f:
            if limit_chunks == 0:
                f.seek(start_chunk * media_probe.CHUNK_SIZE)
                return f.read()
            f.seek(start_chunk * media_probe.CHUNK_SIZE)
            return f.read(limit_chunks * media_probe.CHUNK_SIZE)

    data = asyncio.run(media_probe.probe_json_with_fetch(size, fetch))
    assert data is not None and media_probe.is_matroska(data)
    found = media_probe.parse_text_subtitles(data)
    assert [f["label"] for f in found] == ["English"]
    # Only the head and the tail were read, never the middle of the file.
    assert len(reads) == 2


def test_viewer_is_refused_when_only_viewers_hold_the_slot():
    async def run():
        lim = RemuxLimiter(1)
        assert lim.try_acquire()  # another viewer
        return await lim.acquire_viewer(wait_s=0.2)

    assert asyncio.run(run()) is False


def test_viewer_stops_a_background_job_and_gets_the_slot():
    async def run():
        lim = RemuxLimiter(1)
        stopped = []

        def stop():
            stopped.append(True)
            lim.release()  # what the job's cleanup does once its process is reaped

        token = await lim.acquire_background(1.0)  # the background job
        lim.set_stop(token, stop)
        got = await lim.acquire_viewer(wait_s=1.0)
        return got, stopped, lim.active

    assert asyncio.run(run()) == (True, [True], 1)


def test_viewer_during_an_extraction_takes_the_slot_and_the_extraction_retries(sample, monkeypatch):
    """A slow first read is stopped by a viewer; the track is still stored after the viewer finishes."""
    calls = {"stream": 0}
    sent, rows = [], []

    class FakeClient:
        def stream_media(self, message, **_kw):
            calls["stream"] += 1
            if calls["stream"] == 1:
                async def slow():
                    data = sample.read_bytes()
                    for i in range(0, len(data), 4096):
                        await asyncio.sleep(0.5)  # ffmpeg cannot finish before the viewer arrives
                        yield data[i:i + 4096]
                return slow()
            return _chunks(sample)

        async def send_document(self, chat_id, document, file_name):
            sent.append(Path(document).read_text())
            return SimpleNamespace(id=500, document=SimpleNamespace(file_id="fid"))

    async def fake_insert(file_id, **kwargs):
        rows.append(kwargs)
        return True

    async def fake_delete(message_id):
        return True

    # A codec the pure-Python reader does not handle, so this test keeps exercising the ffmpeg path and its slot.
    subtitles = [{"ordinal": 0, "codec": "ass", "label": "English", "language": "eng"}]
    monkeypatch.setattr("app.telegram.tg_client", FakeClient())
    monkeypatch.setattr("app.telegram.delete_from_storage_channel", fake_delete)
    monkeypatch.setattr("app.subtitles.insert_embedded_row", fake_insert)
    monkeypatch.setattr("app.config.get_settings", lambda: SimpleNamespace(telegram_storage_channel_id=-100))
    from app.routers import streaming as streaming_routes
    lim = RemuxLimiter(1)
    monkeypatch.setattr(streaming_routes, "remux_limiter", lim)

    async def run():
        size = sample.stat().st_size
        job = asyncio.create_task(es.run_embedded_extraction(8, size, object(), subtitles))
        await asyncio.sleep(1.0)  # the slow ffmpeg is running and holds the slot
        assert lim.active == 1
        got = await lim.acquire_viewer(wait_s=5.0)  # a viewer starts playing a remux
        assert got is True and lim.active == 1
        assert calls["stream"] == 1  # the retry has not started while the viewer holds the slot
        assert sent == []  # nothing was uploaded for the stopped attempt
        lim.release()  # the viewer's session ends
        return await asyncio.wait_for(job, 60)

    stored = asyncio.run(run())
    assert stored == 1
    assert calls["stream"] == 2  # the extraction was retried from the start
    assert lim.active == 0
    assert len(sent) == 1 and EN_CUE in sent[0]
    assert rows[0]["label"] == "English"


def test_usable_vtt_rejects_a_file_over_the_serving_limit(tmp_path):
    big = tmp_path / "big.vtt"
    big.write_bytes(b"WEBVTT\n\n00:01.000 --> 00:02.000\n" + b"x" * (es.MAX_SUBTITLE_BYTES + 1))
    assert not es._usable_vtt(str(big))


@needs_ffmpeg
def test_early_normal_end_with_fewer_bytes_than_size_keeps_nothing(sample, tmp_path):
    data = sample.read_bytes()

    async def short():
        yield data[: len(data) // 2]  # the stream ends normally, without raising

    tracks = [{"ordinal": 0, "codec": "subrip", "label": "English", "language": "eng"}]
    assert asyncio.run(es.extract_embedded_tracks("ffmpeg", short(), tracks, tmp_path, len(data))) == {}


def _track_titles(titles):
    streams = [
        {"codec_type": "subtitle", "codec_name": "subrip", "tags": {"title": t, "language": "eng"}} for t in titles
    ]
    return [t["label"] for t in media_probe.parse_text_subtitles({"streams": streams})]


def test_duplicate_labels_are_unique_and_never_overwrite_a_real_title():
    labels = _track_titles(["English", "english", "English (Track 2)"])
    assert len(labels) == 3
    assert len({label.lower() for label in labels}) == 3


def test_long_duplicate_titles_fit_the_limit_with_their_suffix():
    long_title = "A" * 300
    labels = _track_titles([long_title, long_title])
    assert all(len(label) <= 200 for label in labels)
    assert all(label.endswith(("(Track 1)", "(Track 2)")) for label in labels)
    assert len({label.lower() for label in labels}) == 2


def test_stop_before_the_process_exists_is_honoured_when_it_appears(monkeypatch):
    class FakeProc:
        returncode = None

        def __init__(self):
            self.killed = False

        def kill(self):
            self.killed = True
            self.returncode = -9

    lim = RemuxLimiter(1)
    state = {"attempts": 0, "procs": [], "viewer": None}

    async def fake_extract(exe, chunks, tracks, workdir, size, on_process=None):
        state["attempts"] += 1
        if state["attempts"] == 1:
            # A viewer asks for the slot before any ffmpeg process exists.
            state["viewer"] = asyncio.create_task(lim.acquire_viewer(wait_s=5.0))
            await asyncio.sleep(0.05)
            proc = FakeProc()
            state["procs"].append(proc)
            on_process(proc)  # the pending stop must kill it at once
            assert proc.killed
            await asyncio.sleep(0.05)
            assert not state["viewer"].done()  # the slot is held until the job is reaped
        return {}

    from app.routers import streaming as streaming_routes
    monkeypatch.setattr(streaming_routes, "remux_limiter", lim)
    monkeypatch.setattr(es, "extract_embedded_tracks", fake_extract)
    monkeypatch.setattr(es.shutil, "which", lambda _name: "/usr/bin/ffmpeg")
    tracks = [{"ordinal": 0, "codec": "ass", "label": "English", "language": "eng"}]  # ffmpeg path, not the reader

    async def main():
        job = asyncio.create_task(es.run_embedded_extraction(9, 1, object(), tracks))
        while state["viewer"] is None or not state["viewer"].done():
            await asyncio.sleep(0.02)
        got = state["viewer"].result()
        lim.release()  # the viewer's session ends, so the retry can take the slot
        await asyncio.wait_for(job, 10)
        return got

    assert asyncio.run(main()) is True
    assert state["attempts"] == 2
    assert state["procs"][0].killed


def test_insert_failure_with_a_committed_row_keeps_the_storage_copy(monkeypatch, tmp_path):
    vtt = tmp_path / "t.vtt"
    vtt.write_text("WEBVTT\n\n00:01.000 --> 00:02.000\nx\n")
    deleted = []

    class FakeClient:
        async def send_document(self, chat_id, document, file_name):
            return SimpleNamespace(id=11, document=None)

    async def boom(file_id, **kwargs):
        raise RuntimeError("connection dropped after commit")

    async def found(file_id, message_id):
        return message_id == 11

    async def fake_delete(message_id):
        deleted.append(message_id)
        return True

    monkeypatch.setattr("app.telegram.tg_client", FakeClient())
    monkeypatch.setattr("app.telegram.delete_from_storage_channel", fake_delete)
    monkeypatch.setattr("app.subtitles.insert_embedded_row", boom)
    monkeypatch.setattr("app.subtitles.find_embedded_row", found)
    monkeypatch.setattr("app.config.get_settings", lambda: SimpleNamespace(telegram_storage_channel_id=-100))
    kept = asyncio.run(es.store_embedded_track(5, {"ordinal": 0, "label": "English", "language": "eng", "codec": "subrip"}, str(vtt)))
    assert kept is True
    assert deleted == []


def test_insert_failure_that_cannot_be_reconciled_keeps_the_storage_copy(monkeypatch, tmp_path):
    vtt = tmp_path / "t.vtt"
    vtt.write_text("WEBVTT\n\n00:01.000 --> 00:02.000\nx\n")
    deleted = []

    class FakeClient:
        async def send_document(self, chat_id, document, file_name):
            return SimpleNamespace(id=12, document=None)

    async def boom(file_id, **kwargs):
        raise RuntimeError("connection dropped")

    async def cannot_look(file_id, message_id):
        raise RuntimeError("database unreachable")

    async def fake_delete(message_id):
        deleted.append(message_id)
        return True

    monkeypatch.setattr("app.telegram.tg_client", FakeClient())
    monkeypatch.setattr("app.telegram.delete_from_storage_channel", fake_delete)
    monkeypatch.setattr("app.subtitles.insert_embedded_row", boom)
    monkeypatch.setattr("app.subtitles.find_embedded_row", cannot_look)
    monkeypatch.setattr("app.config.get_settings", lambda: SimpleNamespace(telegram_storage_channel_id=-100))
    kept = asyncio.run(es.store_embedded_track(5, {"ordinal": 0, "label": "English", "language": "eng", "codec": "subrip"}, str(vtt)))
    assert kept is False
    assert deleted == []


def test_same_label_in_a_different_language_is_a_different_track_and_stays():
    """CodeRabbit (PR 174): a label alone does not make two tracks the same."""
    from app.subtitles import listing_subtitle_rows

    rows = [
        SimpleNamespace(source="embedded", label="Francais", language=None, position=0, id=1),
        SimpleNamespace(source="sidecar", label="Francais", language="fra", position=1, id=2),
    ]
    assert [r.id for r in listing_subtitle_rows(rows)] == [1, 2]


def test_untagged_tracks_with_the_same_label_are_both_kept():
    from app.subtitles import listing_subtitle_rows

    rows = [
        SimpleNamespace(source="embedded", label="Commentary", language=None, position=0, id=1),
        SimpleNamespace(source="sidecar", label="Commentary", language=None, position=1, id=2),
    ]
    assert [r.id for r in listing_subtitle_rows(rows)] == [1, 2]


def test_same_label_and_same_language_is_the_same_track_and_the_sidecar_wins():
    from app.subtitles import listing_subtitle_rows

    rows = [
        SimpleNamespace(source="embedded", label="Francais", language="fra", position=0, id=1),
        SimpleNamespace(source="sidecar", label="Francais", language="fr", position=1, id=2),
    ]
    assert [r.id for r in listing_subtitle_rows(rows)] == [2]


def test_a_cancelled_extraction_kills_ffmpeg_before_returning(tmp_path):
    """Cancelling a running extraction must leave no ffmpeg process behind (the slot is released right after)."""
    import asyncio
    import os
    import stat
    import time

    from app.embedded_subtitles import extract_embedded_tracks

    pidfile = tmp_path / "pid"
    script = tmp_path / "fake-ffmpeg"
    script.write_text(f"#!/bin/sh\necho $$ > {pidfile}\nexec sleep 30\n")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    workdir = tmp_path / "work"
    workdir.mkdir()

    async def never_ends():
        await asyncio.sleep(3600)
        yield b""  # pragma: no cover

    async def main():
        task = asyncio.ensure_future(extract_embedded_tracks(
            str(script), never_ends(), [{"ordinal": 0}], workdir, 0,
        ))
        for _ in range(100):  # wait until the child has written its pid
            if pidfile.exists() and pidfile.read_text().strip():
                break
            await asyncio.sleep(0.05)
        pid = int(pidfile.read_text().strip())
        task.cancel()
        started = time.monotonic()
        with __import__("contextlib").suppress(asyncio.CancelledError):
            await task
        assert time.monotonic() - started < 6
        return pid

    pid = asyncio.run(main())
    time.sleep(0.2)
    # Gone, or a zombie that is about to be reaped: either way ffmpeg is no longer running.
    if os.path.exists(f"/proc/{pid}/stat"):
        assert open(f"/proc/{pid}/stat").read().split()[2] == "Z"
    else:
        with __import__("contextlib").suppress(ProcessLookupError):
            os.kill(pid, 0)
            raise AssertionError("the extraction child is still running")


def _mid(value: int) -> bytes:
    return value.to_bytes((value.bit_length() + 7) // 8, "big")


def _mel(eid: int, payload: bytes) -> bytes:
    return _mid(eid) + b"\x01" + len(payload).to_bytes(7, "big") + payload


def _mkv_with_one_subrip_cue() -> bytes:
    uint = (1_000_000).to_bytes(3, "big")
    track = _mel(0xAE, _mel(0xD7, b"\x01") + _mel(0x83, b"\x11") + _mel(0x86, b"S_TEXT/UTF8"))
    info = _mel(0x1549A966, _mel(0x2AD7B1, uint))
    block = bytes([0x81]) + (1000).to_bytes(2, "big", signed=True) + b"\x80" + b"Hello there"
    cluster = _mel(0x1F43B675, _mel(0xE7, b"\x00") + _mel(0xA3, block))
    segment = info + _mel(0x1654AE6B, track) + cluster
    return _mel(0x1A45DFA3, _mel(0x4282, b"matroska")) + _mel(0x18538067, segment)


def test_subrip_track_is_read_in_python_without_ffmpeg_or_a_viewer_slot(monkeypatch):
    data = _mkv_with_one_subrip_cue()
    sent, rows = [], []

    class FakeClient:
        def stream_media(self, message, **_kw):
            async def gen():
                for i in range(0, len(data), 5):
                    yield data[i:i + 5]
            return gen()

        async def send_document(self, chat_id, document, file_name):
            sent.append(Path(document).read_text(encoding="utf-8"))
            return SimpleNamespace(id=700, document=SimpleNamespace(file_id="fid"))

    async def fake_insert(file_id, **kwargs):
        rows.append(kwargs)
        return True

    async def fake_delete(message_id):
        return True

    async def must_not_run(*_a, **_k):
        raise AssertionError("ffmpeg must not run for a SubRip track")

    from app.routers import streaming as streaming_routes
    lim = RemuxLimiter(1)
    assert lim.try_acquire()  # a viewer holds the only FFmpeg slot
    monkeypatch.setattr(streaming_routes, "remux_limiter", lim)
    monkeypatch.setattr("app.telegram.tg_client", FakeClient())
    monkeypatch.setattr("app.telegram.delete_from_storage_channel", fake_delete)
    monkeypatch.setattr("app.subtitles.insert_embedded_row", fake_insert)
    monkeypatch.setattr("app.config.get_settings", lambda: SimpleNamespace(telegram_storage_channel_id=-100))
    monkeypatch.setattr(es, "extract_embedded_tracks", must_not_run)
    monkeypatch.setattr(es.shutil, "which", lambda _name: None)  # works even without ffmpeg installed
    tracks = [{"ordinal": 0, "codec": "subrip", "label": "English", "language": "eng"}]

    stored = asyncio.run(es.run_embedded_extraction(9, len(data), object(), tracks))

    assert stored == 1
    assert "00:00:01.000 --> 00:00:05.000\nHello there" in sent[0]
    assert rows[0]["label"] == "English"


def _chunker(data: bytes, step: int = 4096):
    async def gen():
        for i in range(0, len(data), step):
            yield data[i:i + step]
    return gen


def test_subrip_outputs_are_written_per_ordinal(tmp_path):
    data = _mkv_with_one_subrip_cue()
    tracks = [{"ordinal": 0, "codec": "subrip"}]
    out = asyncio.run(es._extract_subrip_outputs(1, len(data), _chunker(data), tracks, tmp_path))
    assert set(out) == {0}
    assert Path(out[0]).name == "track-0.vtt"
    assert "Hello there" in Path(out[0]).read_text(encoding="utf-8")


def test_non_matroska_source_returns_none_so_ffmpeg_runs(tmp_path):
    data = b"ID3" + b"\x00" * 200  # e.g. an mp4 or unrelated file
    tracks = [{"ordinal": 0, "codec": "subrip"}]
    out = asyncio.run(es._extract_subrip_outputs(1, len(data), _chunker(data), tracks, tmp_path))
    assert out is None


def test_subrip_budget_exhaustion_keeps_nothing_and_does_not_request_fallback(tmp_path, monkeypatch):
    data = _mkv_with_one_subrip_cue()
    monkeypatch.setattr("app.mkv_subtitles.MAX_RETAINED_CUE_BYTES", 1)
    tracks = [{"ordinal": 0, "codec": "subrip"}]

    assert asyncio.run(es._extract_subrip_outputs(1, len(data), _chunker(data), tracks, tmp_path)) == {}
    assert not list(tmp_path.iterdir())


def test_short_source_returns_empty_and_writes_nothing(tmp_path):
    data = _mkv_with_one_subrip_cue()
    tracks = [{"ordinal": 0, "codec": "subrip"}]
    out = asyncio.run(es._extract_subrip_outputs(1, len(data) + 500, _chunker(data), tracks, tmp_path))
    assert out == {}
    assert not list(tmp_path.glob("track-*.vtt"))


def test_failing_source_returns_empty_not_none(tmp_path):
    data = _mkv_with_one_subrip_cue()

    def broken():
        async def gen():
            yield data[:100]
            raise OSError("telegram dropped the stream")
        return gen()

    tracks = [{"ordinal": 0, "codec": "subrip"}]
    out = asyncio.run(es._extract_subrip_outputs(1, len(data), broken, tracks, tmp_path))
    assert out == {}


def test_source_is_closed_when_the_reader_stops_early(tmp_path):
    data = b"not matroska at all" * 50
    closed = []

    async def tracked():
        try:
            for i in range(0, len(data), 64):
                yield data[i:i + 64]
        finally:
            closed.append(True)

    tracks = [{"ordinal": 0, "codec": "subrip"}]
    out = asyncio.run(es._extract_subrip_outputs(1, len(data), tracked, tracks, tmp_path))
    assert out is None
    assert closed == [True]


def test_output_write_failure_returns_empty_instead_of_raising(tmp_path, monkeypatch):
    data = _mkv_with_one_subrip_cue()
    missing = tmp_path / "does-not-exist"  # writing into a missing directory fails
    tracks = [{"ordinal": 0, "codec": "subrip"}]
    out = asyncio.run(es._extract_subrip_outputs(1, len(data), _chunker(data), tracks, missing))
    assert out == {}

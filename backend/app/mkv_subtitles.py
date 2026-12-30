"""Pure-Python reader for text subtitles inside a Matroska (.mkv) file.

Design inspired by Tj-Bots/FileToLink (Apache License 2.0, see the LICENSE in that repository;
reference file Thunder/utils/mkv_subtitles.py). No code is copied verbatim; the implementation here is
written for this project. It reads the container itself instead of running ffmpeg: one sequential pass over
the source (no random access, so the Telegram stream is read once and in order), and only the blocks of the
requested subtitle tracks are kept. Video and audio blocks are skipped by size.

Scope: S_TEXT/UTF8 (SubRip) tracks only. Anything else raises MatroskaError and the caller falls back to ffmpeg,
which keeps the behaviour of every other file unchanged.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator, Iterator, Sequence

SUBRIP_CODEC = "S_TEXT/UTF8"
TRACK_TYPE_SUBTITLE = 17
DEFAULT_CUE_MS = 4000  # a cue with no duration runs until the next cue, or this long
MAX_CUES_PER_TRACK = 20_000
MAX_TEXT_BYTES = 64 * 1024  # a subtitle line is tiny; anything bigger is not a subtitle block
MAX_RETAINED_CUE_BYTES = 16 * 1024 * 1024  # shared by all selected tracks in one extraction
CUE_OVERHEAD_BYTES = 256  # allowance for the bytes object, tuple, timestamps and list slot
MAX_HEADER_BYTES = 4 * 1024 * 1024  # Info and Tracks are small; refuse to hold more than this in memory
DEFAULT_TIMECODE_SCALE = 1_000_000  # nanoseconds per timecode tick

ID_EBML = 0x1A45DFA3
ID_SEGMENT = 0x18538067
ID_INFO = 0x1549A966
ID_TIMECODE_SCALE = 0x2AD7B1
ID_TRACKS = 0x1654AE6B
ID_TRACK_ENTRY = 0xAE
ID_TRACK_NUMBER = 0xD7
ID_TRACK_TYPE = 0x83
ID_CODEC_ID = 0x86
ID_CLUSTER = 0x1F43B675
ID_CLUSTER_TIMECODE = 0xE7
ID_SIMPLE_BLOCK = 0xA3
ID_BLOCK_GROUP = 0xA0
ID_BLOCK = 0xA1
ID_BLOCK_DURATION = 0x9B


class MatroskaError(Exception):
    """The file is not a Matroska file this reader can handle. The caller falls back to ffmpeg."""


class SubtitleBudgetExceeded(MatroskaError):
    """Retaining more cues would exceed the extraction budget; do not retry this upload."""


class _Source:
    """Byte reader over the async chunk stream. Keeps only what has not been consumed yet."""

    def __init__(self, chunks: AsyncIterator[bytes]) -> None:
        self._it = chunks.__aiter__()
        self._buf = bytearray()
        self.pos = 0

    async def _fill(self, need: int) -> None:
        while len(self._buf) < need:
            try:
                self._buf += await self._it.__anext__()
            except StopAsyncIteration:
                raise MatroskaError("source ended early") from None

    async def take(self, n: int) -> bytes:
        if n < 0:
            raise MatroskaError("negative size")
        await self._fill(n)
        out = bytes(self._buf[:n])
        del self._buf[:n]
        self.pos += n
        return out

    async def skip(self, n: int) -> None:
        if n < 0:
            raise MatroskaError("negative size")
        while n > 0:
            if not self._buf:
                await self._fill(1)
            k = min(n, len(self._buf))
            del self._buf[:k]
            n -= k
            self.pos += k

    async def drain(self) -> None:
        """Read whatever the source still has, so the whole file has passed through."""
        async for _ in self._it:
            pass


def _vint_length(first: int) -> int:
    if first == 0:
        raise MatroskaError("invalid EBML variable-length integer")
    return 9 - first.bit_length()


async def _read_id(src: _Source) -> int:
    first = (await src.take(1))[0]
    length = _vint_length(first)
    if length > 4:
        raise MatroskaError("element id too long")
    return int.from_bytes(bytes([first]) + await src.take(length - 1), "big")


async def _read_size(src: _Source) -> tuple[int, bool]:
    """Element size without its length marker, and whether the size is unknown."""
    first = (await src.take(1))[0]
    length = _vint_length(first)
    raw = int.from_bytes(bytes([first]) + await src.take(length - 1), "big")
    bits = 7 * length
    value = raw & ((1 << bits) - 1)
    return value, value == (1 << bits) - 1


async def _element_header(src: _Source) -> tuple[int, int, bool]:
    eid = await _read_id(src)
    size, unknown = await _read_size(src)
    return eid, size, unknown


def _uint(payload: bytes) -> int:
    if len(payload) > 8:
        raise MatroskaError("integer too long")
    return int.from_bytes(payload, "big")


def _iter_children(payload: bytes):
    """(id, payload) for each child element of a fully read master element."""
    pos = 0
    while pos < len(payload):
        first = payload[pos]
        id_len = _vint_length(first)
        if id_len > 4 or pos + id_len > len(payload):
            raise MatroskaError("bad child element id")
        eid = int.from_bytes(payload[pos:pos + id_len], "big")
        pos += id_len
        first = payload[pos] if pos < len(payload) else 0
        size_len = _vint_length(first)
        if pos + size_len > len(payload):
            raise MatroskaError("bad child element size")
        bits = 7 * size_len
        size = int.from_bytes(payload[pos:pos + size_len], "big") & ((1 << bits) - 1)
        if size == (1 << bits) - 1:
            raise MatroskaError("unknown size inside a header element")
        pos += size_len
        if pos + size > len(payload):
            raise MatroskaError("child element runs past its parent")
        yield eid, payload[pos:pos + size]
        pos += size


class _Scanner:
    def __init__(self, ordinals: Sequence[int]) -> None:
        self._ordinals = list(ordinals)
        self._scale = DEFAULT_TIMECODE_SCALE
        self._tracks_seen = False
        self._wanted: dict[int, int] = {}  # Matroska track number -> ordinal among subtitle tracks
        self._cues: dict[int, list[tuple[int, int | None, bytes]]] = {}
        self._retained_cue_bytes = 0

    async def segment(self, src: _Source, size: int) -> None:
        end = src.pos + size
        while src.pos < end:
            eid, esize, unknown = await _element_header(src)
            if unknown:
                raise MatroskaError("unknown size element")
            if eid == ID_INFO:
                self._info(await self._header_bytes(src, esize))
            elif eid == ID_TRACKS:
                self._tracks(await self._header_bytes(src, esize))
            elif eid == ID_CLUSTER:
                if not self._tracks_seen:
                    raise MatroskaError("cluster before the track list")
                await self._cluster(src, esize)
            else:
                await src.skip(esize)
        if src.pos != end:
            raise MatroskaError("segment size mismatch")

    async def _header_bytes(self, src: _Source, size: int) -> bytes:
        if size > MAX_HEADER_BYTES:
            raise MatroskaError("header element too large")
        return await src.take(size)

    def _info(self, payload: bytes) -> None:
        for eid, body in _iter_children(payload):
            if eid == ID_TIMECODE_SCALE:
                scale = _uint(body)
                if scale <= 0:
                    raise MatroskaError("bad timecode scale")
                self._scale = scale

    def _tracks(self, payload: bytes) -> None:
        subtitle_numbers: list[tuple[int, str]] = []
        for eid, entry in _iter_children(payload):
            if eid != ID_TRACK_ENTRY:
                continue
            number = track_type = None
            codec = ""
            for cid, body in _iter_children(entry):
                if cid == ID_TRACK_NUMBER:
                    number = _uint(body)
                elif cid == ID_TRACK_TYPE:
                    track_type = _uint(body)
                elif cid == ID_CODEC_ID:
                    codec = body.decode("ascii", "replace")
            if number is not None and track_type == TRACK_TYPE_SUBTITLE:
                subtitle_numbers.append((number, codec))
        for ordinal in self._ordinals:
            if ordinal < 0 or ordinal >= len(subtitle_numbers):
                raise MatroskaError("subtitle track not in the file")
            number, codec = subtitle_numbers[ordinal]
            if codec != SUBRIP_CODEC:
                raise MatroskaError(f"subtitle codec {codec!r} is not read here")
            self._wanted[number] = ordinal
            self._cues[ordinal] = []
        self._tracks_seen = True

    async def _cluster(self, src: _Source, size: int) -> None:
        end = src.pos + size
        cluster_tc = 0
        while src.pos < end:
            eid, esize, unknown = await _element_header(src)
            if unknown:
                raise MatroskaError("unknown size element in a cluster")
            if eid == ID_CLUSTER_TIMECODE:
                cluster_tc = _uint(await self._header_bytes(src, esize))
            elif eid == ID_SIMPLE_BLOCK:
                hit = await self._block(src, esize, cluster_tc)
                if hit is not None:
                    number, start, text = hit
                    self._add(number, start, None, text)
            elif eid == ID_BLOCK_GROUP:
                await self._group(src, esize, cluster_tc)
            else:
                await src.skip(esize)
        if src.pos != end:
            raise MatroskaError("cluster size mismatch")

    async def _group(self, src: _Source, size: int, cluster_tc: int) -> None:
        end = src.pos + size
        hit = None
        duration = None
        while src.pos < end:
            cid, csize, unknown = await _element_header(src)
            if unknown:
                raise MatroskaError("unknown size element in a block group")
            if cid == ID_BLOCK:
                hit = await self._block(src, csize, cluster_tc)
            elif cid == ID_BLOCK_DURATION:
                duration = _uint(await self._header_bytes(src, csize))
            else:
                await src.skip(csize)
        if src.pos != end:
            raise MatroskaError("block group size mismatch")
        if hit is not None:
            number, start, text = hit
            self._add(number, start, duration, text)

    async def _block(self, src: _Source, block_size: int, cluster_tc: int):
        """Read one block's header. Returns (track, timecode, text) for a wanted subtitle track, else None."""
        before = src.pos
        track, _unknown = await _read_size(src)
        rel = int.from_bytes(await src.take(2), "big", signed=True)
        flags = (await src.take(1))[0]
        payload_len = block_size - (src.pos - before)
        if payload_len < 0:
            raise MatroskaError("block smaller than its header")
        if track not in self._wanted:
            await src.skip(payload_len)
            return None
        if flags & 0x06:
            raise MatroskaError("laced subtitle block is not read here")
        if payload_len > MAX_TEXT_BYTES:
            raise MatroskaError("subtitle block too large")
        text = await src.take(payload_len)
        return track, cluster_tc + rel, text

    def _add(self, number: int, timecode: int, duration: int | None, text: bytes) -> None:
        ordinal = self._wanted[number]
        cues = self._cues[ordinal]
        if len(cues) >= MAX_CUES_PER_TRACK:
            raise MatroskaError("too many subtitle cues")
        self._retained_cue_bytes += len(text) + CUE_OVERHEAD_BYTES
        if self._retained_cue_bytes > MAX_RETAINED_CUE_BYTES:
            raise SubtitleBudgetExceeded("subtitle cue budget exceeded")
        start = timecode * self._scale // 1_000_000
        end = None if duration is None else start + duration * self._scale // 1_000_000
        cues.append((start, end, text))

    def result(self, max_output_bytes: int) -> dict[int, bytes]:
        outputs = {}
        for ordinal, cues in self._cues.items():
            if vtt := _webvtt(cues, max_output_bytes):
                outputs[ordinal] = vtt
        return outputs


def _timestamp(ms: int) -> str:
    hours, rem = divmod(max(ms, 0), 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    seconds, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}.{millis:03d}"


_WEBVTT_TAG_OR_LT = re.compile(r"<(?!/?[biu]>)")


def _escape(text: str) -> str:
    """Escape for WebVTT cue text. The i, b and u tags that SubRip files use stay as tags (as ffmpeg keeps them)."""
    return _WEBVTT_TAG_OR_LT.sub("&lt;", text.replace("&", "&amp;"))


def _cue_lines(cues: list[tuple[int, int | None, bytes]]) -> Iterator[tuple[int, int | None, str]]:
    """Decode one cue at a time, skipping empty cues before inferring any end times."""
    for start, end, raw in cues:
        lines = (line.strip() for line in raw.decode("utf-8", "replace").split("\n"))
        text = "\n".join(line for line in lines if line)
        if text:
            yield start, end, text


def _webvtt(cues: list[tuple[int, int | None, bytes]], max_output_bytes: int) -> bytes | None:
    lines = _cue_lines(cues)
    current = next(lines, None)
    if current is None:
        return None
    out = bytearray(b"WEBVTT\n\n")
    while current is not None:
        start, end, text = current
        current = next(lines, None)
        if end is None:
            end = current[0] if current is not None and current[0] > start else start + DEFAULT_CUE_MS
        if end <= start:
            end = start + 1
        # Only one block (limited by MAX_TEXT_BYTES) is escaped and encoded at a time.
        cue = f"{_timestamp(start)} --> {_timestamp(end)}\n{_escape(text)}\n\n".encode()
        if len(out) + len(cue) > max_output_bytes:
            return None  # omit oversized tracks instead of returning a partial track
        out.extend(cue)
    return bytes(out)


async def read_subrip_tracks(
    chunks: AsyncIterator[bytes], ordinals: Sequence[int], *, max_output_bytes: int,
) -> dict[int, bytes]:
    """Read the given subtitle tracks of a Matroska file in one pass.

    `ordinals` are 0-based positions among the file's subtitle tracks, the same numbering ffprobe and
    ffmpeg use (0:s:N). Returns {ordinal: UTF-8 WebVTT} for nonempty tracks within the per-track limit.
    Raises MatroskaError for unsupported input or SubtitleBudgetExceeded if the cue budget is exhausted.
    """
    src = _Source(chunks)
    eid, size, unknown = await _element_header(src)
    if eid != ID_EBML or unknown:
        raise MatroskaError("not a Matroska file")
    await src.skip(size)
    eid, size, unknown = await _element_header(src)
    if eid != ID_SEGMENT or unknown:
        raise MatroskaError("no known-size segment")
    scanner = _Scanner(ordinals)
    await scanner.segment(src, size)
    await src.drain()
    return scanner.result(max_output_bytes)

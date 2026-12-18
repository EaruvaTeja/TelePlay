# Audio and subtitle feasibility spike (W3.3.0)

Date: 2026-12-16. Decisions: W-D21, W-D22, W-D28. Plan: `END_TO_END_PLAN.md`, W3.3.0.

**Labels used below**
- `MEASURED (sandbox)`: measured in the agent's cloud sandbox with ffprobe 6.x on Linux. Not the VPS.
- `VERIFY ON VPS`: the owner runs the command on the Netcup VPS (512 MB RAM budget).
- `VERIFY ON TV`: the owner's TV, with the Tizen browser.
- `VERIFY ON STAGING`: the production backend with a test account (W-D30).

## 1. Samples

| Sample | Source | Size | Layout |
|---|---|---|---|
| `test5.mkv` | ietf-wg-cellar matroska-test-files (W-D28) | 31,762,747 bytes | Matroska. Video 1, audio 2 (one with no language tag, one `eng`), subtitles 8 (eng, hun, ger, fre, spa, ita, jpn, one with no tag). Duration 46.7 s. |
| `end-moov-long.mp4` | Generated with ffmpeg (W-D28) | 50,849,696 bytes | MP4 with `ftyp, free, mdat, moov`. `moov` is at the end (verified with an atom parser). Video 1, audio 2 (`eng`, `hin`), no subtitles. Duration 600 s. |

Samples are not committed. They live in the sandbox only.

Note: `test5.mkv` has two audio tracks, one of them untagged. So it is useful for the track list. It is not a sample for switching in the browser, because its audio is not a clean eng/hin pair.

## 2. Probe methods (step 1)

Each method was run on both samples. The table shows whether the track list came back.

| Input | `test5.mkv` | `end-moov-long.mp4` |
|---|---|---|
| Full file | Tracks OK (`MEASURED`) | Tracks OK (`MEASURED`) |
| First 8 MiB only | Tracks OK. All 8 subtitles and both audio tracks listed (`MEASURED`) | **Fails**: "moov atom not found" (`MEASURED`) |
| Sparse temp file: first 8 MiB + last 8 MiB, middle left as a hole | Tracks OK (`MEASURED`) | Tracks OK. Audio `eng`, `hin`; duration 600 s (`MEASURED`) |

**Finding.** Matroska keeps its track metadata at the start, so the first 8 MiB is enough. MP4 with `moov` at the end needs the tail as well. The probe must therefore read the head and the tail.

**Proposed probe (for W3.3.3):** a sparse temporary file holding the first 8 MiB and the last 8 MiB, probed with ffprobe. If the head probe fails, fall back to the full file, which is slow but rare. Never probe through the HTTP stream.

## 3. Memory (step 2)

Peak RSS of one ffprobe process (`ru_maxrss`, one fresh process per probe):

| Probe | Peak RSS | Threshold | Result |
|---|---|---|---|
| `test5.mkv`, full | 60,772 KB (about 59 MiB) | under 64 MB | **Pass**, `MEASURED (sandbox)` |
| `test5.mkv`, head 8 MiB | 60,464 KB | under 64 MB | Pass |
| `end-moov-long.mp4`, full | 57,340 KB | under 64 MB | Pass |
| `end-moov-long.mp4`, sparse head + tail | 57,544 KB | under 64 MB | Pass |

The margin is small: about 4.6 MiB under 64 MB. The numbers are from the sandbox. `VERIFY ON VPS`: peak RSS on the VPS, while uvicorn serves a playback (the app RSS during one playback is still to be measured there).

The probe runs one process at a time. Under the 512 MB budget it cannot run in parallel with several probes. The backfill (W3.3.3) must run one file at a time.

Step 2 also asks for the app RSS during one playback. `VERIFY ON VPS`.

## 4. HTTP Range (step 3)

Read in `backend/app/routers/streaming.py` and covered by the existing tests (`test_range_parser.py`, `test_streaming_security.py`; 44 passed in the sandbox):

- `Range: bytes=a-b` returns 206 with `Content-Range: bytes a-b/size`.
- Suffix ranges (`bytes=-N`) are supported.
- An unsatisfiable range returns 416 with `Content-Range: bytes */size`.
- Each 206 is capped at `MAX_WINDOW` = 16 MiB. The tail read of 8 MiB fits in one response.

So the existing endpoint already serves the byte ranges the probe and the players need. No change is needed for W3.3.

## 5. Startup latency (step 4)

- Probe time for each input (`MEASURED (sandbox)`): between 0.059 s and 0.100 s, including process start.
- The probe runs at upload and in the backfill (W3.3.3). It is not on the playback path, so it adds nothing to the time to the first frame.

Result against the threshold (impact under 1 s): **pass by design**, and sandbox timings are well under 1 s. `VERIFY ON VPS`: time to first frame with and without a concurrent probe, measured on the VPS.

## 6. Playback (step 5)

- `VERIFY ON VPS` and `VERIFY ON TV`: an MP4 with two audio tracks and one sidecar subtitle, played from the VPS path on the owner's TV. Not run in the sandbox.
- Switching audio in the browser needs the HTML media `audioTracks` list. My understanding is that Chrome does not expose that list for MP4 by default, and that Tizen support is unknown. This is not verified. It goes into the browser matrix (W9.4), not decided here.

## 7. Telegram bytes and disk (step 6)

- Per probe: 8 MiB for MKV (head only). 16 MiB for MP4 with `moov` at the end (head + tail). Full file for anything the head-tail probe cannot read (the rare fallback).
- Disk for the sparse temporary file: the real allocation is head + tail, about 16 MiB (`MEASURED (sandbox)`: `du` reports 16,388 KB for the sparse `test5` file). The temporary file is deleted after each probe.
- `VERIFY ON VPS`: Telegram bytes actually read per upload on the VPS (counter in the bot logs).

## 8. Proposal for W-D21 (audio switching)

Options from the plan:
- (a) switching in the browser through `audioTracks`
- (b) a server-side remux per audio track
- (c) read-only list of tracks, if switching is not approved

Recommendation:
1. **Ship (c) first.** Store the track list (W3.3.2). Show it read-only in the player. This needs no browser feature and no CPU on the VPS.
2. **Do not ship (b).** A remux runs ffmpeg on a 512 MB VPS for every title and track. The cost is too high for the budget.
3. **Consider (a) later**, only if the browser matrix (W9.4) shows `audioTracks` works on Chrome desktop, Edge desktop, Android Chrome, Samsung Internet and the Tizen TV browser. If any one of them does not, keep (c) and show the list without the switch.

## 9. Proposal for W-D22 (subtitles)

- Sidecar `.srt` and `.vtt` first (W3.3.4), as the owner chose. The server converts SRT to WebVTT.
- Embedded subtitles (W3.3.6) only if the owner wants them after the sidecar works. The `test5.mkv` sample shows 8 embedded subtitle tracks, so the probe would list them. Extracting them is a separate decision.

## 10. Live library codec compatibility

The existing 7 MKV library rows were backfilled with 2 probed audio tracks each.
ffprobe reports 3 H264 titles and 4 HEVC/Main titles. H264 is the broadly compatible
browser/TV path. HEVC playback depends on browser, OS, GPU, and TV codec support;
the player cannot make a HEVC stream playable by changing audio selection or MIME
headers. Server-side transcoding is intentionally outside the 512 MB release budget
and must be a separate offline/storage decision.

Generic or missing MIME values are inferred from the stored filename extension.
MKV streams use `video/x-matroska`, MP4 uses `video/mp4`, and WebM uses `video/webm`.

## 11. Track-selection contract

- A video with one probed audio track shows only **Original**, selected by default.
- A video with multiple probed audio tracks shows all probed options in the settings sheet.
- A selection is persisted in the player's local preferences. Native `audioTracks`
  is enabled when the browser exposes it; otherwise the selection remains a visible
  client-side choice rather than remuxing or restarting the stream.
- The API exposes only English subtitles to the player. Accepted language values
  are `en`, `eng`, and English-readable labels. Hindi, Telugu, Japanese, and other
  languages are omitted.
- With no English subtitle, the player exposes only **Off**, selected by default.
- Sidecar SRT/VTT remains the subtitle source; embedded subtitle extraction is not
  enabled on the existing browser-only playback path.

## 12. Thresholds

| Threshold | Result | Status |
|---|---|---|
| Probe peak RSS under 64 MB | 57 to 61 MB in the sandbox | Pass (sandbox). `VERIFY ON VPS`. |
| Playback startup impact under 1 s | Probe is off the playback path. Sandbox probe 0.06 to 0.10 s. | Pass by design. `VERIFY ON VPS`. |
| Track list found from head + tail | Yes, for both samples | Pass |

**If a threshold fails on the VPS**, mark W3.3.2 to W3.3.6 "not in this release" and W7.2.2 shows nothing (per the plan).

## 13. What the owner runs on the VPS

Run these in a shell on the VPS, after the sample files are copied to a temporary folder (not into the app data):

```bash
# 1. Probe a head-only file, then a sparse head + tail file (replace the sample name)
/usr/bin/time -v ffprobe -v error -print_format json -show_streams -show_format SAMPLE.mp4 > /dev/null
# 2. Peak RSS of the probe is the "Maximum resident set size" line.
# 3. Peak RSS of the app during one playback (while the app streams the sample):
ps -o rss= -p "$(systemctl show -p MainPID --value hearth)"
```

Report the numbers in this file under the matching `VERIFY ON VPS` lines.

## 14. Gate

The owner reviews this report. The answers needed from the owner:
1. Approve W-D21 option (c) for the first release, with (a) as a later option.
2. Confirm the sidecar-first subtitle order (W-D22).
3. Run the `VERIFY ON VPS` and `VERIFY ON TV` items above.

Until these are done, W3.3.2 to W3.3.6 stay open.

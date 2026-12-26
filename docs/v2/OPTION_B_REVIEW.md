# Option B review: audio-only conversion (AC-3 / E-AC-3 to AAC)

Status: feasibility review (24-12-2026). **Not implemented.** Owner decision: Option A + Option B. Option C (HEVC to H.264 video) and Option D (conversion at upload) are out of scope and stay out.

## 1. What Option B does

When a browser cannot play a file's audio, the server copies the video stream unchanged and converts only the audio to AAC (stereo), on demand, while the file plays. Nothing is saved as a finished movie on the VPS. Files the browser can play directly are never converted.

## 2. What is known (facts)

- Local headless Chrome plays H.264 video with AC-3 audio (earlier test, about 1.1 s to the first frame). So AC-3 is not a universal blocker. Whether a given device plays AC-3 or E-AC-3 must be checked on each device the owner uses (laptop, phone, TV). **Owner to test first** (section 6).
- The failures the owner reported came from HEVC (H.265) video, not from audio. Option B does not fix HEVC video. Option C would, and it is excluded.
- Measured here with ffmpeg 40-second test clip (H.264 or HEVC video, E-AC-3 audio, copy video, AAC stereo 192 kbps output):
  - CPU: about 0.9 s per 40 s of media (about 2% of one core per real-time stream).
  - Peak memory of the ffmpeg process: about 56–60 MB.
  - Video copy costs almost nothing. The cost is the audio decode and AAC encode only.
- The VPS has about 4 GB RAM with about 2–2.3 GB used by other services.
- `deploy/hearth.service` sets `MemoryHigh=350M` and `MemoryMax=400M` for the whole streaming service. A child process (ffmpeg) belongs to the same cgroup and counts toward that limit.

## 3. Risks and how to handle them

1. **Memory cap (most important).** If ffmpeg grows past the remaining headroom, the kernel can kill the streaming service itself. Mitigation options:
   - (a) Run ffmpeg as its own transient systemd unit or scope with its own `MemoryMax` (for example 150 MB), `CPUQuota` (for example 50%) and `Nice=10`, started by the backend through a fixed command. Needs a small systemd permission change. **Owner decision.**
   - (b) Limit inside the process: `prlimit --as=` (address space). Simpler, but less accurate for ffmpeg, which maps memory.
   - Either way: at most **one** conversion at a time, `-threads 1`, and a hard kill after a no-output timeout.
2. **Reading the whole file.** For an MKV, the audio is spread across the whole file. Converting from the start to the end reads the entire movie from Telegram for each play. Converting only part of it needs byte-range reads (seeking), see section 4.
3. **Disk.** No converted movie is stored. Output is written straight to the client. No temporary files.
4. **Client leaves early.** Closing the connection must kill ffmpeg at once (no orphan processes).
5. **Security.** The conversion endpoint must use the same token gate as the stream endpoint (`_auth_stream`, `ensure_stream_authorized`). No token in logs. Output has the same private cache headers.
6. **Browser behaviour.** A converted stream has no byte ranges unless it is designed for them, so seeking and the duration display need care (section 4).

## 4. Seeking: the design choice

A plain on-demand stream (one long ffmpeg output) cannot be seeked by the browser: there are no byte ranges and the duration is unknown. Two designs:

- **(a) Restart at a time.** The player asks for `…/audio?start=<seconds>`; each seek restarts ffmpeg at that time. Simple, no new dependency. Weak points: the duration is not known to the player unless sent separately, the seek bar behaves poorly, and each seek repeats the start cost.
- **(b) HLS, produced on demand (recommended).** A playlist (`.m3u8`) built from the duration found by ffprobe at ingest (`files.audio_tracks` / probe), with segments of about 6 s. Each segment is produced when first requested: video copied from the keyframe at the segment start, audio converted to AAC. Seeking is then just requesting other segments. Needs a player library for browsers that do not play HLS natively (for example hls.js, a new dependency; Safari plays HLS natively). Segment boundaries must line up with keyframes, so the file needs keyframes at a reasonable interval (check on real files).

Recommendation: (b). It also fits the next features (section 5). The cost is one new frontend dependency and more backend code.

## 5. Future features (multiple audio tracks, subtitles)

- **Audio tracks (U3.2).** The converter takes an `audio_index` from `files.audio_tracks`. The cache and any segment naming include `(file_id, audio_index)`. In HLS, each audio track can be an alternate audio rendition, so switching tracks does not restart the video. This is why the audio index is part of the design now.
- **Subtitles (U3.2.3).** Keep subtitles as separate WebVTT text (extracted, not burned into the video). Burn-in would need video re-encoding and is not planned.
- **Format rule.** Use the direct stream whenever the browser can play the original. Use the converted stream only for files whose audio the browser cannot play. Option B never touches video.

## 6. Decisions and checks needed before implementation

1. **Owner device test.** Play three files on each device you use (laptop, phone, TV): one H.264 with AC-3, one H.264 with E-AC-3, one H.264 with AAC. Report which play with sound. If all play, Option B is not needed yet.
2. **systemd isolation.** Approve option 3.1(a) (separate unit or scope with its own memory cap), or choose 3.1(b).
3. **Seeking design.** Approve HLS (4b) with one new frontend dependency (hls.js), or accept restart-at-time (4a).
4. **VPS load test.** Measure one conversion and two parallel streams on the real VPS, with the streaming service's RSS staying at or under the 300 MB target (`U3.4.2`).

## 7. Implementation plan (after decisions 1–3)

1. Backend: converter module with a single worker, no temporary files, timeout and client-disconnect kill, unit tests with a fake ffmpeg and the sample files.
2. Backend: on-demand segment endpoint behind the stream auth gate (`U3.3`).
3. Frontend: choose the direct or converted source from the probe result; hls.js only for browsers that need it; e2e tests on laptop, TV and phone.
4. Owner check on the VPS (memory, CPU, two streams) before merging.

# Backend V2 spec: watch filter, counts, audio tracks and subtitles

Status: **PLAN.** Written 2026-12-15 with the W-plan revision 2. Nothing here is built yet. Each section names the sub-task that builds it and the decision that allows it. Items marked **OPEN** wait for the owner (see `END_TO_END_PLAN.md` section 2).
Read first: `API_CONTRACT.md` (current routes and PLANNED section 8), `END_TO_END_PLAN.md` section 5 (W3), `backend/app/models.py`, `backend/app/database.py` (`init_db`), `backend/app/bot.py`.

## 1. What is confirmed in the code today

These facts were read from the repository at `c20ee65` and are the basis of this spec:

- `File` (`models.py` about lines 98 to 125) has `file_type`, `duration` (integer seconds), `width`, `height`, `thumbnail_file_id`, `channel_message_id` (unique index `uq_files_channel_message_id`). It has **no** audio or subtitle columns.
- `WatchProgress` (`models.py` about lines 140 to 150) has `user_id`, `file_id`, `position` (seconds), `duration`, `completed` and `updated_at`.
- `FileResponse` already sends `last_pos` and `completed` (`services.py` `add_urls_to_file`), which the home progress indicators use (W-D19).
- `init_db` (`database.py` about lines 102 to 190) runs `create_all`, then Postgres-only guarded statements such as `ALTER TABLE login_codes ALTER COLUMN code TYPE VARCHAR(10)` (only when the old width is found), and an idempotent unique index `CREATE UNIQUE INDEX IF NOT EXISTS`. **This is the existing schema-change pattern.** For V2 the change is applied by an explicit script instead (`backend/scripts/migrate_v2.py`), because `deploy/README.md` requires a verified off-host backup and a read-only `verify_schema.py` check before the service boots. An explicit script keeps the boot path unchanged and makes the change visible to the owner.
- The bot (`bot.py`) accepts `message.video`, `message.audio` and `message.document`. `detect_file_type` treats a document as `video` only by MIME or extension (`VIDEO_EXTS`). A `.srt` sent today is stored as a `document` file. No subtitle handling exists.
- The backend has no ffprobe or ffmpeg code (grep of `backend/app` found none).
- The server runs one Uvicorn worker. Playback slots, rate limits and caches are process-local (HANDOFF). A probe that runs in the bot process competes with streaming for the same CPU and memory.

## 2. Watch state and counts (W3.6, approved W-D11)

### 2.1 Definitions (for one user)
| State | Rule |
|---|---|
| `watched` | a `WatchProgress` row exists with `completed = true` |
| `in_progress` | a row exists, `completed = false` and `position > 0` |
| `unwatched` | no row, or a row with `position = 0` and `completed = false` |

The completion threshold is set by the progress code (`routers/files.py` about line 233). W3.6.1 reads it and writes it into this section before coding. Do not invent a new threshold.

### 2.2 List parameter
`GET /api/files?watch=all|unwatched|in_progress|watched`. Default `all`. Other values: 422. The filter is applied in SQL with a `LEFT OUTER JOIN` on `watch_progress` for the caller's `user_id`, before `offset` and `limit`, so pagination stays correct.

### 2.3 Counts
`GET /api/files/counts?search=&file_type=` returns `{all, unwatched, in_progress, watched}`. It is **one aggregate query** with conditional sums over the same join, so the free-tier database does one scan per request. An index on `watch_progress (user_id, file_id)` is added in `init_db` with `CREATE INDEX IF NOT EXISTS` if the unique constraint does not already cover it (check `models.py` first).

### 2.4 Tests (W3.6.1, W3.6.2)
- Fixture: 3 watched, 2 in progress, 5 unwatched, plus one file of another user (must not count).
- Each `watch` value returns the right set; the total equals the count; pagination across pages has no duplicates.
- `counts` equals the list totals for the same `search` and `file_type`.

## 3. Audio tracks and subtitles (W3.3, approved W-D3, subject to the spike)

**Status (2026-12-16):** W3.3.1 to W3.3.5 implemented on branch `W3/audio-subtitles-build` (3.2 schema: `271fe3f`; 3.3 probe and backfill: `8a1cbe6`; 3.5 sidecar: `2f60363`; 3.6 route and lists: `dd71d68`). W3.3.6 (embedded subtitles) is **not in this release** because W-D22 = a is not approved. W-D21 is option (c), list only; there is no audio endpoint. Owner-run steps: `migrate_v2.py` on the VPS before the new code boots, then `probe_media.py` off-peak (W11.7.1), and the VERIFY items in `v2-spec/AUDIO_SUBTITLE_SPIKE.md`.

Decisions taken while implementing (minor, stated for review):
- No full-file ffprobe fallback. A file whose head and tail do not give tracks stores `[]`.
- Subtitle route: "owned" means the track belongs to the file in the path. The library is shared, so any signed-in role may read a track of a file they can see.
- Subtitle files over 1 MB are refused (sidecar at upload, and 404 at serve time).

### 3.1 Feasibility gate (W3.3.0)
The spike decides whether probing runs on the VPS. The VPS has 512 MB RAM and about 3.1 GB disk (HANDOFF). Probing has three open costs:
1. **Reading the container headers.** MKV keeps track data near the start. MP4 keeps `moov` either at the start or at the end. For MP4 with `moov` at the end, a probe needs the tail, so a sparse temporary file holding the head and the tail is the candidate method. A plain pipe cannot seek, so it cannot read the tail.
2. **Memory.** The probe must stay small while one playback is running. The spike measures peak RSS of the probe and of the app.
3. **Telegram reads.** Each probe downloads bytes from Telegram (the head and tail, not the whole file, if the spike shows that is enough).

If the spike is a no-go, audio and subtitle lists stay empty, the player shows no section (W7.2), and sub-tasks W3.3.2 to W3.3.6 are marked "not in this release". The go or no-go, with numbers, goes to `docs/frontend/v2-spec/AUDIO_SUBTITLE_SPIKE.md`.

### 3.2 Data model (W3.3.2)
| Change | Type | Notes |
|---|---|---|
| `files.audio_tracks` | JSON (JSONB on Postgres), nullable, default `NULL` | Added by `ALTER TABLE files ADD COLUMN IF NOT EXISTS audio_tracks JSONB` in `migrate_v2.py`. `NULL` = not probed yet; `[]` = probed, no audio tracks. The API returns `[]` for `NULL`, so the frontend never sees `null`. |
| `file_subtitles` (new table) | `id`, `file_id` (FK `files.id`, `ON DELETE CASCADE`), `label`, `language` (nullable), `source` (`sidecar` or `embedded`), `format` (`srt` or `vtt`), `kind` (default `subtitle`; room for `caption` later), `codec` (nullable), `is_default` (bool), `position` (int, order in the menu), `channel_message_id` (nullable), `telegram_file_id` (nullable), `extra` (JSON, default `{}`, for future fields without a migration), `created_at`, `updated_at` | Created by `create_all` (new table). Deleting a file removes its subtitle rows (cascade). Unique on (`file_id`, `source`, `label`) to prevent duplicates. |

The owner approved this column list on 2026-12-15, including the expansion columns (`kind`, `codec`, `is_default`, `position`, `extra`, `updated_at`), so later additions need no schema revision for the common cases.

Subtitle bytes are **not** stored in the database. The `.srt` or `.vtt` is forwarded to the storage channel like a video, and its Telegram reference is kept. This keeps the Neon storage small (free tier).

### 3.3 Probe (W3.3.3)
- **Trigger:** after a file is stored, in the bot's upload path. A probe failure or timeout stores the row with `audio_tracks = []`. The upload is never blocked.
- **Result per track:** `index` (audio stream index among audio streams), `label` (from the title tag, else the language, else "Track N"), `language` (ISO 639-2 when given), `codec`, `channels`, `default` (the container's default flag).
- **Backfill:** `backend/scripts/probe_media.py` runs over existing rows in batches of 5 with a pause; `--dry-run` lists what it would do. The owner runs it off-peak (W11.7.1).
- **Limits:** a time limit per probe (value set by the spike). The probe runs in a child process so a crash does not take down the server.

### 3.4 Embedded subtitles (W3.3.6, only if W-D22 = a)
Text subtitle tracks (SRT, ASS, WebVTT, MOV_TEXT) are converted once, at upload, to WebVTT and stored in the storage channel as `source = embedded` rows. Image-based tracks (PGS, VobSub) are not listed. Extraction needs a full read of the file, so it is allowed only if the spike shows it fits the budget. If it does not, W-D22 = b (sidecar only in this release).

### 3.5 Sidecar subtitles via the bot (W3.3.4, W-D22 and W-D23)
- Accept `.srt` and `.vtt` documents. Other non-video documents keep today's behaviour.
- **Link rule (W-D23, REC: both):** (1) a reply to the video message wins; (2) otherwise the subtitle's base name (before the extension) equals the video's base name in the same chat. No match: reply with a clear message and store nothing.
- **Language suffix (2026-12-16 owner request):** rule (2) also accepts one trailing language tag from `LANGUAGE_SUFFIXES` (`subtitles.py`, e.g. `en`, `eng`, `hi`, `hin`, `te`, `tel`). `Movie.en.srt` links to `Movie.mkv`. An exact base-name match is preferred; the language fallback applies only when there is none. Other suffixes (for example `.commentary`) do not match.
- A subtitle for a file that already has the same label and source is refused with a message (no duplicates).

### 3.6 Serving subtitles (W3.3.5)
- `GET /api/files/{id}/subtitles/{sub_id}` (bearer). The server reads the stored Telegram file, converts SRT to WebVTT (timestamps `,` to `.`, header `WEBVTT`), and returns `text/vtt`. Nothing is cached on disk.
- `FileResponse` lists `subtitles` and `audio_tracks` (section 8 of `API_CONTRACT.md`).
- The player fetches the track with the bearer header as a blob and sets it as a `<track>` source (a `<track src>` cannot send the header). Same approach as thumbnails.

### 3.7 Choosing an audio track (W-D21, OPEN)
| Option | What it does | Cost and risk | Status |
|---|---|---|---|
| (a) Browser-native | Uses `video.audioTracks` where the browser supports it. | Not known to work in Chrome or the Samsung Tizen browser. Partial. | OPEN |
| (b) Server remux | `GET /api/stream/{id}?audio=N` runs `ffmpeg -map 0:a:N -c copy` and streams the output. | No re-encoding, but one ffmpeg process per playback (uses a playback slot), seeking needs a fragmented output or a restart, and RAM is unknown. Only if the spike passes. | OPEN |
| (c) List only | Lists the tracks; plays the default track; the choice is shown but does not switch. | No cost. Does not give the owner a real switch. | Default if undecided by W3.3.0 |

### 3.8 Failure behaviour
- No probe result, or no tracks: `audio_tracks` empty; player shows no audio section.
- Subtitle fetch fails: the player shows the usual non-blocking message and keeps playing with Off.
- Subtitle or track removed: 404; the player falls back to Off.

## 4. Schema change list (for owner approval)

| Table | Change | Migration in `init_db` | Breaks old code? |
|---|---|---|---|
| `files` | add `audio_tracks` (nullable JSON) | `migrate_v2.py`: `ALTER TABLE files ADD COLUMN IF NOT EXISTS audio_tracks JSONB` (Postgres); SQLite via `create_all` in tests | No. Old code ignores the column. |
| `file_subtitles` | new table | `create_all` (also run by `migrate_v2.py`, idempotent) | No. |
| `watch_progress` | index `(user_id, file_id)` only if missing | `CREATE INDEX IF NOT EXISTS` | No. |

Rules: nullable columns only; no column is dropped or renamed; `migrate_v2.py` is idempotent (the schema test runs it twice and checks that the second run changes nothing); `verify_schema.py` reports the new objects, so the pre-boot check fails until the migration has run.

## 5. Compatibility and rollback

- The frontend sends nothing new until its own sub-task ships. Old and new frontends both work against the new backend.
- Old backend against the new schema: works, because the added column and table are ignored.
- Rollback: check out the recorded previous commit on the VPS and restart. Do not drop the new column or table during rollback (W12.2.1).

## 6. Tests

| Area | Test | Sub-task |
|---|---|---|
| Watch filter | fixture of 10 files, 4 states, 2 users; each `watch` value | W3.6.1 |
| Counts | equal to list totals; one query | W3.6.2 |
| Schema | `init_db` twice is a no-op; old rows read `[]` | W3.3.2 |
| Probe | fake probe returns tracks; failed probe stores `[]`; timeout stores `[]` | W3.3.3 |
| Sidecar | reply link; base-name link; no match refused; duplicate refused | W3.3.4 |
| Subtitle route | SRT to WebVTT fixture; 404 for another user's file; 404 for an unknown track | W3.3.5 |
| Contract | fixtures match models (drift test) | W3.1.2 |

## 7. Open items (owner)

- W-D21: decided 2026-12-15 to start with (c) (list tracks, play the default). The spike tests (a) and (b); the spike report proposes the alternative if neither is reliable.
- W-D22: decided 2026-12-15 to ship sidecar files first. Embedded tracks only if the spike fits and the owner agrees.
- W-D23: decided 2026-12-15, both methods, reply-based association first.
- The spike thresholds (approved 2026-12-15, W-D28): probe peak memory under 64 MB; playback startup impact under 1 s. The spike samples are `test5.mkv` and a locally remuxed MP4 without faststart.
- Schema change list (section 4): approved 2026-12-15.

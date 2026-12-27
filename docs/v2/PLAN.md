# Hearth Play V2 — Master Plan (Parts 1–3, plus Deployment and Test Program)

Status: **Plan for approval.** Baseline: `frontend-production` at `7529959` (PR #82 merged). Owner: Earuva Teja. Executor: AI agent under `AGENT.md`.

This is the single roadmap. Each part ends in a **freeze**: the part is locked, and later changes need a new task ID. Work moves strictly forward through the parts unless a dependency is noted.

Companion documents:
- `AGENT.md` — rules for agents (repository root).
- `docs/v2/PROGRESS.md` — live status of every task ID.
- `docs/v2/DESIGN.md` — tokens, backgrounds, navbar, footer, cards.
- `docs/v2/TEST_PLAN.md` — test layers, cases, gates, benchmarks.
- `docs/v2/DEPLOY.md` — production deployment and cutover.
- `docs/v2/DEVELOPER_MANUAL.md` — how to set up, run, and change the code.
- `docs/v2/OWNER_ACTIONS.md` — the owner's chronological checklist.
- `docs/v2/HANDOVER.md` — current system state, architecture, known issues.

---

## 1. Goals and scope

**Goals**
1. Login, home and player are production-grade: correct, fast, accessible, and tested.
2. Dark theme is the default; light and dark are both designed and frozen.
3. Video starts quickly and plays smoothly on phone, laptop and TV remote.
4. Hearth Play is live on `hearth.pages.dev`, with the backend on the VPS, and the legacy `teleplay.pages.dev` retired after a watch period.

**In scope:** login, home, media player, backend auth and streaming, database schema changes needed for these, deployment and cutover, the test program, and documentation.

**Out of scope for V2:** folders, rename and move, QR codes, public share links, transcoding, Android app, Redis, multiple backend workers, server-side playback-track selection beyond what `U3` decides.

## 2. Parts and task tree

| Part | Task | Title | Depends on |
|---|---|---|---|
| — | `U0` | Baseline, audit, documentation rebuild | — |
| 1 | `U1` | Login page (backend, states, performance, tests, freeze) | `U0`, `U5.1` |
| 2 | `U2` | Home page (design, loading, themes, library, delete, performance, tests, freeze) | `U1` frozen |
| 3 | `U3` | Media player (audit, formats, tracks, subtitles, streaming, controls, tests, freeze) | `U2` frozen |
| 4 | `U4` | Deployment, cutover, decommission, release | `U1`–`U3` frozen |
| — | `U5` | Test program and quality gates (runs alongside all parts) | `U0` |
| — | `U6` | Documentation and handover maintenance (continuous) | `U0` |

Order of execution: `U0` → `U5.1` → `U1` → `U2` → `U3` → `U4` → go-live → `U6` handover. Each part writes its tests first (see `TEST_PLAN.md`), then the fix, then the gate.

---

## 3. Task definitions

Status values and their meaning are in `AGENT.md` section 4. The live status of each row is in `PROGRESS.md`.

### U0 — Baseline, audit, documentation rebuild

| ID | Task | Acceptance |
|---|---|---|
| U0.1 | Repository audit (backend, frontend, deploy, ops) | Facts recorded in `HANDOVER.md` with file references. Done. |
| U0.2 | Rebuild the document set under `docs/v2/` and `AGENT.md` | Every document in the companion list at the top of this file exists and cross-links. |
| U0.3 | Retire superseded root planning files | Root `PLAN.md`, `PROGRESS.md`, `HANDOFF.md` replaced by pointers. Remaining legacy docs listed under decision `O-8`. |
| U0.4 | Owner decisions register agreed | Every `O-n` in section 4 answered or accepted by default. |

### U1 — Part 1: Login page

**U1.1 Backend authentication hardening**

| ID | Task | Acceptance |
|---|---|---|
| U1.1.1 | Fix guest `logout-all` (bug B-1) | A guest cannot sign out other guests. Test fails before, passes after. |
| U1.1.2 | Audit rate limiting: device and IP buckets, reset on success, `Retry-After`; decide the account-lockout policy | Limits match documented values (B-10). Covered by tests, including IP rotation, device-id spoofing and window reset. Account-lockout default: no permanent lock on a family account (it would lock out family members); lockout is by device and IP window only. |
| U1.1.3 | Refresh token policy (decision `O-4`): rotation with reuse detection, or documented acceptance | Chosen behaviour implemented or accepted in writing; tests for expiry, reuse, logout. |
| U1.1.4 | Login-code TTLs read from config (bug B-12), or the unused settings removed | No validated-but-unused setting remains. |
| U1.1.5 | Error contract: stable codes for invalid code, expired code, PIN wrong, guest disabled, rate limited, service unavailable, device limit | One documented error shape; contract tests against the frontend's `api.ts` mapping. |
| U1.1.6 | Timeouts and dependency failure handling on `/auth/*` (database and Telegram) | Requests return 503 with code, never hang past 10 s, never leak internals. |
| U1.1.7 | Constant-time comparisons and no PIN or code in logs | Log scan test: no code or PIN in logs during tests. |
| U1.1.8 | CSRF and replay review. Bearer-header auth needs no CSRF token, but confirm no cookie-based auth is added. Confirm stream tokens are bound to one file and expire | Written review in `HANDOVER.md`; tests for scope and expiry (`T-U1.1.8-01`, `-02`). |

**U1.2 Frontend login states and loading**

| ID | Task | Acceptance |
|---|---|---|
| U1.2.1 | Client-side attempt feedback and cooldown (bug B-9) aligned with server limits | The UI shows the cooldown from `retry_after_seconds`; no client-only lock that can strand a user. |
| U1.2.2 | Offline, timeout and 5xx paths (no silent failure, no duplicate toast) | Each path has one message, one recovery action, announced to screen readers once. |
| U1.2.3 | Deterministic loader on submit, retry and background refresh | Spinner and disabled controls behave the same every time; no stale state after retry. |
| U1.2.4 | Copy consistency: move hard-coded strings to `loginText.ts`, remove unused copy | One source for all login copy; no unused exports. |
| U1.2.5 | Keyboard, TV D-pad and touch parity for the PIN and code keypad | All keys reachable; focus visible; numeric keypad works on TV. |
| U1.2.6 | Deep-link `?code=` flow reviewed (cooldown passed through; URL cleaned) | Code is never kept in the address bar or history after use. |

**U1.3 Login performance and tokens**

| ID | Task | Acceptance |
|---|---|---|
| U1.3.1 | Measure: time to first render, time to interactive, bundle size, font and image weight on throttled networks | Numbers recorded in `TEST_PLAN.md` benchmarks. |
| U1.3.2 | Remove render-blocking external fonts on the login path (bug B-20; decision `O-13`) | No third-party request before first render. |
| U1.3.3 | Move login styles to shared tokens (`DESIGN.md` section 15) | No duplicate colour values in `login.css`. |
| U1.3.4 | Background per `DESIGN.md` section 5 (static asset with fallback) | No canvas, no animation; `loginScene.js` removed if unused. |
| U1.3.5 | Session bootstrap: `GET /auth/me` on a token, timeout 10 s, one refresh attempt, no waterfall | Single critical request on warm start; measured. |
| U1.3.6 | Backend verification overhead: measure the cost of code and PIN verification (HMAC, database round trips) and remove unneeded queries | Login server-time p95 target in `TEST_PLAN.md` section 7 met on the VPS. |
| U1.3.7 | Split the login route out of the app bundle (decision 20-12-2026, K-23): login loads only its own code; the rest of the app loads after sign-in or when opened | Login initial JS, gzip, ≤ 130 KB (`TEST_PLAN.md` section 7); phone keypad ready ≤ 3.0 s re-measured with the U1.3.1 method. |
| U1.3.8 | Sign-in background scene restored (owner decision `O-17`): the static gradient stays; a reduced ASCII field (`#`, `%`, `@` only) and the event-label rail return; both are cut out of the header, headline, instruction, TV hint, PIN card and footer (rail ported from the owner's reference `hearth-login-v2.html`: desktop chips sharp and cut at the blocks; phone strips blur 1.4 px, rows 1.6 px; header and footer cards widened, see PROGRESS); the centre loader gets one short 4 px entrance rise (transform only, text never faded) | Text blocks and PIN card at the production positions (`TEST_PLAN.md` T-U1.3.8-08); phone and laptop keypad ready not worse than production; no long tasks while the scene runs. |

**U1.4 Login tests and freeze**

| ID | Task | Acceptance |
|---|---|---|
| U1.4.1 | Backend contract and security tests for every U1.1 item | Test cases listed in `TEST_PLAN.md`; all pass. |
| U1.4.2 | Frontend unit and component tests for every U1.2 item | All pass. |
| U1.4.3 | Playwright end-to-end suite for login (desktop, tablet, phone portrait and landscape, TV) | All pass; no external network dependency. |
| U1.4.4 | Network fault injection suite (offline, slow, dropped, 5xx, timeout) | All pass. |
| U1.4.5 | Accessibility checks (axe, keyboard, contrast) | Zero serious or critical violations. |
| U1.4.6 | Freeze | Gate G-U1 passed, owner signs off, part frozen in `PROGRESS.md`. |

**Gate G-U1 (login frozen when all true):** U1.1–U1.4 Done and Verified; zero open blockers; benchmark targets in `TEST_PLAN.md` met; owner sign-off in `OWNER_ACTIONS.md`.

### U2 — Part 2: Home page

**U2.1 Design: background, navbar, footer, cards**

| ID | Task | Acceptance |
|---|---|---|
| U2.1.1 | Light background asset set (AVIF, WebP, portrait crop) from the owner-approved source | Sizes and weights per `DESIGN.md` section 5; visually approved. |
| U2.1.2 | Dark background asset set | Same as U2.1.1, dark theme. |
| U2.1.3 | Navbar design for both themes, with contrast checks | `DESIGN.md` section 6 colours verified by script; approved. |
| U2.1.4 | Footer design for both themes | `DESIGN.md` section 7; approved. |
| U2.1.5 | Card design for both themes (surface, border, focus, progress, selected) | `DESIGN.md` section 8; approved. |
| U2.1.6 | Token consolidation (`index.css` and `home.css` into one token file) | No duplicate tokens; G-D1 passes. |
| U2.1.7 | Design review at all viewports and themes | G-D2 and G-D5 passed. |

**U2.2 Post-login loading experience**

| ID | Task | Acceptance |
|---|---|---|
| U2.2.1 | Skeleton library grid matching the card count per breakpoint | No layout shift when content arrives (CLS measured). **Done (U2.2 PR):** 4, 6, 8, 10 placeholders at phone, tablet, narrow laptop, laptop and TV; CLS measured at 0 on laptop (O-38). |
| U2.2.2 | Replace the fixed 1.9 s sign-in hold with a minimum of 650 ms plus real readiness (decision `O-3`) | Transition ends when data is ready, never before the minimum. **Done (U2.2 PR):** the transition waits for the library chunk and the first page of files (prefetched with the library's own query key), with a 650 ms minimum and a 10 s cap (O-38). |
| U2.2.3 | Boot timeout and fallback UI (10 s, retry, offline message) | Each fallback has one action; tested with fault injection. **Done (U2.2 PR):** offline shows its own message (`navigator.onLine`); the single action is Try again; tests cover offline, an unreachable server and a server that never answers (O-38). |
| U2.2.4 | Progress indicator for background fetches (navbar top bar) | Visible only while fetching; never blocks the page. **Removed (owner, 22-12-2026):** the top bar already has a loading line (the corner loader), so no second line is added. The indicator is the existing one. |

**U2.3 Themes**

| ID | Task | Acceptance |
|---|---|---|
| U2.3.1 | Dark is the default on first visit | **Done (U2.3 PR):** a clean profile opens dark; the attribute is set before first paint (T-U2.3.1-01; `O-12`, `O-39`, `O-40`). |
| U2.3.2 | Instant switch with no reload; persists in `hearth_theme` | **Done (U2.3 PR, follow-up PR):** the switch changes the page in place; a reload in the same tab keeps it; a new tab starts dark; open tabs follow each other (T-U2.3.2-01; `O-39`, `O-40`). |
| U2.3.3 | No flash of wrong theme on load (inline script in `index.html`) | **Done (U2.3 PR):** signed-in visitors get the saved theme before paint; the boot screen, loader and transition use the theme palette (T-U2.3.3-01; `O-39`).
| U2.3.4 | Login follows the saved theme | **Done in the follow-up PR, design sign-off pending (`O-40`, gate `G-U1`):** the sign-in screen is always dark (owner option b). Every sign-in and sign-out resets the choice to dark (T-U2.3.4-01, T-U2.3.5-01). |

**U2.4 Library: lists, search, filters, cards**

| ID | Task | Acceptance |
|---|---|---|
| U2.4.1 | Server-side search, filters (All, In progress, Unwatched, Watched), sort | Query plan reviewed; indexes exist for the used filters (see `U4.6`). |
| U2.4.2 | Pagination with stable order and no duplicates or gaps across pages | Test with inserts during paging. |
| U2.4.3 | Remove legacy folder delete type and dead code (B-18) | No reference to folders in UI or types. |
| U2.4.4 | Speed list single source (B-18) | One list in one module. |
| U2.4.5 | Card rendering: lazy images, aspect ratio, skeleton, thumbnail preference | No layout shift; images load on demand. |
| U2.4.6 | Empty, no-results and error states | Each has title, sentence and one action. |

**U2.5 Delete flows (single and batch)**

| ID | Task | Acceptance |
|---|---|---|
| U2.5.1 | Batch delete removes deleted cards on every page (bug B-3) | Test on page 2 and 3. |
| U2.5.2 | Delete confirmation modal: focus trap, Escape, busy state, error and retry | Tested with keyboard and touch. |
| U2.5.3 | Server removes the record and the Telegram storage message, and reports partial failure | DB and channel state verified by integration test with fake Telegram; partial failure shows which items failed. |
| U2.5.4 | One toast per outcome, no duplicates | Tested. |
| U2.5.5 | Admin-only enforced on backend (guest gets 403) | Contract test. |

**U2.6 Playback entry from home**

| ID | Task | Acceptance |
|---|---|---|
| U2.6.1 | Hover and focus prewarm must not create playback sessions (bug B-6) | No device slot used by hover; test. |
| U2.6.2 | Every card opens a playable source or a clear error; zero broken sources in the library test | Library fixture test with every supported format. |

**U2.7 Performance and cleanup**

| ID | Task | Acceptance |
|---|---|---|
| U2.7.1 | Remove the animated home background canvas (bug B-19) | No `requestAnimationFrame` loop on home. |
| U2.7.2 | Library API latency and payload budget | Targets in `TEST_PLAN.md` benchmarks. |
| U2.7.3 | Cache headers for thumbnails and static assets | Verified on the production response headers (owner check in `DEPLOY.md`). |
| U2.7.4 | Remove dead code listed in B-18 | Dead-code scan clean; build clean. |

**U2.8 Home tests and freeze**

| ID | Task | Acceptance |
|---|---|---|
| U2.8.1 | Backend contract tests for listing, metadata, watch state, delete | Pass. |
| U2.8.2 | Database integrity tests (delete removes rows and dependents) | Pass. |
| U2.8.3 | Frontend unit and component tests | Pass. |
| U2.8.4 | Playwright suite: theme toggle, delete flows, loading and error states, three viewports, both themes | Pass. |
| U2.8.5 | Visual comparison for both themes against approved screenshots (G-D2) | Pass. |
| U2.8.6 | Accessibility and performance checks | Pass. |
| U2.8.7 | Freeze | Gate G-U2 passed; owner signs off. |

**Gate G-U2:** U2.1–U2.8 Done and Verified; G-D1 to G-D5 pass; zero open blockers; owner sign-off.

### U3 — Part 3: Media player

**U3.1 Audit and reproduction**

| ID | Task | Acceptance |
|---|---|---|
| U3.1.1 | Reproduce playback failures by format (MP4/H.264/AAC, MKV, HEVC, AC3, WebM) on Chrome desktop, Edge, Android Chrome, and a TV browser | Compatibility matrix recorded in `TEST_PLAN.md`. |
| U3.1.2 | Measure time to first frame, rebuffer count and seek latency | Baseline recorded. |

**Execution order (set 24-12-2026).** U3.1 (done) → U3.2 (next) → U3.3 → U3.4 → U3.5 → U3.6 → Gate G-U3. Each sub-task is small enough for one PR. The owner merges the PRs one after another, in this order. Nothing before U3.2 (Parts U0–U2 and U3.1) is changed by this plan. Items tagged **[HAR]** come from `docs/HAR_AUDIT_REPORT.md` (FP numbers in brackets). Items tagged **(owner)** need an owner action or decision. Decisions are in the decision register (O-48 to O-54).

**U3.2 Tracks and subtitles**

| ID | Task | Acceptance |
|---|---|---|
| U3.2.1 | Audio track selection (B-4): `audio=` is ignored by the backend, but the player shows a selector that does nothing. Owner decision O-49 asks for working switching. | Behaviour matches O-49. Implemented on `u3-2-multi-audio` per O-55 option C: default track on the direct `<video src>`; other tracks through `GET /api/stream/{id}/remux` (FFmpeg copy remux, fragmented MP4, MSE). Desktop Chrome verified; Android and Tizen pending owner device checks (OWNER_ACTIONS N). |
| U3.2.1.1 | Owner decision O-49. The owner rule says multi-track shows options, but the current stream (one file, no FFmpeg, no HLS) cannot switch tracks in the browser (U3.1: first track only). Options: (a) "Original" only, other tracks listed as information; (b) remux per track (needs FFmpeg, not allowed now). | O-49 accepted by the owner before U3.2.1.2. (owner) |
| U3.2.1.2 | Backend: `routers/streaming.py` takes only `t` and `download`; `audio=` is dropped silently. Per O-49, either reject an unsupported `audio` value with a clear response, or stop sending it. No silent ignore. | Pytest: `audio=1` on a multi-track file gives the defined response, not the first track silently. |
| U3.2.1.3 | Player: `withAudio` (`MediaPlayer.tsx:1120–1125`) sends `audio=` only if O-49 allows it. The track menu follows O-49. `audioIndex` is saved only when it takes effect (`MediaPlayer.tsx:875`). | Playwright: the menu matches O-49 for single-track and multi-track fixtures. |
| U3.2.2 | Subtitle English rule (B-5): one rule in backend and player. Original owner rule: English only. **Superseded 27-12-2026:** the owner asked for every available subtitle and every audio track to be listed. The English-only rule and its helper are removed; see the `feat/v2-playback-audio-subtitles` PR. Originally done on branch `u3-2-tracks-subtitles`. | Backend and player agree on "every track listed"; tests on both sides. |
| U3.2.2.1 | Write the rule once: language tags `en`, `eng`, `english` (`backend/app/subtitles.py:36`) and the label rule in `is_english_subtitle` (`subtitles.py:39–51`). List every accepted form in `TEST_PLAN.md`. | Rule written in `TEST_PLAN.md` and in the `subtitles.py` docstring. |
| U3.2.2.2 | Backend: the rule already filters the list (`services.py:63`). Check that the serve route (`routers/files.py:406`) applies the same rule, so a non-English track cannot be fetched by id. | Pytest: a non-English sidecar is not listed and returns 404 when requested by id. |
| U3.2.2.3 | Player: replace the local rule (`MediaPlayer.tsx:1847–1848`, which matches the language tag or the exact label `english` only) with the same rule as the backend, including the `english ` label-prefix case (`subtitles.py:51`). | Vitest: the same cases as U3.2.2.2 pass. |
| U3.2.3 | Embedded subtitles (B-22): `source="embedded"` exists in the model and schema (`models.py:182`, `schemas.py:228`) with no extraction code. Owner decision O-50 keeps it and asks for real support. | Embedded English tracks detected, served and listed per O-50. Implemented on `u3-2-embedded-subs`: detection in the upload probe; extraction at upload for Matroska files with English text tracks (one streamed read, WebVTT, shared FFmpeg slot); stored as `source="embedded"` rows; a sidecar with the same label hides the embedded copy. Not backfilled. Owner checks in OWNER_ACTIONS O. |
| U3.2.3.1 | Owner decision O-50 (agent recommendation: remove the `embedded` value from write and list; keep the column, so no migration). Extraction needs a parser or FFmpeg, which is not allowed now. | O-50 accepted. (owner) |
| U3.2.3.2 | Implement O-50: reject `source="embedded"` on write, list sidecars only, add tests. | Pytest pass. |
| U3.2.4 | Track labels and subtitle rendering | Visual check at three viewports. |
| U3.2.4.1 | Audio label format: language name, codec, channel layout (from `audio_tracks`). | Unit test of the label function. |
| U3.2.4.2 | Subtitle size and position on phone, laptop and TV. | Screenshots at 390×844, 1280×800 and 1920×1080 approved by the owner. (owner) |
| U3.2.5 | Fallback when tracks or subtitles are missing or fail to load | No error card for a missing optional track. |
| U3.2.5.1 | A missing or failing subtitle or audio track: no error card. Playback continues with "Off" or "Original", and a short note. | Playwright: a subtitle 404 does not show the error card. |
| U3.2.5.2 | Silent-audio detection (B-30, found in U3.1): after 3 s of decoded video with 0 audio bytes, show "Audio can't play in this browser for this file." | Playwright with `h264_ac3.mkv` from the U3.1 harness: the note shows, and no error card. |

**U3.3 Format support** (starts after U3.2 is merged)

| ID | Task | Acceptance |
|---|---|---|
| U3.3.1 | Unplayable formats (B-2, B-30): decide the fallback (O-51). Options: (a) a clear message only; (b) server remux (needs FFmpeg, not allowed now). | O-51 recorded; no silent black screen. |
| U3.3.1.1 | Decision O-51: a clear message only. | Accepted by the agent under the owner's instruction (26-12-2026); owner can reverse it. |
| U3.3.1.2 | Check the "This device can't decode this file's format" message (error code 4 in `MediaPlayer.tsx:2975`) and align its wording with U3.5.7. | Playwright with a mocked HEVC source shows that message. |
| U3.3.1.3 | Device results for HEVC and AC-3 on Edge, Android Chrome and the TV browser (OWNER_ACTIONS section L). Update B-2 and B-30 with the results. | Results recorded in `TEST_PLAN.md`. (owner) |
| U3.3.2 | Media probe results stored and used by the player | `audio_tracks` used consistently. |
| U3.3.2.1 | Check that every upload stores `audio_tracks` (`media_probe.py:171–173`). `services.py:65` turns NULL into an empty list, so NULL rows (never probed) look like files with no tracks. | Count of NULL rows recorded (owner runs the query on Neon). (owner) |
| U3.3.2.2 | The player reads `audio_tracks` from the file record only. No probe runs in the playback path. | Partly met (26-12-2026): the audio-switch route reads the stored `audio_tracks` and `video_string`, so no ffprobe runs for probed files. Two exceptions remain: `measure_start` still runs one short ffmpeg and ffprobe per switch (seek accuracy), and rows probed before U3.3.2 (`video_string` NULL) still get one live probe, cached. See the exception record in OWNER_ACTIONS Q. |

**U3.4 Streaming performance, memory and session health**

| ID | Task | Acceptance |
|---|---|---|
| U3.4.1 | Byte-range streaming: chunk size, prefetch and window tuning against measurements | Time to first frame and rebuffer targets met. |
| U3.4.1.1 | Measure first byte and delivery rate per 16 MiB window on the VPS, and record duration and bitrate of the test files with `ffprobe` (HAR §5.3). | Measurements recorded in `PROGRESS.md`. (owner) |
| U3.4.1.2 | Change `MAX_WINDOW` (`routers/streaming.py:104`) or `PREFETCH_CHUNKS` (`streaming.py:61`) only on the U3.4.1.1 results. | Decision recorded; no change without measurements. |
| U3.4.1.3 | Confirm that the Telegram producer stops when the client disconnects (`backend/app/streaming.py`, `CancelledError` and `finally` handling; `routers/streaming.py`). **[HAR]** HB-2 (F-2): 43 of 85 range responses were cut short. | Test drops the connection after 32 KiB and checks that the fetch stops. |
| U3.4.2 | Byte cache memory budget against the VPS limit (risk R-1, bug B-21, decision `O-10`). The cache constants stay as the owner set them: 8 MiB per file, 10 entries, 5 minutes. | Peak memory under the service limit under load test. |
| U3.4.3 | Connection reuse and Telegram client health (concurrency default, FloodWait) | Documentation and config match; load test. |
| U3.4.4 | Stream error handling, timeouts and retry; resource cleanup on disconnect | Covered by fault-injection tests. |
| U3.4.5 | Proxy tuning: Caddy response buffering off for streams, keep-alive, no compression on media, range headers unchanged | Checked on production headers and by a range test through Caddy. |
| U3.4.6 | Hardware-accelerated playback: prefer decodable streams, detect software-only decode, record dropped frames | Decode statistics recorded; no dropped-frame regression. |
| U3.4.7 | **[HAR]** Stop and start on every reconnect (HB-3, FP-1) | Starts and stops about 1:1 across a forced reconnect; one stop per close. |
| U3.4.7.1 | Remove `attempt` from the cleanup dependencies that send the stop (`MediaPlayer.tsx:1174–1176`). A reconnect reuses the session. | Playwright: no stop request during a retry. |
| U3.4.7.2 | Dedupe the unmount stop with the cleanup stop (`MediaPlayer.tsx:1179`). | One stop per close. |
| U3.4.8 | **[HAR]** One media stream per page; abort the previous request on a source change (HB-6, FP-2) | At most 2 concurrent `/api/stream` requests per page during file switches. |
| U3.4.8.1 | On file or attempt change, detach the old source before setting the new one (`video.removeAttribute('src'); video.load()`). | U3.1 harness concurrency check passes. |
| U3.4.8.2 | Development-only logging of `loadstart` and `emptied` with `currentSrc`, for diagnosis. | Console check in development builds. |
| U3.4.9 | **[HAR]** Stream first byte and per-request auth cost (HB-4, FP-3) | p50 first byte under 1 s for a warm stream. |
| U3.4.9.1 | Deploy PR #149 (`Server-Timing`) to the VPS after owner approval; read the `stream start … first_byte=` log line. | Numbers recorded in `PROGRESS.md`. (owner) |
| U3.4.9.2 | Stop calling `select(User)` on every request (`backend/app/auth.py:474`, inside `get_current_user` at line 438): verify the user state from the token claims with a short cache. Security review first; token version and revocation must still work. | Revocation test passes; latency re-measured. |
| U3.4.9.3 | **[HAR]** Login code check latency (HB-11, FP-17): re-measure after U3.4.9.2. | p50 under 1 s. |
| U3.4.10 | **[HAR]** Progress save cadence and slow writes (HB-5, FP-7) | Writes per 10 min of playback: 60 → 20. |
| U3.4.10.1 | Change the 10-s save interval (`MediaPlayer.tsx:2098–2100`) to 30 s. Add an immediate save on seek. Keep the unmount save, the `pagehide` and hidden-tab flush, and the 60-s pause save. | Resume position still within 1 s (U3.5.3 tests). |
| U3.4.11 | **[HAR]** Heartbeat gaps of 46–68 s instead of 20 s (HB-9, FP-9) | Gaps of 25 s or less in a 10-min playback test; no 410 during playback. |
| U3.4.11.1 | Find the cause: stream queueing on the same HTTP/2 connection, background-tab throttling, or the heartbeat timer in `MediaPlayer.tsx` (locate with grep for `heartbeat`). | Cause recorded in `PROGRESS.md`. |
| U3.4.11.2 | Move the heartbeat to its own timer that does not wait for media. Check the session TTL is longer than two heartbeat intervals (`config.py:297` guard). | Test passes. |
| U3.4.12 | **[HAR]** Playback-count poll every 20 s (HAR §2.3, FP-6) | About 15 polls per 15 min, not 45. |
| U3.4.12.1 | Raise the interval to 60 s, or stop polling when no playback is active (`web/src/lib/api.ts:1026–1037`). | The count still updates within a minute. |
| U3.4.12.2 | **[HAR]** No retry on 4xx for counts; the 422 on `/api/files/counts` is not retried (HB-1, F-1, FP-5). The count retry is `retry: 1` at `web/src/lib/api.ts:821`. | A 4xx response is returned once, with no retry. |
| U3.4.13 | **[HAR]** Library fetched about ten times on first load (HB-12, FP-8). This touches U2 Home code, so run the U2.8 specs after the change. | First-load `/api/files` requests ≤ 2. |
| U3.4.13.1 | Find the effects and query-key changes that refetch on load; use one query per (sort, search, filter). | React Query Devtools log recorded in `PROGRESS.md`. |
| U3.4.14 | **[HAR]** Short browser cache for the stream head probe on reopen (HAR §5.2, FP-16). Cache limits unchanged. | A reopen of the same file within 60 s makes no head-probe request. |
| U3.4.15 | **[HAR]** Conditional caching (ETag) on API lists (FP-15, HAR §3.5). | Repeat list request returns 304 when unchanged. |

**U3.5 Playback controls and session**

| ID | Task | Acceptance |
|---|---|---|
| U3.5.1 | Device slot limit and heartbeat behaviour verified; kick works | Two-device test. |
| U3.5.2 | Stream token in the query string (B-7, O-5): shorter lifetime, renewal, no long-lived URLs | Chosen approach implemented; tokens expire per policy. |
| U3.5.3 | Resume position saved and restored accurately | Seek and resume tests at 1 s tolerance. |
| U3.5.4 | Quality menu (Auto, Original), speed list, picture size | Behaviour per O-52; tests. |
| U3.5.4.1 | **[HAR]** Auto and Original request the same stream (HB-7, FP-10). Per O-52: hide the control (likely, since no lower-bitrate source exists without FFmpeg), or implement one. | O-52 accepted; the control matches it. (owner) |
| U3.5.5 | Gestures on touch (brightness, volume, seek, hold to 2×) and touch lock | Tested on phone emulation. |
| U3.5.6 | TV D-pad navigation in the player | Keyboard map tested. |
| U3.5.7 | Error card and recovery (network drop, 404, 401, 503) | Each case has one message and one action. |
| U3.5.7.1 | **[HAR]** "Playback interrupted" appears after 20 s of buffering (`STALL_RECONNECT_MS`, `MediaPlayer.tsx:329`). After U3.4.7 removes the churn, define one message and one action (retry, or close). Keep 20 s unless U3.4.1.1 shows otherwise. | Test: one message and one action for a stall. |
| U3.5.8 | Dead code and duplicated helpers removed (B-18) | Dead-code scan clean. |
| U3.5.7.2 | **[HAR]** Batch-delete partial failure shows the reason (HB-10, F-10, FP-12). Verify only. | A partial delete shows which items failed and why. |

**U3.6 Player tests and freeze**

| ID | Task | Acceptance |
|---|---|---|
| U3.6.1 | Backend streaming contract tests (range requests, HEAD, 416, auth) | Pass. |
| U3.6.2 | Seek and resume accuracy tests | Pass at 1 s tolerance. |
| U3.6.3 | Audio and subtitle switching tests (per O-49 and O-50) | Pass. |
| U3.6.4 | Network drop and recovery tests | Pass. |
| U3.6.5 | Cross-device UI tests (phone, laptop, TV viewport, touch, D-pad) | Pass. |
| U3.6.6 | Benchmarks: time to first frame, rebuffer, seek latency | Targets met (`TEST_PLAN.md`). |
| U3.6.7 | Freeze | Gate G-U3 passed; owner signs off. |
| U3.6.8 | **[HAR]** Regression run: the HAR-fix tests (U3.4.7–U3.4.14) and the U3.1 harness in one run | Pass. |

**Gate G-U3:** U3.1–U3.6 Done and Verified (including every U3.2 to U3.5 sub-task); benchmark targets met; zero open blockers; owner sign-off.

**Status 26-12-2026:** U3.6.1–U3.6.6 and U3.6.8 are verified in the local lab (`TEST_PLAN.md`, U3.6 results). Still open for the gate: the owner-network benchmark (U3.6.6 on real devices and the VPS path), U3.6.7 freeze and owner sign-off, and the partial U3.4 items (U3.4.1–6, U3.4.8, U3.4.9, U3.4.11.2, U3.4.14, U3.4.15) and U3.5 items recorded in `PROGRESS.md`. The gate is not passed.

### U4 — Deployment, cutover and release

| ID | Task | Acceptance |
|---|---|---|
| U4.1 | Environment audit: `.env.example` complete and correct (B-11, B-13); required and optional keys documented | Every key read by `config.py` is listed with a correct default. |
| U4.2 | CORS and origins for `hearth.pages.dev` and preview origins (documented in `DEPLOY.md`) | Preflight test passes against the staging backend (owner action). |
| U4.3 | Cloudflare Pages project `hearth`, production branch decision (`O-1`), build settings, `VITE_API_URL` | Preview build works end to end (owner action with agent checklist). |
| U4.4 | VPS: Caddy, systemd unit, memory limits, WARP and DNS64 path, firewall (B-25, `O-7`) | Health checks pass; memory within limits under load test. |
| U4.5 | DuckDNS record and update job verified: resolve the name from two networks, check the update job's last successful run | Both resolve to the VPS address; update job logs success. |
| U4.6 | Database: remove boot-time schema changes from the normal start (B-8), explicit migration script with a dry run, indexes for the library queries | Migration applied on staging copy; rollback documented. |

**U4.6 status 26-12-2026:** code done on `v2-backend-vps-fixes`: boot makes no schema changes (`init_db` is data only); the steps are explicit and idempotent (`scripts/migrate_schema.py`, dry run first). Open for the gate: the dry run on production (OWNER_ACTIONS R10), and a migration run on a Neon copy with a rollback note (owner). The index items are unchanged. The gate is not passed.
| U4.7 | Backups: Neon dump script verified, restore tested on a copy, and a daily schedule decided and installed (the runbook installs none today) | Restore test recorded; schedule decision recorded in `OWNER_ACTIONS.md` C7. |
| U4.8 | Monitoring: health endpoints, log review, uptime check (owner setup) | Documented in `DEPLOY.md`. |
| U4.9 | Cutover to `hearth.pages.dev` and smoke test on production | Smoke checklist passes (login, library, playback, delete-in-staging only). |
| U4.10 | Decommission `teleplay.pages.dev` after a 7-day watch period (owner action) | Owner confirms; project deleted by owner. |
| U4.11 | Release tag `v2.0.0` on the agreed branch (owner action) | Tag exists; release notes in `PROGRESS.md`. |
| U4.12 | Legacy redirect: `teleplay.pages.dev` sends visitors to `hearth.pages.dev` until decommission (decision `O-15`). Cloudflare redirect rules do not apply to `pages.dev`, so the redirect ships in the legacy build's `_redirects` through a reviewed pull request | Opening the legacy URL lands on `hearth.pages.dev` with a redirect response, checked with `curl`. |
| U4.13 | **[HAR]** Live backend version and redeploy: confirm the VPS runs code that has the `/api/files/counts` route (HB-1, FP-4). Redeploy only after owner approval. | `curl` on the production API returns 200 for `/api/files/counts`; owner confirms the deployed commit. (owner) |
| U4.14 | **[HAR]** Page host and CORS: security headers (FP-11); immutable caching for hashed assets in `web/public/_headers` (FP-13); explicit CORS `max_age` and fewer preflights (FP-14, decision O-53). | Headers checked with `curl -I`; hashed assets return `immutable`; preflight count reduced in a 10-min session. (owner for Cloudflare and VPS settings) |

**Gate G-U4:** U4.1–U4.9 and U4.12 Verified; owner has performed the owner actions in `OWNER_ACTIONS.md` in order; rollback path tested.

### U5 — Test program and quality gates

| ID | Task | Acceptance |
|---|---|---|
| U5.1 | Test strategy and harness: fix the Playwright executable setup, remove the external font dependency from tests, add Node version pin (`.nvmrc`) | `TEST_PLAN.md` harness section implemented; fresh clone runs. |
| U5.2 | Legacy test triage: keep, rewrite, or retire each existing test (`TEST_PLAN.md` section 9) | Triage table complete; retirements logged. |
| U5.3 | Backend test suite rebuilt per part | Pass. |
| U5.4 | Frontend unit suite rebuilt per part | Pass. |
| U5.5 | Playwright suites per part, with viewport projects (phone, tablet, laptop, TV, landscape phone) | Pass. |
| U5.6 | Manual test scripts for owner checks on real devices | `TEST_PLAN.md` section 8. |
| U5.7 | Accessibility automation and contrast script | Pass. |
| U5.8 | Benchmark harness and recorded baselines | Numbers in `TEST_PLAN.md`. |
| U5.9 | Lint, typecheck, build and dead-code checks in one command | One command, zero warnings. |
| U5.10 | Repository cleanup: unused assets (for example `web/src/assets/logo.png` if still unreferenced), dead code, unused scripts, redundant config, `.gitignore` gaps (B-26), stale comments (B-17) | Dead-code and unused-file scan clean; every removal listed in `PROGRESS.md`. |

### U6 — Documentation and handover (continuous)

| ID | Task | Acceptance |
|---|---|---|
| U6.1 | Keep all `docs/v2` documents in sync per `AGENT.md` section 5 | Checked at every part freeze. |
| U6.2 | Handover package at each freeze: state, decisions, risks, next steps | Written into `HANDOVER.md`. |
| U6.3 | Final consistency review before go-live | No stale references (`grep` gate). |
| U6.4 | **[HAR]** Analysis tool: derive domain roles from the path and not from the origin; `/api/*` is the app's own backend (FP-18). | Re-run of the HAR analysis labels every `/api/*` call as first-party. |

---

## 4. Decision register

Status: **all 16 decisions accepted on 19-12-2026** at the agent's recommended option. The owner said: "go as you recommend". Where a decision needs measurement, the agent decides from the measurement and records it in `PROGRESS.md`.

| ID | Decision | Accepted option | Needed before |
|---|---|---|---|
| O-1 | Production branch for Pages and backend release | (a) Pages builds the frontend from `frontend-production`; the backend release is tagged on `main` | U4.3 |
| O-2 | Background implementation | (a) static image with CSS fallback | U2.1.1 |
| O-3 | Sign-in transition timing | (a) minimum 650 ms plus real readiness. Implemented in U2.2.2 (O-38). | U2.2.2 |
| O-4 | Auth token lifetime and refresh | (b) V2 keeps the 7-day access token in `localStorage` with reuse-safe logout; rotation with reuse detection is planned for V2.1 | U1.1.3 |
| O-5 | Stream token lifetime (in URL) | (a) 2 h with renewal through the heartbeat, confirmed by measurement in U3.5.2. **Superseded 26-12-2026 by owner decision: keep 12 h** (`STREAM_TOKEN_HOURS=12`, the default). No renewal or reconnect logic is added for token expiry; the 12-hour lifetime is intentional for this personal, self-hosted app. VPS env to be checked (owner). | U3.5.2 |
| O-6 | Concurrent stream limit scope | (a) household-wide, 2 devices | U3.5.1 |
| O-7 | Python runtime | (a) 3.13, if the VPS check in U4.4 passes; otherwise 3.11 | U4.4 |
| O-8 | Retire legacy docs and remote branches | Retire the legacy docs after U4.9; prune remote branches only from an owner-approved list | U4.9 |
| O-9 | Legacy tests | Retire legacy design-comparison and visual specs when replaced; keep backend pytest until replaced | U5.2 |
| O-10 | Byte cache memory budget | Decided from the U3.4.2 load test; the agent records the chosen budget in `PROGRESS.md` | U3.4.2 |
| O-11 | Rate-limit and playback state storage | (a) in-process, single worker | U1.1.2 |
| O-12 | Default theme when nothing saved | (a) always dark | U2.3.1 |
| O-13 | Fonts | (a) self-hosted | U1.3.2 |
| O-14 | Brand assets | Current assets stay until the owner supplies final files | U2.1.3 |
| O-15 | Legacy redirect from `teleplay.pages.dev` | (a) 301 redirect to `hearth.pages.dev` through a reviewed PR to `frontend-production` | U4.12 |
| O-16 | Daily Neon backup schedule | (a) daily cron for `deploy/backup-neon.sh` with 30-day retention | U4.7 |
| O-17 | Sign-in background motion (owner, 20-12-2026) | (a) keep the static gradient, restore the reduced `#%@` field and the event rail, blur or cut them under the text and the PIN card | U1.3.8 |
| O-18 | Phone keypad-ready target (owner, 21-12-2026, K-23) | Accepted at about 3.9 s on Slow 4G with 4× CPU; the 3.0 s target is retired for the login screen. No further JS work for this target. | U1.3.7 (closed) |
| O-19 | Desktop login rail: four tracks (owner, 21-12-2026, PR #109; revised the same day after review) | Four tracks on laptop, TV and other desktop sizes, not two: the top lane, a track above the headline, the middle lane, and the track two steps below the middle lane. The one-step track below the middle lane is removed. Chips in one track never overlap on screen; no track runs behind the headline card. | U1.4.2 (PR #109) |
| O-21 | Desktop login text cards: blur 2 to 3 % (owner, 21-12-2026, PR #109) | The text cards of the desktop rail (not the track) are blurred by 2.5 % of the chip height: 0.70 px at 1280 x 800, 0.93 px at 1920 x 1080. Chips were sharp before. Read as a percentage of the chip height; the owner can ask for another value. | U1.4.2 (PR #109) |
| O-22 | Player unfrozen for the lint fix (K-8) | Owner approved (22-12-2026): unfreeze `MediaPlayer.tsx` only to clear the three hook warnings. No behaviour change. | K-8 |
| O-23 | Home backgrounds from the owner's uploaded images | Owner uploaded the light and dark sources (22-12-2026) with two specifications (light: icy white with two azure glows; dark: black with navy glows and a fine grain). Implement them as static images with a CSS fallback (O-2), per the specification. Use the uploads as the source; keep the specifications' colour and position rules. Resolution note: the sources are 1672 x 941 px, so the 1920 and 2560 px variants are upscaled unless the owner supplies larger files. | U2.1.1, U2.1.2 |
| O-24 | Portrait background crop | The 16:9 source cannot show both glows in a portrait strip (9:16 window = 529 of 1672 px). The portrait set keeps the upper-left glow (focal X 30 %, full height). The lower-right glow is not visible on portrait phones. Options for the owner: keep (default), or supply a portrait-specific source. | U2.1.1 |
| O-26 | Dark background smoothed, light glass header and footer (owner, 22-12-2026) | Owner asked for the dark blue shade to be smooth and lightly blurred, dark mode only. The dark image is regenerated with a median filter (5 px) and a Gaussian blur (2.0 px) to remove the rough grain; it sits on `.bg::before` with a 2 px blur. This overrides the DESIGN section 5 grain requirement for dark only. The header and footer use light glass tokens (`--glass-fill`, `--glass-edge`, `--glass-blur`, `--glass-shine`) in both themes, on all devices. Dark glass is a tinted, lighter translucent fill, not a bright one. | U2.1.6c (branch `u2-glass-smooth-dark`) |
| O-27 | Dark background smoothed further (owner, 22-12-2026, after PR #123) | Owner said the dark blue still looked rough. Second pass: median filter 7 px (was 5), Gaussian blur 3.0 px (was 2.0), CSS layer blur 3 px (was 2 px). Measured grain (std of high-pass residual) 0.41 to 0.30; mean colour shift from the source 0.66. Dark only. | U2.1.6d (branch `u2-dark-smooth-2`) |
| O-28 | Navbar colours, heights and surface (U2.1.3) | (1) Navbar text, muted, accent, border, shadow and focus ring use the DESIGN section 6.3 `--nav-*` tokens; contrast is checked by `web/scripts/check-nav-contrast.mjs` (in `npm test`), all six pairs pass (14.55, 6.75, 5.22 light; 17.95, 9.19, 8.37 dark). (2) Heights follow section 6.2: 64 px default, 56 px phone, 80 px at 1600 px and up. Phone icon buttons are 44 px (touch target). (3) Owner decided 22-12-2026: keep the approved glass blur of 22 px; the 8 px limit in section 6.3 is not applied. (4) Owner decided 22-12-2026: search and filter chips stay on the page in their current position; section 6.1 is not applied to them. | U2.1.3 (PR #125) |
| O-29 | Dark background third pass (owner, 22-12-2026, after PR #124: still rough) | Median filter 15 px (was 7), Gaussian blur 6.0 px (was 3.0), CSS layer blur 4 px (was 3 px). Measured grain 0.30 to 0.14; mean colour shift 0.70. Dark only. | U2.1.6e (branch `u2-bg-filters-footer`) |
| O-30 | Chip filter applied on the page as well (B-32, owner report 22-12-2026; owner confirmed the chips work on 22-12-2026 after the merge) | The owner reported the chips do not change the list on the live site. The repo backend already supports `watch`; the live backend ignores it until it is redeployed. Status: closed. The owner confirmed the chips work (22-12-2026). A VPS backend redeploy is still needed for full server-side paging (owner action, deferred). The page now applies the same watch rules to the rows it has loaded (`matchesWatch` in `FileBrowser.tsx`). If the server already filtered, nothing changes. If it did not, the list is still correct for loaded rows, and Load more fetches the rest. Full paging behaviour needs the backend redeploy. e2e: `filter chips narrow the list even when the server ignores the watch value (B-32 fallback)` on laptop and TV; the negative check fails with the filter disabled. | B-32 (branch `u2-bg-filters-footer`) |
| O-31 | Footer (U2.1.4, DESIGN section 7; owner decisions 22-12-2026) | Contents: owner wording for the brand line ("Hearth · Video Library"); release version "v2.0.0" from `package.json` (no commit id); "Back to top" (the only footer control). Sign out and the theme switch stay in the top bar only: the owner said the top bar already has them, and the footer's copies are removed on every viewport. Size: owner asked for a smaller footer; min-height is 72 px (spec 96 px) and vertical padding 16 px (spec 24 px). On phone, Back to top sits on the right. The glass surface is removed (owner, 22-12-2026: the glass looked poor in both themes). The footer uses a solid `--paper-2` surface with a `--nav-border` top hairline, no blur and no shine, in both themes. Muted text on that surface passes contrast (6.27:1 light, 8.58:1 dark, checked by `check-nav-contrast.mjs`). This replaces the DESIGN section 7 rule for a 60% alpha page surface. Because the footer now has one focusable element, the section 7 TV focus rule holds. | U2.1.4 (PR #127) |
| O-31 | Footer (U2.1.4, DESIGN section 7; owner decisions 22-12-2026) | Contents: owner wording for the brand line ("Hearth · Video Library"); release version "v2.0.0" from `package.json` (no commit id); "Back to top" (the only footer control). Sign out and the theme switch stay in the top bar only: the owner said the top bar already has them, and the footer's copies are removed on every viewport. Size: owner asked for a smaller footer; min-height is 72 px (spec 96 px) and vertical padding 16 px (spec 24 px). On phone, Back to top sits on the right. The glass surface is removed (owner, 22-12-2026: the glass looked poor in both themes). The footer uses a solid `--paper-2` surface with a `--nav-border` top hairline, no blur and no shine, in both themes. Muted text on that surface passes contrast (6.27:1 light, 8.58:1 dark, checked by `check-nav-contrast.mjs`). This replaces the DESIGN section 7 rule for a 60% alpha page surface. Because the footer now has one focusable element, the section 7 TV focus rule holds. | U2.1.4 (PR #127) |
| O-33 | Header (top bar) solid surface (owner, 22-12-2026) | The glass top bar looked poor in both themes, as the footer did (O-31). The header uses a solid `--paper-2` surface with the `--nav-border` bottom line and the `--nav-shadow` token (light only), in both themes, with no blur or shine. This replaces the DESIGN section 6.3 translucent `--nav-bg` and the glass rule from PR #123. The `--glass-fill`, `--glass-edge`, `--glass-blur` and `--glass-shine` tokens are removed, since nothing uses them. Header text and accent pass contrast on the surface (13.52, 4.59 light; 15.78, 7.36 dark; checked by `check-nav-contrast.mjs`, now 12 pairs). | U2.1.3 (PR #127, branch `u2-footer-skeleton`) |
| O-32 | Loading skeleton subtitle (owner report 22-12-2026) | While the library loads, the page subtitle is a shimmer bar, not the sentence "Everything in one place, ready when you are." The bar sits in the same line box, and on phone (two-line sentence) the skeleton keeps the two-line height, so nothing moves when data arrives. e2e: `the page subtitle is a skeleton bar while the library loads`, and the existing layout test `initial library load uses a full skeleton` on laptop, TV and phone. | U2.1.4 (PR #127) |
| O-34 | Card design (U2.1.5, DESIGN section 8; owner review pending) | Card tokens in `tokens.css`: surface `rgba(255,255,255,0.72)` light and `rgba(7,26,48,0.60)` dark; border `#D5E9FD` light and `rgba(13,68,130,0.45)` dark; shadow `0 8px 24px rgba(20,70,130,0.10)` light and none dark; progress track `--card-track`. Title and meta use the `--nav-text` and `--nav-muted` tokens; progress fill and selected ring use `--nav-accent` (solid, no glow); hover and focus ring are 2 px `--nav-focus-ring`; selected is a 3 px inset accent ring plus the check badge. Thumbnails load lazily (`loading="lazy"`). Contrast pairs for title and meta on the card surface are in `check-nav-contrast.mjs` (16 pairs pass). The owner reviewed the translucent card surface on 22-12-2026 and kept it ("good"). | U2.1.5 (branch `u2-footer-mobile-cards`) |
| O-35 | TV layout: no rail (owner, 22-12-2026) | TV uses the same grid as laptop and phone, with no horizontal rail. The rail came from the original design (W5.7 step 1, `hearth-home-v2.html`) as a flex row with scroll-snap at 1600 px and up; it is removed, so TV shows 5 columns, like laptop. TV spacing and text sizes are kept. The 6-column TV count from DESIGN section 8 is not applied (owner: same as laptop). | U2.1.5 / U2.1.7 (branch `u2-tv-no-rail-review`) |
| O-36 | Phone footer layout (owner, 22-12-2026) | On phone, Back to top sits beside the text block (brand, version, stream note) in one row, not on its own line. The text block takes the free width. The phone footer has no minimum height and 12 px vertical padding; it measures about 65 px. Laptop and TV are unchanged. | U2.1.4 (PR #128, merged; owner confirmed 22-12-2026) |
| O-37 | Design review gates (U2.1.7, 22-12-2026) | G-D1 (every token once): pass, `check-tokens.mjs`. G-D3 (contrast re-measured by script): pass for the pairs in DESIGN sections 6.3 and 8 (16 pairs, `check-nav-contrast.mjs`); the pairs in sections 3 to 5 are not in the script yet. G-D4 (background budget, no main-thread work after first paint): pass; `check-backgrounds.mjs` passes, the background layer has no canvas and no animation (checked in the browser). G-D2 (screenshots against approved review images within tolerance): NOT RUN: the approved baseline images are not in the repository or the uploads; review screenshots were taken at phone, laptop and TV in both themes. G-D5 (owner sign-off on both themes): owner action. | U2.1.7 |
| O-38 | Post-login loading, U2.2 (owner, 22-12-2026; decision O-3) | (1) The sign-in transition waits for the library chunk and the first page of files, with a 650 ms minimum and a 10 s cap; the first page is prefetched with the library's own query key (`libraryFirstPageQuery`), so the library opens on data. (2) The skeleton shows 4, 6, 8 or 10 placeholders (phone, tablet, narrow laptop, laptop and TV), matching two rows. (3) The boot fallback says "You are offline..." when `navigator.onLine` is false; the one action is Try again. (4) The background-fetch indicator is the existing top loader (corner loader). A second line was added and then removed on the owner's review (22-12-2026), so the top bar has one loader only. Tests: `e2e/visual/post-login.behaviour.spec.ts` (7 on laptop and TV, 5 on phone). The fault tests use `navigator.onLine` for offline, because Playwright offline mode also blocks the page. | U2.2 (branch `u2-2-post-login-loading`) |
| O-39 | Theme implementation, U2.3 (agent, 22-12-2026; owner request "Lets start U2.3 Themes end to end") | (1) `<html data-theme>` is always `dark` or `light` on signed-in pages, set before first paint (a `useLayoutEffect` in `useThemePref` and an inline script in `index.html`). (2) Dark stays the default when nothing is saved (`O-12`). (3) The boot screen, the loader, the transition and the sign-out screen take their palette from `--boot-*` variables, set per theme in `index.html`; without a session the boot screen stays dark, as before. (4) A `storage` event in `useThemePref` makes another open tab follow a change. Tests: `e2e/visual/themes.behaviour.spec.ts`. | U2.3 (branch `u2-3-themes`) |
| O-40 | Login follows the saved theme; dark on every visit, login and logout (owner, 22-12-2026) | Home and visit rules accepted: (1) dark is the default on every visit and after sign-in or sign-out; (2) the user can switch to light during a session; (3) a new tab starts dark, a same-tab reload keeps the choice, open tabs follow each other; (4) sign-in and sign-out reset the saved choice to dark. The sign-in-screen part of O-40 (always dark) is superseded by O-42. | U2.3.4 (follow-up PR) |
| O-41 | Duplicate colour names (owner, 22-12-2026: consolidate if the same purpose, otherwise rename) | Different purposes: the sign-in palette (`--color-*` on the sign-in root) and the home alias group in `.hb-home`. Renamed the home alias group to `--home-color-*`. No element read the alias (checked: no `var(--color-*)` outside the sign-in CSS and app-wide `index.css`), so home rendering is unchanged. Known issue K-31 closed. | Follow-up PR |
| O-42 | Sign-in screen theme (owner, 23-12-2026, supersedes the sign-in part of O-40) | (1) The sign-in screen starts light on every visit, including after sign-out. (2) A theme button sits in the sign-in top bar on every device, the same sun and moon icons as home. (3) Its choice is kept for this tab only (`sessionStorage`), so it never changes the home theme. (4) Dark keeps the blur, glow and card treatment of light; only the colours change (the same code path). (5) Sign-in and sign-out still reset the home choice to dark. Design approval G-U1 for the dark sign-in screen is requested from the owner. | Follow-up PR (branch `login-polish-v3`) |
| O-43 | Sign-in button colours and card text (owner, 23-12-2026) | Button: dark theme enabled `#2b62ad` with `#f2f7ff` text (5.65:1), disabled `#22406a` with `#b7cbe8` text (6.33:1); light enabled `#1a6be0` with white text, disabled a 45% tint of the accent with `#1d3f7a` text (5.1:1). The disabled state no longer dims with opacity, so its label stays readable. Cards: the scene read the palette from the document root, which resolves to the app-wide light tokens in `index.css`; it now reads the sign-in root (`.hl-login`), so the card faces are dark in dark mode. Tests read the colours from the rendered page: T-U1.4.7-03. | Follow-up PR |
| O-44 | Library sort and its echo gate (owner, 23-12-2026) | Options: Newest first (default), Oldest first, Title A to Z, Recently watched. "Longest" is dropped. The server applies the sort (`sort` on `GET /files`), so the order holds across pages; the old client sort only reordered the loaded files. The response echoes `sort`, and the web app shows the sort control only when the echo is present, so an older backend never shows a sort it ignores. Backend and web ship together (owner's choice). Until the backend is deployed (owner decision, 23-12-2026: the VPS waits for the project to finish), the web app sorts the loaded files on the client for Newest, Oldest and Title A to Z, and does not offer Recently watched. Tests: T-U2.4.1-01. | Done on `u2-4-library`; fallback on `u2-4-sort-fallback` |
| O-45 | Paging by keyset cursor (agent, 23-12-2026) | For newest, oldest and title the response carries `next_cursor`, and the next page is requested with `cursor`. The cursor is opaque and holds the sort, the last row's key and its id; ties are broken by id, so rows added or removed while paging do not repeat or skip the rest. `offset` still works for other callers. A malformed or cross-sort cursor is a 422. `recent` pages by offset only and returns no cursor, because the watch time it sorts by moves while the caller pages. Tests: T-U2.4.2-01. | Done on `u2-4-library` |
| O-46 | Search and sort indexes, applied by the owner (owner, 23-12-2026) | Owner chose yes, with a manual migration. `backend/scripts/migrations/u2_4_library.sql` enables `pg_trgm`, adds a GIN trigram index on `files.file_name`, indexes for the newest, oldest and title orders, and an index on per-user watch time. Nothing runs at boot (U4.6, K-10). The owner runs it on Neon and records the EXPLAIN checks (OWNER_ACTIONS K1). | Owner action K1 |
| O-47 | Cleanup inside U2.4 (agent, 23-12-2026) | U2.4.3: the folder variant of the delete dialog is removed; nothing in the product passes it. U2.4.4: one playback speed list in `web/src/lib/playbackSpeeds.ts`, used by the store and the player. The store had its own list without 1.1x and 1.2x, so a saved 1.1x was reset to 1x. The other B-18 items stay with U2.7.4 and U3.5.8. Tests: T-U2.4.3-01, T-U2.4.4-01. | Done on `u2-4-library` |
| O-48 | HAR plan sequencing (owner, 24-12-2026): U3.2 is next; HAR items sit at or after U3.2; the PR base is `frontend-production` | Accepted | U3.2–U3.6, U4.13, U4.14, U6.4 |
| O-49 | Audio tracks (owner, 24-12-2026): Telugu, Hindi and English tracks are selectable, every track in those languages is listed separately, the original/default track always plays and is listed as "Original / Default" (not duplicated), one-track files show no selector, and switching must work without restarting playback. Lifts the no-FFmpeg rule for this work only. HLS, hls.js and VPS memory-limit rules are not lifted. | Accepted; the delivery design is O-55 | U3.2.1 |
| O-50 | Implemented on `u3-2-embedded-subs` (25-12-2026). Embedded subtitles (owner, 24-12-2026): keep `source="embedded"` and implement it. Detect embedded English subtitle tracks, list every one separately with its label, include sidecars without duplicates, Off by default, only English shown, and selection must work. Keep the `source` column; no migration unless needed. | Accepted; extraction is in U3.2.3 | U3.2.3 |
| O-51 | Unsupported formats (HEVC, AC-3) (decided 26-12-2026 by the agent under the owner's instruction; reversible) | (a) Clear message only, chosen; (b) server remux, which needs FFmpeg and is not allowed now | U3.3.1 |
| O-52 | Quality control (decided 26-12-2026 by the agent under the owner's instruction; reversible) | (a) Hide the control, chosen: Auto and Original play the same stored file, and no lower-bitrate source exists without FFmpeg; (b) implement it, not allowed now | U3.5.4.1 |
| O-53 | Thumbnail preflight approach (owner review pending) | Raise CORS `max_age` or reduce thumbnail preflights (43 OPTIONS for 62 GETs in the HAR capture) | U4.14 |
| O-54 | Token hardening (review pending) | O-4 (token in localStorage) stands for V2; review the token in the stream URL (B-7, O-5) and the token lifetime | U3.4.9.2, U3.5.2 |
| O-55 | Approved conditionally by the owner (24-12-2026): option C, with device validation (desktop Chrome, Android, Samsung Tizen) and a resource test before the final architecture. Original proposal: multi-track delivery architecture. Measured in the U3.2 spike (see TEST_PLAN, U3.2 spike). Option A: pre-extract tracks at ingest (audio-only file per Telugu/Hindi/English track, subtitle files as WebVTT); the player plays the default track from the video and switches audio through a second element, which risks drift. Option B: full remux per track at ingest; storage grows by one full copy per track, so not recommended. Option C (recommended): keep the default track on the existing `<video src>` path; for other tracks, the backend runs ffmpeg in copy mode on the stored file and streams fragmented MP4 to the browser through Media Source Extensions, with seek by restarting from the target time. No extra storage. Cost: one ffmpeg process per active alternate-track session (~55 MB RAM each in the spike), capped at 1 concurrent process on the VPS. Needs owner approval for MSE on phone and TV, and a VPS RAM check. | Pending | U3.2.1, U3.2.3 |
| O-25 | Animated canvas removed with the background change | The owner's static images replace the canvas blobs in both themes (O-23). The canvas component, its CSS and the blob keyframes are removed now, in U2.1.2, instead of U2.7.1. The background part of U2.7.1 (B-19) is therefore done here. | U2.1.2 (supersedes the W5.3.1 canvas requirement) |
| O-20 | Phone login rail fixes (owner, 21-12-2026, PR #109) | (1) The ASCII field no longer shows through the text labels: each phone strip has a solid paper backing (labels keep their 0.38 opacity). (2) The phone strip blur is reduced by 1 %: 1.4 px to 1.386 px. Nothing else on phone changed; the background rows are unchanged. | U1.4.2 (PR #109) |

**Target site:** `https://hearth.pages.dev/`. The legacy `https://teleplay.pages.dev/` stays live with its redirect until it is deleted in U4.10, after the 7-day watch period.

## 5. Bug register (from the V2 audit)

Severity: **H** (user-visible or security risk), **M** (incorrect behaviour or risk), **L** (cleanup or docs).

| ID | Sev | Finding | Evidence (commit 7529959) | Fixed by |
|---|---|---|---|---|
| B-1 | H | Guest can call `logout-all`, which bumps the shared guest version and signs out other guests | `backend/app/routers/auth.py:353`; guest tokens minted with `ver=0` (`:275-279`) | U1.1.1 |
| B-2 | H | Narrowed by U3.1.1 (Chrome desktop): MKV with H.264/AAC plays, so the MKV container is not the failure. HEVC (MP4 or MKV) is refused with the error card "This device can't decode this file's format". AC-3 is silent (see B-30). Device-dependent: owner runs in OWNER_ACTIONS section L | Audit finding H1; reproduced under `U3.1.1` | U3.3.1 |
| B-3 | H | Batch delete leaves deleted cards on page 2 and later | `FileBrowser.tsx` merge replaces only page 1; audit H2. Fixed on `u2-5-delete`: deleted ids are removed from every loaded page and counted off the total; reproduced first by `delete.u25.spec.ts` | U2.5.1 |
| B-4 | H | Audio track switch does nothing; backend ignores `audio=` | `routers/streaming.py` takes only `t` and `download`; audit H3 | U3.2.1 |
| B-5 | H | Subtitle English rule differs between backend and player | `services.py:63`, `subtitles.py`, `MediaPlayer.tsx:1917`; audit H4 | U3.2.2 |
| B-6 | H | Hover and focus prewarm creates playback sessions and uses device slots | `FileBrowser.tsx:250`, `MediaPlayer.tsx:1107/1117`, `playback.py:217`; audit H5 | U2.6.1 |
| B-7 | M | Stream token is in the URL query string (`?t=`) | `MediaPlayer.tsx:1222`, `playback.py` stream URL | U3.5.2 |
| B-8 | M | Schema changes run on every boot (`ALTER TABLE` and index creation), contrary to the migration script approach | `backend/app/database.py:102-237` | U4.6 |
| B-9 | M | No client-side feedback on attempts; only server limits | `LoginScreen.tsx`, `api.ts` | U1.2.1 |
| B-10 | L | Rate-limit description mismatch: README says 5 per device per hour; code adds a per-IP limit of 20 per hour | `README.md:12`, `ratelimit.py`, `config.py:111` | U1.1.2 (docs in U6) |
| B-11 | M | `REFRESH_TOKEN_DAYS=90` in `.env.example`, default is 30 | `.env.example:89`, `config.py:102` | U4.1 |
| B-12 | M | `LOGIN_CODE_TTL_MINUTES` and `WEB_LINK_CODE_TTL_MINUTES` validated but never read; bot hard-codes 5 and 2 | `config.py:116-117`, `bot.py` | U1.1.4 |
| B-13 | M | `.env.example` misses 8 keys read by the code | `.env.example` compared with `backend/app/config.py`; list in `DEPLOY.md` section 3 | U4.1 |
| B-14 | M | Concurrency doc: README says 2 streams household-wide; code comment says per user | `README.md:11`, `config.py:119-120`, `.env.example:94` | O-6 |
| B-15 | M | Cloudflare Pages production branch named as `main` in docs but governance says `frontend-production` | `deploy/README.md:282`, `docs/RELEASING.md:15,26` | O-1 |
| B-16 | M | Live URL in release docs is still `teleplay.pages.dev` | `docs/RELEASING.md:26` | U4.9 |
| B-17 | L | Stale comments: stream cache sizes, client concurrency default, a removed router, a "switch arrives later" note | `byte_cache.py`, `telegram.py`, `models.py:78`, `index.css:90-91` | U6.3 |
| B-18 | L | Dead or duplicated code: `LiveDevicesChip.tsx`, unused `src/assets/logo.png`, unused `COPY.hintFamily/hintGuest`, `login`/`guestLogin` aliases, `streamFile` (test-only), folder delete type, duplicate `getDeviceId` and `useThumbnail` in the player, literal `'access_token'`, speed list mismatch (`store.ts:64` vs `MediaPlayer.tsx:175`) | Frontend audit section 8 | U2.4.3, U2.4.4, U2.7.4, U3.5.8 |
| B-19 | M | Home background is an animated canvas (about 20 fps), against the owner's static rule | `HomeBackground.tsx:15-16, 33-37` | U2.7.1 |
| B-20 | M | External web fonts block the critical path and fail in restricted networks | `index.html`, `fonts.googleapis.com` in test logs | U1.3.2, O-13 |
| B-21 | M | Byte cache can reach 80 MiB; service `MemoryMax=400M` | `byte_cache.py:15-16`, `deploy/hearth.service:20-21` | U3.4.2, O-10 |
| B-22 | L | `source="embedded"` subtitles exist in model and schema, no extraction code | `models.py:182`, `schemas.py:226` | U3.2.3 |
| B-30 | M | AC-3 audio in MKV (H.264 + AC-3) plays video but decodes no audio: silent, no error card. Found in U3.1.2 on Chrome desktop with the real player | `e2e/visual/media.audit.u31.spec.ts`; TEST_PLAN U3.1 results | U3.3.1, U3.2.5 |
| B-31 | L | Family code length described as 6 in old docs; code uses 8 | `docs/SETUP.md:73,97` vs `config.py:39` | U6.1 (old doc retired under O-8) |
| B-24 | M | Caddy template uses a placeholder domain; no committed production domain values | `deploy/Caddyfile:2` | U4.4 |
| B-25 | M | WARP installer is piped from a third-party URL, unpinned and without checksum | `README.md:38`, `deploy/README.md:165`, `docs/DEPLOYMENT.md:227` | U4.4 |
| B-26 | L | `.gitignore` gaps: `*.db-journal`, `*.db-wal`, `*.sql`, `*.pem`, `*.key` | `.gitignore` audit | U4.1 |
| B-27 | L | No CI workflow; no Node version pin | repository tree | U5.1 |
| B-28 | M | Outdated deploy docs contradict code (Python version, env names, Docker files, Android flow) | `docs/DEPLOYMENT.md`, `docs/SETUP.md`, `docs/ARCHITECTURE.md`, `CONTRIBUTING.md` | O-8 |
| B-29 | M | Backup script strips `-pooler` to use the direct host; not restore-tested; no backup schedule installed by the runbook | `deploy/backup-neon.sh:14`, `deploy/README.md` (cron is set up only for DuckDNS) | U4.7, O-16 |
| HB-1 | H | `GET /api/files/counts` returns 422 on every call; live backend may predate the route; 4xx is retried | HAR report F-1 (18/18 calls, no query params); commit c6b7966 added the route | U4.13, U3.4.12.2, FP-4, FP-5 |
| HB-2 | H | Stream responses cut short by the client (43 of 85 range responses), then re-requested | HAR report F-2 (88.3 MiB delivered vs 467.2 MiB requested) | U3.4.1.3 |
| HB-3 | H | Playback session stop and start on every reconnect | HAR report F-3 (cause in code) | U3.4.7, FP-1 |
| HB-4 | H | Each API call waits about 1.76 s server-side (p50) | HAR report F-4 (cause hypothesis) | U3.4.9, FP-3 |
| HB-5 | M | Progress saved every 10 s and slow (median 2.7 s, max 22.8 s) | HAR report F-5 | U3.4.10, FP-7 |
| HB-6 | H | Up to 4 distinct files open and up to 9 media requests at once in one page | HAR report F-6 (cause hypothesis) | U3.4.8, FP-2 |
| HB-7 | M | Playback quality setting does nothing (Auto and Original request the same stream) | HAR report F-7 (code) | U3.5.4.1, FP-10, O-52 |
| HB-8 | H | Smaller stream never offered; HEVC and AC-3 fail silently | HAR report F-8, carried from U3.1 | B-2, B-30, U3.3.1 |
| HB-9 | M | Heartbeat gaps of 46–68 s instead of 20 s | HAR report F-9 (cause hypothesis) | U3.4.11, FP-9 |
| HB-10 | M | Duplicate batch-delete request (207) and no reason shown on partial failure | HAR report F-10 | U3.5.7.2, FP-12 |
| HB-11 | M | Login code check slow (400 in 2.0–4.4 s, 200 in 3.4–3.5 s) | HAR report F-11 | U3.4.9.3, FP-17 |
| HB-12 | M | Library fetched about ten times on first page load | HAR report F-12 | U3.4.13, FP-8 |

## 6. Risk register

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| R-1 | VPS memory limit (400 MB) exceeded under streaming load | Medium | High | U3.4.2 budget and load test; O-10 | Agent, owner confirms |
| R-2 | Playback sessions and rate limits are in memory; a restart clears them | Medium | Low | Single worker (O-11); documented; sessions rebuilt by heartbeat | Owner |
| R-3 | Telegram FloodWait or account restrictions | Medium | High | Client health and retries (U3.4.3); owner keeps helper bots | Owner |
| R-4 | Neon free-tier compute limits and cold starts | Medium | Medium | Pool sizing, query review (U2.4.1), keep-alive decision in U4.6 | Agent |
| R-5 | Cloudflare Pages build or bandwidth limits | Low | Medium | Static assets, cache headers (U2.7.3) | Owner |
| R-6 | DuckDNS and VPS network path (IPv6 only or WARP dependency) breaks | Medium | High | U4.4 and U4.5; documented fallback; owner monitors | Owner |
| R-7 | Access tokens in `localStorage` exposed by a script injection | Low | High | Strict content policy, no inline third-party scripts; O-4 later | Agent |
| R-8 | Legacy TV browsers lack features used (WebP, AVIF, modern CSS) | Medium | Medium | Fallbacks in U2.1.1 and in CSS; TV test in U3.1.1 | Agent |
| R-9 | HEVC and AC3 not playable on target TVs | High | High | U3.3.1 decision; clear message | Owner decides |
| R-10 | Scope creep from new requests | High | Medium | Changes need a new U-ID and an owner decision | Owner and agent |
| R-11 | Document drift after changes | High | Medium | `AGENT.md` section 5 and U6.3 grep gate | Agent |
| R-12 | Free-tier and bandwidth limits: VPS egress for every stream, Cloudflare Pages build quota, Neon compute hours | Medium | High | Measure egress per hour of playback in `U3.4`; cache headers (`U2.7.3`); monthly usage check (`OWNER_ACTIONS.md` I5) | Owner |

## 7. Sign-off criteria

A part is **Frozen** only when all of these hold:

1. Every sub-task in the part is Done and Verified in `PROGRESS.md`, with commit hashes.
2. The part's test cases in `TEST_PLAN.md` pass on the branch, and the run is recorded with date and commit.
3. Lint (zero warnings), typecheck, build, and backend tests pass.
4. No open blocker in the bug register for the part.
5. Benchmarks in `TEST_PLAN.md` meet targets, or the miss is accepted by the owner in `OWNER_ACTIONS.md`.
6. Residual risks are written into `HANDOVER.md`.
7. The owner signs off in `OWNER_ACTIONS.md`.

## 8. Owners

| Area | Decides | Executes | Verifies |
|---|---|---|---|
| Product scope, decisions `O-n` | Owner | Agent prepares options | Owner |
| Code, tests, docs | Owner approves | Agent | Agent runs gates, owner reviews |
| Merges, tags, deploys, DNS, VPS, Cloudflare, Neon | Owner | Owner (agent gives exact steps) | Owner |
| Device checks (TV, phone) | Owner | Owner (scripts from `TEST_PLAN.md`) | Owner |

## 9. Milestones (order, not dates)

1. **M0:** `v2-docs` merged (this document set).
2. **M1:** Login frozen (`G-U1`).
3. **M2:** Home frozen (`G-U2`).
4. **M3:** Player frozen (`G-U3`).
5. **M4:** Staging on `hearth.pages.dev` with the V2 backend, owner smoke test passed.
6. **M5:** Production cutover (`U4.9`), 7-day watch, decommission (`U4.10`), tag `v2.0.0` (`U4.11`).

## 10. Free-tier and low-resource rules

Every service in the stack runs on a free or low-resource tier. These rules apply to every task:

1. **Database:** no query without an index for its filter and sort (`U2.4.1`). No schema change at boot (`U4.6`). Connection pool stays small (3 plus 2 overflow).
2. **Backend memory:** the service is capped at 400 MB. Any cache has a stated byte budget, and the budget is tested under two concurrent streams (`U3.4.2`).
3. **Bandwidth:** every stream uses VPS egress. Thumbnails and static assets are cacheable (`U2.7.3`). Preview and benchmark runs are kept short.
4. **Pages build:** one build per meaningful commit; preview builds are not left running for old branches.
5. **Telegram:** respect FloodWait; never bulk-download to test. Test with fixtures and the fake client (`U5.3`).
6. **Usage visibility:** the owner checks Cloudflare, Neon and VPS usage monthly (`OWNER_ACTIONS.md` I5). Usage numbers are recorded in `PROGRESS.md` at each freeze.


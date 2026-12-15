# End-to-end audit: backend, frontend and designs

Status: **AUDIT, no code changed.** Written 2026-12-15 on `frontend-production` at `c20ee65` (PR #61 merged).
Companion files: `END_TO_END_PLAN.md` (the W-tasks) and `FRONTEND_PROGRESS.md` (tracker).

Evidence labels used below:
- **CONFIRMED**: read in the code at the cited line, or run.
- **INFERRED**: follows from the code but has not been run against a live server. It must be checked in W9.

## 0. Repo state at `c20ee65` (checked against the GitHub PR list)

| PR | State | What it did |
|---|---|---|
| #54 | merged | ms-files plan (plan only) |
| #55 | merged | Brand: site logo and favicon replaced; `files/` images removed (`files/` no longer exists; `web/public/logo.png` is 19,603 bytes, the new icon; `web/public/favicon.ico` is 3,879 bytes) |
| #56 | merged | Frontend update plan, progress tracker, runbook, token mapping |
| #57 | merged | E1: tokens, fonts, visual harness. The React app now uses the login's Cobalt values (`web/src/index.css` lines 53 to 61 light, 95 to 103 dark). Fonts are loaded (`web/index.html` line 10). |
| #58 | merged | E2: sign-in screen rebuilt to the login design |
| #59 | merged | E3: home screen (the React home still has the Continue watching rail, `FileBrowser.tsx` line 911) |
| #60 | closed, not merged (`docs/home-corrections-plan`, docs, superseded; branch kept) | H-plan docs |
| #61 | merged | Design files replaced with the v2 set (`c20ee65`) |
| #62 | open | This audit and the W-plan |

Consequence: E1 to E3 are merged. The React app uses the login palette, while the final home design uses a different palette (section 3.1). The images task (ms-files M2 to M4) is already done by #55. The progress file still shows E1 and E2 as unmerged; this is corrected in the progress file.

## 1. Baselines (run on `c20ee65`)

| Check | Result |
|---|---|
| Backend `pytest` (Python 3.13.18, `requirements-dev.txt`) | **230 passed**, 66 warnings. CONFIRMED |
| Web `npm run typecheck` | pass. CONFIRMED |
| Web `npm run lint` | pass. CONFIRMED |
| Web `npx vitest run` | **88 passed** (3 files). CONFIRMED |
| Web `npm run build` | pass. JS 437.17 kB (137.05 kB gzip), CSS 85.80 kB (15.78 kB gzip). CONFIRMED |
| Playwright visual suite (`web/e2e/visual`) | not run in this audit. Needs the dev server. |
| CI workflows | **none in the repo** (no `.github/workflows`). All gates are run by hand. CONFIRMED |

**Re-run at `e37842e` (W1.2.1, 2026-12-15, on `W1/baseline-and-tokens`):** web typecheck pass; lint pass; vitest 88 passed; build pass (JS 437.17 kB, 137.05 kB gzip; CSS 85.80 kB, 15.78 kB gzip). Backend pytest 230 passed (61 warnings; 66 at `c20ee65`, same tests). The visual suite is still not run (W9).

## 2. Contract findings (frontend calls vs backend routes)

Every frontend HTTP call was matched to a backend route. Routes are in `backend/app/routers/` (prefix `/api`). The three findings marked **High** are user-visible bugs.

| ID | Sev | Finding | Evidence | Fix owner |
|---|---|---|---|---|
| C1 | **High** | **Paging parameters do not match.** The frontend sends `page` and `per_page`. The backend reads `offset` and `limit` and ignores anything else, so every request returns the first 24 files. "Load more" re-fetches page 1, adds nothing, and never finishes, because `hasMore` uses the server's `page` value (always 1). Files after the first 24 can't be reached from the home screen. | `web/src/lib/api.ts:740-746` (sends `page`, `per_page`); `backend/app/routers/files.py:151-152` (reads `offset`, `limit`) and `:192-193` (returns `page = offset // limit + 1`); `web/src/components/FileBrowser.tsx:602` (`hasMore = page * per_page < total`). CONFIRMED from code. INFERRED for the live effect. | Frontend (send `offset`/`limit`). No backend change needed. |
| C2 | **High** | **Thumbnails never load.** The frontend requests `/api/files/{id}/thumbnail`. That route does not exist. The backend serves `/api/stream/{id}/thumbnail` and sends the correct path in the payload as `thumbnail_url`. The failure is caught and returns `null`, so the generated art always shows and the Thumbnails switch appears to do nothing. | `web/src/lib/api.ts:835` (`/files/${fileId}/thumbnail`), `:845` (catch returns null); `backend/app/routers/streaming.py:610` (`/stream/{file_id}/thumbnail`); `backend/app/services.py:63` (`thumbnail_url`). CONFIRMED. | Frontend (use `thumbnail_url`). |
| C3 | **High** | **Batch delete reports success when some files fail.** The backend returns `207 Multi-Status` when any file fails. The frontend treats any 2xx as success and invalidates the list, so the user is told everything was deleted. | `backend/app/routers/files.py:481` (207 when any failed); `web/src/lib/api.ts:769` (`await api.post`, body ignored); `:1030-1036` (`onSuccess` only). CONFIRMED. | Frontend (read the 207 body and show the failures). |
| C4 | Med | **"Prepare qualities" calls a route that does not exist.** `POST /files/{id}/prepare` has no backend route, so the button always shows "not enabled yet". It also belongs to renditions, which the scope lock forbids. The player also reads `details.renditions`, which the backend never sends. | `web/src/components/MediaPlayer.tsx:2032` (prepare), `:1237-1238` (renditions); no `prepare` route in `backend/app` (grep). CONFIRMED. | Player (frozen file, needs exception #7). |
| C5 | Med | **Audio tracks and subtitles have no data source.** The player reads `file.audio_tracks` and `file.subtitles`. The backend omits both on purpose. So the audio and subtitle lists are always empty, and the player shows "Send a sidecar .srt to the bot", which the bot does not accept (no subtitle code in `backend/app`). | `web/src/components/MediaPlayer.tsx:1234-1243`; `backend/app/schemas.py:215-216` (omitted by design); `:1057` (copy text). CONFIRMED. | Decision W-D3, then backend (see plan W3.3). |
| C6 | Med | **Search and filters only see loaded files.** Search and the watched/unwatched chips filter the array already in memory, not the library. With C1, files beyond the first page can't be searched. | `web/src/components/FileBrowser.tsx:645-649` (`visibleVideos` filters `allFiles`). CONFIRMED. | Frontend (server `search` and `file_type`, which the backend already supports). Watched filter: decision W-D11. |
| C7 | Low | **Bot info reads four shapes.** The backend sends `username`. The frontend also accepts `bot_username`, `bot.username` and an object form. Works, but the code is unclear. | `backend/app/routers/auth.py:174` and `BotInfoResponse` in `schemas.py`; `web/src/lib/api.ts:514-522`, `:592`; `web/src/components/FileBrowser.tsx:145-155`. CONFIRMED. | Frontend cleanup (W4). |
| C8 | Low | **Playback start types are wrong.** The frontend type declares `token` and `device_id`. The backend returns `stream_url`, `heartbeat_seconds` and `expires_in`. The frontend derives the token from the URL, so it works. | `web/src/lib/api.ts:163-169`, `:637-657`; `backend/app/schemas.py` `PlaybackStartOut`. CONFIRMED. | Frontend types (W2). |
| C9 | Low | **Legacy folder and stream fields remain.** `Folder` type, `folder_id`, `TelegramFile.stream_url` (marked deprecated) and its use at `MediaPlayer.tsx:1361`. Backend has `FileUpdate` marked legacy. | `web/src/lib/api.ts:114-120` (Folder), `:101-103` (stream_url); `backend/app/schemas.py` (`FileUpdate`, `folder_id`). CONFIRMED. | Cleanup (W4, W7). |
| C10 | Low | **Device contract checked, no problem.** `device_id` must match `^[A-Za-z0-9_-]+$` and be 8 to 64 characters. The frontend uses a UUID or a `d-…` fallback, both within the limits. Labels are at most 40 characters ("Android phone", "Samsung TV", and so on). | `backend/app/schemas.py` `PlaybackStartIn`; `web/src/lib/device.ts:50-57`, `:113-135`. CONFIRMED. | None. |

Checked and matching: `POST /auth/verify-code` and `/auth/guest/login` bodies (`code` 8 digits, `pin` 6 digits); `/auth/me`; `/auth/logout`; `/playback/heartbeat`, `/stop`, `/active`, `/count`, `DELETE /playback/{device_id}`; `GET /files/{id}`; `POST /files/{id}/progress` (`position`, `duration`); `GET /files/continue-watching` (`limit`); `DELETE /files/{id}`; `POST /files/batch-delete` (bare list is accepted).

## 3. Design findings

### 3.1 The designs use two token systems, and the app uses one of them

| Design | Token names | Example value (accent) | Theme |
|---|---|---|---|
| `hearth-login-v2.html` (was v10_2_1) | `--color-*`, `oklch()` | `--color-accent: oklch(52% 0.19 258)` | light only |
| `hearth-home-v2.html` (final) | `--paper`, `--ink`, `--accent`, hex | `--accent:#1a6be0` light, `#6aaaff` dark | light and dark (`data-theme`) |
| `hearth-mediaplayer-v2.html` (final) | `--paper`, `--ink`, `--accent`, `oklch()` | `--accent:oklch(60% 0.19 258)` | dark only |

CONFIRMED. E1 (#57) implemented the login and v5 palette (`--color-accent: oklch(52% 0.19 258)` in `web/src/index.css` line 61). The final home design uses a different palette (`--accent: #1a6be0`). So the app and the final home disagree today, and the player design uses a third set of values. The source of truth needs an owner decision (W-D6) before any token work.

### 3.2 Home design v2 vs the React app

| Item | Design v2 | React app now | Source |
|---|---|---|---|
| Continue watching rail | **Removed** (no matches for "Continue" in the file) | Rendered when items exist | `FileBrowser.tsx:908-911` |
| Background | **Animated** drift (`bg-float-a/b/c`, 34 to 50 s loops) | Static; no drift animation found in `home.css` or `FileBrowser.tsx` (grep), as E3.5.2 specifies | `hearth-home-v2.html:71-73`; E3.5.2 |
| Loaders | Corner loader and centre loader (16 matches) | Not implemented | `hearth-home-v2.html` loader rules |
| Delete | Confirmation text "Delete this video?" present; whether single and batch share one dialog is to be confirmed (W-D10) | Single and batch dialogs | E3.3.1 |
| Thumbnails switch | Header and More sheet, for both roles | Built (E3.2.4); broken by C2 | |
| Search, Manage, Load more | Present | Present; search and Load more broken by C1 and C6 | |

### 3.3 Player design v2 vs the player code

| Item | Design v2 | Player code | Source |
|---|---|---|---|
| Quality list | Still shows 1080p, 720p and 480p (3 matches each) and 2160p (1 match) in the demo. Owner decision: only Auto and Original. | Prepare-renditions UI (C4) and quality items | `MediaPlayer.tsx:2032` |
| Audio section | Always shown (English and Original in the demo) | Shown only when `audio_tracks.length > 1` (already the code's rule) | `MediaPlayer.tsx:1014`, `:2835` |
| Subtitles | Demo uses `English` and `Telugu` | Shown only when `subtitles` exist; empty today (C5) | `MediaPlayer.tsx:1234` |
| Error card | "Try again" and "Close" | Error UI exists; wording to check | owner decision 1 |
| Frozen file | n/a | `MediaPlayer.tsx` is frozen (HANDOFF.md rule 3). Any change needs exception #7 | `HANDOFF.md:19` |

### 3.4 Design conflicts with approved behaviour

The full list (14 items, each with the decision that resolves it) is in `V2_DESIGN_SPEC.md` section 6. The most important:
- Login background ticker uses real actor and film names (W-D16, kept as designed by owner decision).
- Player speeds: the design has nine values without 1.35; HANDOFF T12.3 requires ten. Owner decided: keep ten (W-D17).
- Player phone unlock: the design taps the handle; the React behaviour held for one second. Owner decided: tap (W-D18, W7.5.1).
- Home design has no Continue watching rail, but the React app still shows one (W-D5).

## 4. Scope-lock conflicts (HANDOFF.md)

HANDOFF.md section "Strict Scope Lock" (line 60) says: *no folders, search, multi-select, rename, move, QR, public links, transcoding, Redis, Android*. Current direction includes:

- **Search and multi-select / batch delete** on the home screen. Built in E3 and merged, and in the approved designs. The scope lock needs an owner amendment (W-D1).
- **Quality "Auto" and "Original"**. With no transcoding, both can only play the stored file. "Auto" cannot switch resolution. This must be stated honestly in the UI or the label changed (W-D2).
- **Audio tracks and subtitles**. Detecting tracks and accepting `.srt` sidecars is new backend work. It is not transcoding, but it is a new feature (W-D3).
- **Samsung Tizen TV is the primary client** (HANDOFF line 60). The designs use `oklch()`, `color-mix`, `:has()` and `backdrop-filter`. TV support has to be checked on the real device before launch (W-D12, W9.4).

## 5. Live-server limits (what this audit could not check)

- No live backend or Cloudflare preview was used. C1, C2 and C3 are CONFIRMED in code and need a live check in W9.3.
- Tizen, Android and iOS behaviour is not verified. These are marked VERIFY ON TV / VERIFY ON DEVICE, as in HANDOFF.md.
- The VPS has 512 MB RAM (HANDOFF.md rule 9). Any feature that probes media on the server (W-D3) must be checked against that limit first.

## 6. Dead and legacy code candidates (verify before deleting)

| Item | Status | Action |
|---|---|---|
| `web/src/components/LiveDevicesChip.tsx` | Imported only by `web/src/lib/__tests__/api.test.ts`. Not mounted. (HANDOFF T13.10 says it is mounted; the E3 header now shows devices.) | W4.1: confirm the header shows live devices, then delete the component and its test import. |
| `Folder` type and `folder_id` in `web/src/lib/api.ts` | Marked deprecated. | W4.2. |
| `TelegramFile.stream_url` and `MediaPlayer.tsx:1361` | Deprecated. Player frozen. | W7 (exception #7). |
| `prepareRenditions` in `MediaPlayer.tsx` (~line 2030) | Calls a route that does not exist (C4). | W7 (exception #7). |
| Four bot-info shapes in `api.ts` and `FileBrowser.tsx` | Works, but unclear. | W2.5 / W4.2. |
| `FileBrowser.tsx` (1,104 lines) | Is the home screen. Large file; split only where a W task requires it. | W5 (no rewrite). |
| `web/public/logo.png` and `files/*` images | See `ms-files-update.md`. | W4.4.1 (decisions D1 to D4 there). |
| Backend `FileUpdate` (legacy) | Not used by any route in the repo (INFERRED from grep of `routers/`). | W3.6, if approved. |

## 7. What this audit does not change

- No code, no backend, no deploy file was changed by this audit.
- The E-plan (`FRONTEND_UPDATE_PLAN.md`) stays as the record of what was built. Where the W-plan supersedes an E-task, `FRONTEND_UPDATE_PLAN.md` says so at the top.

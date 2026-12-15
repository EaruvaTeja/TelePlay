# START HERE: frontend and backend plan for Hearth (v2)

Read this file first. It tells you what to read, in what order, what is decided, and what you must not do. It is the entry point for any AI or person working on the Hearth frontend.

Last updated: 2026-12-15 (W-plan revision 2: owner answers recorded), base `frontend-production` at `c20ee65`.

## 1. Read in this order

| # | File | Why | Time |
|---|---|---|---|
| 1 | `START_HERE.md` (this file) | Map and rules | 5 min |
| 2 | `END_TO_END_AUDIT.md` | What is broken today, with file and line evidence | 10 min |
| 3 | `END_TO_END_PLAN.md` | The work: phases W1 to W12, sub-tasks, decisions, gates, migration and VPS steps | 20 min |
| 4 | `API_CONTRACT.md` | Every backend route the frontend may call today, plus PLANNED routes (section 8) | 15 min |
| 4a | `BACKEND_V2_SPEC.md` | Backend work for V2: watch filter, counts, audio tracks, subtitles, schema change list | 15 min |
| 5 | `V2_DESIGN_SPEC.md` | What the three final designs say, and the owner's decision on each conflict | 20 min |
| 6 | `v2-spec/copy-*.txt`, `v2-spec/inventory-*.txt` | Exact design copy and element lists (generated) | as needed |
| 7 | `FRONTEND_PROGRESS.md` | Which tasks are done, open, or waiting for a decision | 5 min |
| 8 | `FRONTEND_AGENT_RUNBOOK.md` | How to branch, commit, open a PR, and what is forbidden | 10 min |
| 9 | `FRONTEND_DESIGN_TOKENS.md` | Colour tokens (status: source to be decided, W-D6) | as needed |
| 10 | `FRONTEND_UPDATE_PLAN.md` | The earlier E-plan (what was built in E1 to E3, merged in PRs #57 to #59) | reference |
| 11 | `ms-files-update.md` | Images and icon clean-up (linked to W4.4.1 and W8.1.1) | reference |
| 12 | `/HANDOFF.md` (repo root) | Product scope lock, frozen-file rules, owner exceptions, deploy rules | reference, but read sections 19 to 60 and 258 to 265 before any player work |
| 13 | `/docs/ARCHITECTURE.md`, `/docs/DEPLOYMENT.md`, `/docs/RELEASING.md`, `/deploy/README.md` | System, deploy and release | when a task needs them |

## 2. The product in one paragraph

Hearth is a private, web-only media hub. Family members sign in with an 8-digit code from a Telegram bot. Guests sign in with a 6-digit PIN and can only play. Videos are sent to the bot, stored in a Telegram channel, and streamed from the VPS through the FastAPI backend. The frontend is React and Vite on Cloudflare Pages. The database is Neon PostgreSQL. The VPS runs one Uvicorn worker behind Caddy. The primary client is the Samsung Tizen TV browser, then laptops and phones. The product is in a scope lock (`HANDOFF.md` line 60): no folders, no rename, no transcoding, no Android, no public links.

## 3. Current state (2026-12-15)

- **Merged to `frontend-production`:** E1 tokens, fonts and visual harness (PR #57). E2 sign-in screen (PR #58). E3 home (PR #59). Images and icons replaced, `files/` removed (PR #55). Design files replaced with the v2 set (PR #61, commit `c20ee65`).
- **Not started:** E4 (player colours; superseded by W7), E5 (final verification; superseded by W9), and all W phases.
- **Open PRs:** PR #62 (this plan, docs only; waiting for owner review). PR #60 (H-plan) is closed and not merged; its branch is kept (decision W-D14).
- **Important:** the React app uses the login palette (E1). The final home design uses a different palette. See `END_TO_END_AUDIT.md` section 3.1 and decision W-D6.
- **Baselines at `c20ee65`:** backend `pytest` 230 passed. Web: 88 unit tests, typecheck, lint, build pass. The visual suite has not been run in this plan.

## 4. What is broken today (short list; details in the audit)

1. Load more never ends and files past the first 24 cannot be reached. (Frontend sends `page`/`per_page`; backend reads `offset`/`limit`.) **C1**
2. Thumbnails never load. (Frontend calls `/api/files/{id}/thumbnail`, which does not exist. Use `thumbnail_url`.) **C2**
3. Batch delete shows success when some files failed (HTTP 207 is ignored). **C3**
4. The player's "prepare qualities" calls a route that does not exist. **C4**
5. Audio track and subtitle lists have no data from the backend. **C5**
6. Search and watched filter only see loaded files. **C6**
7. Several frontend types and parsers do not match the backend's responses. **C7, C8, C9**

## 5. Decisions that are open (do not guess; ask the owner)

The full list is in `END_TO_END_PLAN.md` section 2. Owner answers of 2026-12-15 are recorded there as APPROVED. **Still open** (the phase named in brackets cannot pass its gate until answered):

- **W-D9** exact home footer text (W5.6.1).
- **W-D12** minimum Samsung Tizen version and browsers (W9.4.1).
- **W-D13** display name ("Hearth Play" or "Hearth") and what happens to `teleplay.pages.dev` after cutover (W8.1.1, W10.4.1). The owner's instruction on record is to remove the TelePlay Pages and Workers setup once the new frontend is validated.
- **W-D21** how a chosen audio track reaches the viewer (W3.3.5, W7.2.2). Decided after the spike W3.3.0.
- **W-D22** embedded subtitles now, or sidecar files only (W3.3.4, W3.3.6).
- **W-D23** how a `.srt` is linked to its video (W3.3.4).
- **W-D24** Cloudflare account inventory (Pages projects and Workers) and the production branch of `hearth.pages.dev` (W10.1.1).
- **W-D25** the name of the V2 release tag (W11.1.1).

Also needed before W7 starts: the owner's approval of exception #7 wording with sub-scopes a to i (W1.5.1), and of the gesture diff (W7.7.0).

Approved (2026-12-15): **W-D1** scope lock amended; **W-D2** Auto and Original; **W-D3** audio and subtitles built (after the spike); **W-D4** animated background; **W-D5** Continue watching removed, progress inside All Videos (**W-D19**); **W-D6** home palette canonical; **W-D7** error card and centre loader; **W-D8** masked digits; **W-D10** one delete dialog; **W-D11** server-side watch filter and counts; **W-D15** backend in scope where required; **W-D16** login ticker kept; **W-D17** ten speeds and four picture sizes; **W-D18** phone lock by tap and the design's gestures; **W-D20** design-only parts never ship.

## 6. Rules that always apply

1. **No code on a phase until its decisions are approved.** An OPEN decision blocks the phase that lists it.
2. **Never commit or push to `main`.** Work on `W<n>/<name>` branches and open a PR into `frontend-production`. The owner merges. The agent never merges.
3. **Backend and deploy:** backend changes are in scope where a sub-task needs them (W-D15). Each one names its files and gate, and schema changes follow the `init_db` pattern in `BACKEND_V2_SPEC.md` section 4. **The agent never tags a release, never deploys, never runs a VPS command and never changes the Cloudflare dashboard.** Those are owner steps (W10, W11).
4. **Player:** `web/src/components/MediaPlayer.tsx` is frozen. It changes only in W7, under owner exception #7 (sub-scopes a to i, recorded in `HANDOFF.md` by W1.5.1). Keep every export and the keys `hearth_player_prefs` and `hearth_device_id`.
5. **Storage keys:** do not rename `access_token`, `refresh_token`, `hearth_device_id`, `hearth_player_prefs`. New keys are only `hearth_theme` and `hearth_thumbs`.
6. **API:** call only the routes in `API_CONTRACT.md`. If a route you need is missing, stop and record it as a decision.
7. **Design:** copy text and element structure come from the design file and `v2-spec/`. Logic comes from the API. Demo data in the design (fake devices, sample titles, `setTimeout` simulations, preview tools) never ships.
8. **Gates before every PR:** typecheck, lint with zero warnings, unit tests (not fewer than before), build, backend `pytest` (not fewer than before), and the boundary check. See `END_TO_END_PLAN.md` section 4.
9. **Commit format:** `W<n>.<x>.<y>: <short description>`. One sub-task per commit. The progress tick goes in the same commit.
10. **Secrets:** no token, PIN, code, password or staging credential goes into any file, commit, PR or log.
11. **Evidence:** label every result `CONFIRMED`, `VERIFY ON STAGING`, `VERIFY ON DEVICE` or `VERIFY ON TV`. A past run is not evidence for a new commit.
12. **Docs:** if you change behaviour that a doc describes, update that doc in the same commit (`API_CONTRACT.md`, `V2_DESIGN_SPEC.md`, the progress file).

## 7. The first three things to do on any new task

1. Open `FRONTEND_PROGRESS.md`. Find the first unticked sub-task whose decisions are approved and whose dependencies are merged.
2. Open that sub-task in `END_TO_END_PLAN.md`. Read its "Read first" list for the phase, its steps, its files and its acceptance test.
3. Before writing code, read the contract rows and design lines the task names. Write the test first when the task says so.

## 8. Where things live

| Thing | Path |
|---|---|
| Frontend app | `web/src/` (`App.tsx`, `components/`, `lib/api.ts`) |
| Frontend tests | `web/src/**/__tests__/`, `web/e2e/visual/` |
| Design files (source of truth for visuals and copy) | `design/hearth-login-v2.html`, `design/hearth-home-v2.html`, `design/hearth-mediaplayer-v2.html` |
| Backend app | `backend/app/` (`routers/`, `schemas.py`, `services.py`, `streaming.py`, `playback.py`, `ratelimit.py`) |
| Backend tests | `backend/tests/` |
| Backend V2 spec | `docs/frontend/BACKEND_V2_SPEC.md` |
| Deploy | `deploy/` (Caddy, systemd, DuckDNS script) |
| Migration and release runbook (written in W10.0.1 and W11.0.1) | `docs/frontend/MIGRATION_RUNBOOK.md` (not yet written) |
| Audio and subtitle spike report (W3.3.0) | `docs/frontend/v2-spec/AUDIO_SUBTITLE_SPIKE.md` (not yet written) |
| Owner rules | `HANDOFF.md`, `PLAN.md` at the repo root |

## 9. Glossary

- **Family:** the admin role. Signs in with an 8-digit code. Can add, delete, kick devices.
- **Guest:** signs in with a 6-digit PIN for 24 hours. Plays only.
- **Device limit:** 2 playback devices in total for the household (`MAX_PLAYBACK_DEVICES`). A third is refused with 409 `DEVICE_LIMIT`.
- **Stream token:** a signed `t` query value from `POST /api/playback/start`, valid 12 hours, bound to file and device. It is not the login token.
- **Heartbeat:** `POST /api/playback/heartbeat` every 20 seconds. 410 `SESSION_ENDED` means the session was ended elsewhere.
- **Centre loader and corner loader:** the two forms of the shared loader in the home design (`V2_DESIGN_SPEC.md` section 3.4).
- **W-plan:** the end-to-end plan in `END_TO_END_PLAN.md`. **E-plan:** the earlier plan in `FRONTEND_UPDATE_PLAN.md`.
- **Exception #N:** an owner authorisation recorded in `HANDOFF.md` that allows a named change to the frozen player file.

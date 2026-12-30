# Hearth Play V2 — Handover

Status: **Current as of the V2 documentation branch** (`v2-docs`, based on `frontend-production` at `7529959`). Owner: Earuva Teja.

Purpose: a new developer or agent can read this file and know what exists, what works, what is broken, what is risky, and what to do next, without reading the old planning files.

---

## 1. Summary

- Hearth Play is a private media hub. Videos live in a private Telegram channel. The backend streams them through byte-range requests. The frontend is a React single-page app.
- The code on `frontend-production` (`7529959`) includes the login screen, home library, player, admin delete, theme toggle, and deployment files. It is running as the legacy site `teleplay.pages.dev`.
- The V2 work is a planned re-verification and re-design. Nothing in V2 is implemented yet. The plan is in `PLAN.md`.
- Known problems are listed in section 6. The most important are a guest security bug (B-1), unplayable formats (B-2), batch-delete display (B-3), non-working audio switch and subtitle rule mismatch (B-4, B-5), and a failing login loader test.

## 2. Architecture

```
Frontend (web/, React 18 + Vite + TypeScript, Cloudflare Pages)
   │  HTTP JSON, Bearer token; <video> src with a signed stream token (?t=)
Backend (backend/, FastAPI, one uvicorn worker, systemd, Caddy in front)
   ├── Auth: family code (bot-issued, 8 digits, one use) and guest PIN (6 digits, HMAC-stored)
   ├── Library: files, watch progress, subtitles, batch delete
   ├── Playback: device-limited sessions (in memory), heartbeat, kick
   ├── Streaming: byte ranges from Telegram, 1 MiB chunks, head cache, FloodWait handling
   └── Bot: ingests uploads, forwards to the storage channel, registers metadata
Database: PostgreSQL on Neon in production; SQLite in tests only
Telegram: bot, optional helper bots, private storage channel
```

Facts verified by audit (`7529959`):
- All API routes are under `/api` (`backend/app/main.py:215-218`).
- Access tokens are HS256 JWTs (python-jose). Lifetimes: access 7 days, refresh 30 days, stream token 12 hours.
- Every request reloads the user and checks a token version. Guest tokens also check a guest version cached for 3 seconds.
- Rate limiting is in-process: per device 5 per hour, plus a per-IP limit of 20 per hour (`backend/app/ratelimit.py`).
- Playback limit: 2 devices by default; heartbeat 20 s; session TTL 75 s.
- Byte cache: head cache of 8 MiB per file, up to 10 entries, 300 s TTL.
- Media probe (ffprobe) runs at ingest; results stored in `files.audio_tracks`.
- Subtitles: sidecar `.srt` and `.vtt` linked on upload; SRT converted to WebVTT; files over 1 MiB refused.

## 3. Backend facts

### 3.1 Routes (summary)

| Area | Routes | Access |
|---|---|---|
| Health | `/health`, `/health/ready` | Public (ready checks database and Telegram) |
| Auth | `/auth/bot/info`, `/auth/verify-code`, `/auth/guest/login`, `/auth/refresh`, `/auth/me`, `/auth/logout`, `/auth/logout-all` | Login routes public and rate limited; others need a token |
| Files | list, counts, continue-watching, detail, subtitles, progress (GET/POST/PUT), delete, batch-delete | Any user for reads; admin for delete |
| Playback | `/playback/start`, `/heartbeat`, `/stop`, `DELETE /{device}`, `/active`, `/count` | Any user; kick is admin |
| Stream | `GET` and `HEAD /stream/{file_id}` with `?t=`; thumbnail | Stream token, or bearer for thumbnail |

Full list with status codes: `backend/app/routers/`.

### 3.2 Data model

Tables: `users`, `family_members`, `folders` (unused by the flat product; kept), `files`, `watch_progress` (unique per user and file), `file_subtitles`, `login_codes`, `guest_credentials` (single row).

Startup behaviour (`backend/app/database.py`): creates tables, adds `files.audio_tracks` if missing, creates a unique index on `channel_message_id` (skipped with an error log if duplicates exist), widens `login_codes.code`, seeds `family_members` from `AUTH_USERS`, and reconciles user roles. This runs on every boot (B-8).

### 3.3 Configuration

`backend/app/config.py` is the source of truth for settings. Required keys, optional keys and defaults are in `DEPLOY.md` section 3. Known mismatches: `.env.example` omits eight keys and says 90 days for `REFRESH_TOKEN_DAYS` (default 30); `REFRESH_TOKEN_DAYS` default and `.env.example` disagree (B-11); two login-code TTL settings are validated but never read (B-12); eight keys are missing from `.env.example` (B-13).

### 3.4 Tests

24 pytest files plus `conftest.py` under `backend/tests/`. Run with `.venv/bin/python -m pytest -q` from `backend/` after installing `requirements-dev.txt`. No CI runs them (B-27). Keep-or-retire decisions are in `TEST_PLAN.md` section 9.1.

## 4. Frontend facts

- Stack: React 18.3, Vite 5.4, TanStack Query 5.90, zustand 4.5, Tailwind 3.4, TypeScript 5.9, Vitest 2.1, Playwright 1.66.
- Boot: `web/src/App.tsx` runs a state machine (`loading`, `login`, `transition`, `ready`, `error`). A 10-second boot timeout shows a retry screen. Sign-in transition waits for the library (chunk and first page, prefetched) with a 650 ms minimum and a 10 s cap (U2.2.2, O-38). The boot screen offers one action, Try again, and says so when offline (U2.2.3). Theme (U2.3, O-39): dark by default; signed-in visitors get the saved theme before first paint, and the boot screen, loader and transition follow it. The sign-in screen is always dark (O-40); every sign-in and sign-out resets the choice to dark.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:37e4d818e6d72f0d3b9295c2ac6110d4e1f9338b5e770013a32d19e69cc6eda5 -->

- Token storage: `localStorage` keys `access_token` and `refresh_token`. Other keys: `hearth_theme`, `hearth_thumbs`, `hearth_player_prefs`, `hearth_device_id`, `hearth_resume_v2:<account-id>`.

<!-- /coderabbit-ai-generated:v1 -->
- Dark theme is the default. `web/index.html` sets a static `class="dark"` on `<html>`. There is no inline script that sets `data-theme` before React loads yet; that is `U2.3.3`.
- Home: `FileBrowser.tsx` (about 1,090 lines) lists 24 items per page, with search (80 ms debounce), filters, sort, load-more and an intersection observer. Delete and batch delete open the confirm modal.
- Home background is an animated canvas (`HomeBackground.tsx`, about 20 fps). This breaks the owner's static rule and is to be removed (B-19).
- Player: `MediaPlayer.tsx` is about 4,335 lines. It contains the quality menu, audio section (single-track shows Original only), subtitles, picture size, gestures, touch lock, D-pad navigation, the error card and the device-limit dialog. Split under `U3.5`.
- Large files: `MediaPlayer.tsx` (4,335), `home/home.css` (2,312), `index.css` (1,101), `lib/api.ts` (1,094), `FileBrowser.tsx` (1,090).
- Tokens exist twice: `web/src/index.css` and `web/src/components/home/home.css`. Consolidation is `U2.1.6`.
- Dead or duplicate code: listed in `PLAN.md` B-18.

## 5. Deployment and operations facts

- Frontend host: Cloudflare Pages, legacy project `teleplay` (`teleplay.pages.dev`), V2 target `hearth.pages.dev` (not created yet).
- Backend host: Netcup/Neoberg VPS running `hearth.service` (uvicorn, one worker, `MemoryMax=400M`) behind Caddy with a DuckDNS hostname (`deploy/`).
- Database: Neon PostgreSQL, pooled host for the app, direct host for backups (`deploy/backup-neon.sh`). The runbook runs backups by hand; no backup schedule is installed (K-17, `O-16`).
- Canonical step-by-step runbook: `deploy/README.md`. Plan: `DEPLOY.md`. Owner steps: `OWNER_ACTIONS.md`.
- Pages build: `web/`, `npm ci && npm run build`, output `dist`. SPA fallback in `web/public/_redirects`. No `_headers` file yet.
- Documentation conflicts found: production branch (`main` in docs, `frontend-production` in governance; B-15), Python version (3.11 vs 3.13; `O-7`), Node version not pinned (B-27).
- Git hygiene: `.gitignore` covers `.env`, `*.db`, sessions, `dist/`, `test-results/`. Gaps: `*.db-journal`, `*.db-wal`, `*.sql`, `*.pem`, `*.key` (B-26).

## 6. Known issues

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:059a9efc298fb081b537945de2d92621d48202c8b2639dd5e944cb9f69f477da -->

Severity: **H** high, **M** medium, **L** low. Full bug register with evidence: `PLAN.md` section 5.

**K-33 (medium, U3.4.13):** Fixed watch progress and counts carrying over across accounts. Each sign-in has a separate cache, and ending or replacing a session removes its queries. The player also scopes offline resume positions to the account confirmed by `/auth/me`; the old copy had no owner and is discarded.

<!-- /coderabbit-ai-generated:v1 -->

| ID | Sev | Issue | Status / task |
|---|---|---|---|
| K-32 | L | Closed 23-12-2026: the boot test checked a hard-coded `html,body` colour that U2.3 had moved to `--boot-bg`. The test now checks the dark boot tokens and the body rule that uses them (owner approved). | Closed on `u2-4-sort-fallback` |
| K-31 | L | Closed in the follow-up to U2.3 (O-41): the duplicate `--color-ink` is resolved. The home alias group in `.hb-home` is now `--home-color-*` (unused by any element, so no visual change); the sign-in `--color-ink` is the only definition. `login.tokens` U1.3.3-02 passes on laptop, TV and phone. | Closed |
| K-1 | H | Guest `logout-all` can sign out other guests (B-1) | Fixed on `v2/u1-1-1-guest-logout-all` (admin only, 403 for guests). Owner merges the PR. |
| K-2 | H | MKV, HEVC and AC3 media do not play (B-2) | Open. `U3.3.1`. |
| K-3 | H | Batch delete leaves deleted cards on page 2 and later (B-3) | Open. `U2.5.1`. |
| K-4 | H | Audio track switch has no effect (B-4) | Open. `U3.2.1`. |
| K-5 | H | Subtitle English rule differs between backend and player (B-5) | Open. `U3.2.2`. |
| K-6 | H | Hover and focus prewarm creates playback sessions (B-6) | Closed in U2.6.1 (branch `u2-6-playback-entry`): the prewarm is removed; e2e `playback.u26.spec.ts` checks that hover and focus on 20 cards send no `/playback/start`. |
| K-7 | M | Closed in U1.2.3. The W6.2.1 loader test failed on all viewports. Cause: the test checked `not.toHaveClass(/open/)` on the centre loader after it had been removed from the DOM, which a negated class check cannot pass. The app was correct: the loader closes about 2 s after sign-in and home appears. Fixed by asserting the loader is gone (`toHaveCount(0)`). |
| K-8 | M | Lint warnings in `MediaPlayer.tsx` (3 React hook dependency warnings; `--max-warnings 0`) | Closed 22-12-2026 on `k8-lint-hooks`. Two callbacks now list `triggerLockFx` (a stable callback, so no behaviour change). The stall-reconnect effect keeps its deliberate `[buffering]` trigger with a reviewed `eslint-disable-next-line` and a comment. Owner approved unfreezing the player for this (O-22). `npm run lint` passes. |
| K-18 | M | Backend `ruff check .` reports 19 errors (no ruff config in the repo; default rules). Found by `U5.1`. | Open. `U5.10` (repository cleanup); owner may choose a baseline instead. |
| K-19 | M | Backend `mypy app` reports 89 errors in 14 files. Found by `U5.1`. | Open. Owner decides between fixing (`U5.10`) and a documented baseline. |
| K-9 | M | Stream token in the URL query string (B-7) | Open. `O-5`, `U3.5.2`. |
| K-10 | M | Schema changes run on every boot (B-8) | Open. `U4.6`. |
| K-11 | M | No client-side attempt feedback (B-9) | Closed in `U1.2.1` (the countdown shows and locks the keypad; T-U1.2.1-01, unit and e2e). Closure to be confirmed by the owner at `D1b`. |
| K-12 | M | Home background animated against the static rule (B-19) | Open. `U2.7.1`. |
| K-13 | M | External fonts block the critical path (B-20) | Closed in `U1.3.2`: fonts are self-hosted, zero third-party requests on the login page (`O-13`). |
| K-24 | L | Bricolage Grotesque is served from the `wght` file only; the Google `opsz` axis is not included, so the display face may look slightly different at some sizes. | Open. Check on owner devices after the cutover; if it matters, add the optical-size files. |
| K-25 | L | On the laptop viewport the login footer's first words do not show ("video library." only). Same on the base before U1.3.4, so pre-existing. Seen in the U1.3.4 screenshots. | Open. Check in the U2 footer / login polish, not in U1.3. |
| K-26 | M | `MediaPlayer.tsx` `fetchRole()` calls `GET /auth/me` again when a video opens, and fails open to `admin` on any error. `api.ts` says `fetchMe` must fail closed. The backend enforces admin-only writes, so the risk is UI-only. | Open. Found in `U1.3.5`. Fix in `U3` (player) or earlier by owner decision: reuse the session role, fail closed to guest. |
| K-27 | L | `refresh_tokens.expires_at` has no index. The periodic purge (every 5 minutes, all accounts) scans the table. Fine while the table is small (a few devices per account over 30 days). | Open. Add an index in a later schema task if the table grows. |
| K-30 | L | Sign-in design is locked (DESIGN.md section 3, item 3), re-frozen 21-12-2026 after `O-19` to `O-21` (PR #109). Owner sign-off pending (`D1b`). Changes are limited to tests, bug fixes and unnoticeable fixes; any visible change needs a new owner decision. The uploaded reference `hearth-login-v2.html` is not in the repo and is not a source for the build. |
| K-29 | L | Sign-in scene speed (U1.3.8 revision 2) is measured in headless Chrome only: scene main-thread share and keypad-ready time. Real-device check on a phone and a laptop is the owner's, before PR #107 is merged. |
| K-28 | L | Sign-in on phone: the protected blocks (header, headline, PIN card, footer) cover most of the screen, so the `#%@` field shows mostly in the side margins. By design: text is never disturbed. Owner may ask for more field on phone. |
| K-14 | M | Byte cache may exceed the VPS memory budget (B-21) | Open. `O-10`, `U3.4.2`. |
| K-15 | M | WARP installer piped from a third-party URL, unpinned (B-25) | Open. `U4.4`. |
| K-16 | M | Deployment docs contradict the code (B-28) | Open. `O-8`. |
| K-17 | M | No backup schedule installed; legacy `teleplay.pages.dev` has no redirect to `hearth.pages.dev` (B-29, O-15, O-16) | Open. `U4.7`, `U4.12`. |
| K-23 | L | Closed 21-12-2026 by the owner's decision O-18. Login bundle: the sign-in entry script is 94 765 bytes gzip after the route split (`U1.3.7`), within the 130 000 budget. Phone keypad-ready on Slow 4G with 4× CPU is about 3.9 s (3 857 ms to 3 885 ms in later measurements); the 3.0 s target is retired for login and the owner accepts about 4 s. | Closed. |
| B-30 | L | Closed in U1.4.1 (PR #108). The periodic expired-session purge used `0.0` as its "never run" value, compared with `time.monotonic()`. On a host up less than 5 minutes (for example after a VPS reboot) the first purge was skipped. The purge now uses `None` as the sentinel. The U1.3.6-03 test failed for the same reason in a fresh process; its fixture now resets the timestamp to `None`. | Closed. |
| B-32 | L | Filter chips did not change the list on the live site. Closed 22-12-2026: the owner confirmed the chips work after the merge. The page applies the watch rules to loaded rows (O-30); the repo backend supports `watch`. Full server-side paging needs the VPS backend redeploy (owner action, deferred until repo work is complete). | Closed (owner confirmed). VPS redeploy still needed for full paging. |
| B-33 | L | Portrait phones show one glow only: the 16:9 source cannot fit two glows in a portrait crop. Decision O-24 (keep, or owner supplies a portrait source). | Open, owner decision (O-24). |
| R-13 | L | The 1920 and 2560 background files are upscaled from the 1672 px source; a larger owner source would sharpen them, though they are soft gradients. | Accepted for U2.1.1; revisit if the owner supplies larger files. |
| B-31 | L | Fixed on `fix/login-theme-after-logout` (22-12-2026). After sign-out the sign-in scene read the dark-theme attribute left on `<html>` by the app, so its text and glyphs looked dark. The sign-in screen now lifts the attribute while shown and restores it on unmount. A fresh load already had no attribute, so the look matches the approved sign-in design. | Solved. Owner confirmed on 22-12-2026 after sign-out (several attempts, no dark rail text). |
| K-22 | L | Closed in `U1.3.4`: the canvas that caused the intermittent reduced-motion failure is removed, and test E2.3.2 is retired (replaced by U1.3.4-01 and -02). | Closed |
| K-21 | L | Errors outside the auth surface (playback, streaming, files) still send a plain-string `detail` in places. Auth surface is done (U1.1.5, `docs/v2/ERROR_CODES.md`). | Open. Convert in the part that owns each route (`U2`, `U3`). |
| K-20 | L | Closed in U1.2.1. The login screen says "Family codes expire in 5 minutes", hard-coded. The server now honours `LOGIN_CODE_TTL_MINUTES`, so the text can drift (found in U1.1.4) | Open. `U1.2.1`: show the lifetime from the server. |

Also noted: the audit found about 60 remote branches, mostly historical. Decision `O-8`.

## 7. Residual risks

See `PLAN.md` section 6 (R-1 to R-12). The top three for V2:
1. **Memory on the VPS** under concurrent streams (R-1).
2. **Telegram limits or account restrictions** affecting ingest and streaming (R-3).
3. **Device codec support**, especially HEVC and AC3 on TV browsers (R-9).

Security notes for the owner:
- Access tokens sit in `localStorage`. A script injection would expose them (R-7). Keep third-party scripts out.
- Stream tokens sit in the URL. They can appear in browser history, proxy logs, or screenshots until they expire (B-7).
- Access tokens last 7 days with no rotation (`O-4`). Logout ends the refresh token of that device (U1.1.3), but a copied access token stays valid until it expires (up to 7 days). A stateless access token has no per-device revocation without a new table or a short lifetime; this is accepted for V2 and noted for V2.1.
- After upgrading to the U1.1.3 build, each family device signs in once more: refresh tokens issued before the change have no stored session and are refused (fail closed).
- Rate limits and playback state reset when the service restarts (R-2).
- Rate limits are per process and per IP. A botnet with many addresses gets 20 family-code guesses per hour per address (U1.1.2).
- Bucket memory is capped at 5,000 keys. Under a flood of new keys the oldest buckets are evicted, which fails open for those keys (U1.1.2).
- A successful sign-in clears the IP bucket too, so one valid sign-in on a shared network resets that network's budget. A family code is one-use, so this does not weaken the code itself (U1.1.2).

- A budget expiry cancels the in-flight work. The database work in flight is cancelled, so uncommitted changes are not saved. A response that has already started is closed without a complete body (U1.1.6).

### Security review U1.1.8 (CSRF, replay, stream-token scope)

Scope: confirm no cookie-based auth exists, and confirm stream tokens are bound to one file and expire.

- **Cookies:** none. The API sets no cookies (`set_cookie` is not used in `backend/app`), and the web app does not send credentials (`withCredentials` and `credentials` are not used in `web/src`). Browsers therefore attach nothing ambient to API calls. Bearer headers and the `?t=` stream token are sent explicitly, so classic CSRF does not apply to the current design.
- **CORS:** `allow_credentials=True` with an explicit origin list (`CORS_ORIGINS` and the regex). It is harmless today because nothing uses credentials. If cookie auth is ever added, this flag needs a fresh review (or set it to `False` first). Not changed in U1.1.8.
- **Stream token scope:** `verify_stream_token` checks signature, expiry (`exp` via `jwt.decode`), token kind (`typ`), file binding (`fid`), device presence (`did`) and the guest revocation floor. The family path also checks `ver` and `uid` against the database in `_auth_stream`. Tests: `tests/test_stream_token_scope.py` (T-U1.1.8-01, -02).
- **Access tokens are not stream tokens:** checked by the token kind (T-U1.1.8-02 test 4).
- **Replay (residual, accepted):** a stream token is a bearer value in the URL. Anyone who holds the full URL can replay it on that file until `exp` (`STREAM_TOKEN_HOURS`, default 12). Logout-all invalidates family stream tokens through `ver`. Single-device logout relies on the playback session check. Logs do not record `?t=` (Caddy skips `/api/stream/*`; uvicorn runs with `--no-access-log`).
- **Expiry:** default 12 h, configured 1–72 h (`STREAM_TOKEN_HOURS`).

## 8. Decisions

All 16 decisions (`O-1` to `O-16`) are accepted at the recommended options on 19-12-2026. See `PLAN.md` section 4 and `OWNER_ACTIONS.md` section A.

## 9. Branches and history

- `frontend-production`: protected production branch. Head `7529959` (PR #82 merged).
- `main`: exists on the remote; deployment role to be confirmed under `O-1`.
- `v2-docs`: this documentation branch, pushed. Pull request #83 is open against `frontend-production`.
- Earlier feature branches (`W*`, `E*`, `T12.*`, `t13.*`, `hearth/*`, `docs/*`, `images-brand-replace`, `ms-files-update`, `wip/t2`, and others): historical. Their work is in `frontend-production` or superseded. Prune only after the owner approves the list (`O-8`).
- Pull requests #77, #78, #80, #81 and #82 are merged. PR #79 is closed without merging; its commits are inside PR #82.
- This documentation set is pull request #83 (`v2-docs` into `frontend-production`).

## 10. Where things are

| Need | Look at |
|---|---|
| Agent rules | `AGENT.md` |
| What to build and in what order | `docs/v2/PLAN.md` |
| What is done | `docs/v2/PROGRESS.md` |
| Look and feel | `docs/v2/DESIGN.md` |
| How to test | `docs/v2/TEST_PLAN.md` |
| How to deploy | `docs/v2/DEPLOY.md`, `deploy/README.md` |
| How to develop | `docs/v2/DEVELOPER_MANUAL.md` |
| What the owner must do | `docs/v2/OWNER_ACTIONS.md` |
| Current state (this file) | `docs/v2/HANDOVER.md` |
| Review of PR #82 | `docs/reviews/18-12-2026-pr82-review.md` |

## 11. Retired or superseded files

These are still in the repository. Retirement is decision `O-8`.

| File | Status |
|---|---|
| `AUDIT_REPORT.md` (146 KB) | Superseded by this audit. Retire after `U4.9`. |
| `docs/ARCHITECTURE.md`, `docs/SETUP.md`, `docs/DEPLOYMENT.md`, `docs/RELEASING.md` | Marked historical; contain outdated facts (B-28). Retire after `U4.9`. |
| `CONTRIBUTING.md` | Outdated (Docker, `/android`, file location for `.env`). Retire or rewrite after `U6.1`. |
| `README.md` | Keep; update the stream and rate-limit wording (B-10, B-14) in `U6`. |
| `PLAN.md`, `PROGRESS.md`, `HANDOFF.md` (root) | Replaced by pointers to `docs/v2/` in this branch. |

## 12. Next steps for the next session

Latest: U3.1 media audit merged (PR #154). Next: U3.2 Tracks and subtitles; its sub-tasks and the HAR-derived items are in `PLAN.md`. HAR audit report: `docs/HAR_AUDIT_REPORT.md` (branch `audit-report`, PR to `frontend-production` pending).

Latest: U2.4 Library (branch `u2-4-library`, PR pending): server sort (newest, oldest, title, recent) echoed by the API, keyset cursor paging for newest, oldest and title (O-44 to O-47), folder delete variant and the duplicate playback speed list removed. The owner must run `backend/scripts/migrations/u2_4_library.sql` on Neon before the backend deploy. K-32 is the one pre-existing failing boot test. Next: U2.5 Delete flows.

Latest: Sign-in polish (branch `login-polish-v3`, O-42, O-43): the sign-in screen starts light with a top-bar theme button on every device, the choice is per tab; the card text is dark in dark mode (the scene reads the sign-in tokens); the sign-in button has dark colours and a readable disabled state. Home theme rules are unchanged (O-40). G-U1 design sign-off for the dark sign-in screen is pending the owner. Next chat: U2.4 Library: lists, search, filters, cards.

Latest: `U1.4.2` (frontend unit and component tests for the U1.2 items, new `LoginScreen.test.tsx`) is on `feat/u1-4-2-frontend-unit-tests`, PR #109, no product change; the owner merges it, then the next task is `U1.4.3`. Before that: `U1.4.1` (backend tests, PR #108, open). Previously `U1.3.8` (sign-in scene, owner decision `O-17`) was on `v2/u1-3-8-login-scene`, PR #107 (merged), updated after the owner's third review (revision 4: rail and hero ported from the owner's reference `hearth-login-v2.html`; desktop rail sharp and cut at the blocks, phone strips and rows blurred as the reference; the reference file is not in the repo). Before that, the second review (revision 3: rail blur 5 % at rest and 30 % near a block, phone strips 20 %, header and footer cards widened by 28 px on desktop and 12 px on phone). Earlier in the review: header and footer cards, phone centre line removed, scene rebuilt from background-image elements. The owner merges PR #107. Next task on the owner's go: `U1.4.1` (backend contract and security tests for U1.1 items), in a new chat.

1. Owner merges PR #83 (`v2-docs` into `frontend-production`).
2. `U5.1` (test harness) is done on branch `v2/u5-1-test-harness`, with a PR open for the owner to merge. It added `npm run e2e`, `npm run verify`, `backend/scripts/verify.sh`, the `.nvmrc` pin (20), the fake API under `web/e2e/fake-api/`, and a fixture that blocks external network in tests. Two backend checks and web lint still fail, recorded as K-8, K-18 and K-19.
3. `U1.1` is complete (`U1.1.8`, PR #92). `U1.2.1` (B-9, K-20) merged (PR #93). `U1.2.2` merged (PR #94). `U1.2.3` merged (PR #95; K-7 closed, accepted by the owner). `U1.2.4` merged (PR #96). `U1.2.5` (keypad parity, PR #97) is open for merge. `U1.2.6` (deep-link `?code=`: one use, URL cleaned, no referrer) is done on branch `v2/u1-2-6-deep-link`, PR open for the owner. With both merged, **U1.2 is complete**. `U1.3.1` (measurement only, baseline in `TEST_PLAN.md` section 7) is done on branch `v2/u1-3-1-performance`, PR open for the owner. Next: **`U1.3.2`** (remove the render-blocking external fonts, B-20, decision O-13). K-23 decided 20-12-2026: keep the targets; fix by route split in new task `U1.3.7`. `U1.3.2` (B-20, self-hosted fonts) is done on `v2/u1-3-2-fonts`, PR open. `U1.3.3` (sign-in colour tokens to `web/src/styles/tokens.css`) is done on `v2/u1-3-3-tokens`, PR open. `U1.3.3` merged (PR #102). `U1.3.4` (static background; canvas removed; K-22 closed) is done on `v2/u1-3-4-static-bg`, PR #103. `U1.3.5` (session bootstrap: tests and measurement; K-26 found in the player) is done on `v2/u1-3-5-session-bootstrap`, PR #104. `U1.3.6` (family sign-in from 5 to 3 statements; K-27 noted) is done on `v2/u1-3-6-verify-cost`, PR #105. `U1.3.7` (login route split; budget met; phone keypad target not met, K-23) is done on `v2/u1-3-7-login-split`, PR #106. With #103–#106 merged, U1.3 is complete except the K-23 decision. Next: the owner's decision on K-23, then `U1.4`. Known limit: the boot-time check (`checkSession`) when offline is not part of U1.2.2.
4. **K-7** is closed (U1.2.3): a test bug, not an app bug. See the K-7 row in section 6.
5. Continue `U1` in the order of `PLAN.md`. Update `PROGRESS.md` at each commit.

## 13. Known gaps and how each will be closed

| # | Gap | Closed by |
|---|---|---|
| 1 | Lint, ruff and mypy fail, so the verify commands are red | Closed by design: they report honestly. Fixes are `U3.5` (K-8), `U5.10` (K-18, K-19) or an owner-approved baseline |
| 2 | Performance targets are proposals; login baseline measured in `U1.3.1` (not met for login JS and phone TTI, K-23); fonts not measured in this environment | Home and player measured in `U2.7.2`, `U3.1.2`, `U3.6.6`; targets confirmed or changed then, recorded in `TEST_PLAN.md` section 7 |
| 3 | Login loader test (K-7) fails on all three viewports; may be an app issue | Investigated first in `U1.4.3`, before any test change |
| 4 | Guest `logout-all` bug (B-1) found by reading code, not reproduced | Closed: reproduced by `T-U1.1.1-01` (failed before the fix, passes after) |
| 5 | Deployment details (NAT64/WARP path, Caddy specifics) come from the deploy audit, not a live check | Checked on the VPS by the owner in `U4.4` (`OWNER_ACTIONS` F3, F3.6) |
| 6 | Legacy docs (`AUDIT_REPORT.md`, `docs/` old files, `CONTRIBUTING.md`) and about 60 stale branches still contradict V2 | Retired under `O-8` after `U4.9` |
| 7 | Decisions were accepted as recommended, not individually reasoned by the owner | Each has a stated reversal path in `PLAN.md` section 4; the owner can change one at any time |
| 8 | The redirect method for the legacy `pages.dev` domain (in `_redirects`, per `U4.12`) is not yet tested on this account | Tested when `U4.12` is implemented, and checked by `curl` on the legacy URL |
| 9 | Background source images are not in the repository | Owner supplies them (`OWNER_ACTIONS` B5) before `U2.1.1` |

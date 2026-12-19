# Hearth Play V2 — Test Plan

Status: **Plan for approval.** Owner: Earuva Teja. Executor: agent (`U5`), with owner device checks.

This document replaces the legacy test approach. Old test files are kept only until their replacements land (section 9). No test may read design HTML, screenshots, or other reference files from the repository. No test may depend on external hosts (fonts, CDNs, third-party APIs). All live-service checks are owner actions (section 8).

---

## 1. Principles

1. **Test first per task.** Each sub-task of `PLAN.md` gets its test cases written before the fix.
2. **Every case has an ID that traces to a task.** Format: `T-<task>-<nn>`, for example `T-U1.1.1-01`.
3. **Fake the outside world, not the product.** Telegram is faked at the client boundary. The database is real (SQLite in backend tests, a PostgreSQL service in the staging run). Network faults are injected in the browser.
4. **Three viewports and two themes are the default matrix** for any visual or layout case.
5. **A gate is evidence.** Each gate records the commit, date, command, and the result counts in `PROGRESS.md`.

## 2. Test layers

| Layer | Tool | Scope | Runs on |
|---|---|---|---|
| L1 Unit | Vitest (jsdom) | Pure logic, hooks, reducers, mappers | Every commit |
| L2 Contract | pytest + FastAPI test client + JSON fixtures | Request and response shapes, status codes, error codes | Every commit |
| L3 Backend integration | pytest, SQLite, fake Telegram client | Auth lifecycle, library, delete, streaming, playback sessions | Every commit |
| L4 End-to-end | Playwright (Chromium) against the built app and a fake backend | User flows per screen | Every commit (subset), full run before freeze |
| L5 Fault injection | Playwright route interception and CDP throttling | Offline, slow, dropped, 5xx, timeout, malformed | Before freeze |
| L6 Accessibility | axe-core in Playwright, keyboard-only scripts, contrast script | WCAG 2.2 AA | Before freeze |
| L7 Performance | Playwright CDP throttling, Lighthouse-style timing, backend timing logs | Targets in section 7 | Before freeze and at cutover |
| L8 Device | Owner, real phone, real TV browser | Scripts in section 8 | At each freeze and staging |

## 3. Harness (task `U5.1`)

- **Commands** (after `U5.1`):
  - `npm run typecheck`, `npm run lint` (zero warnings), `npm run build`, `npm run test` (Vitest), `npm run e2e` (Playwright, renamed from `e2e:visual`).
  - Backend: `python -m pytest -q` from `backend/`, with `ruff check` and `mypy` as documented.
  - One aggregate command `npm run verify` and `backend/scripts/verify.sh` that run everything in order.
- **Playwright browser:** the Chromium headless shell path is set through `PLAYWRIGHT_CHROMIUM_EXECUTABLE` in the sandbox. On the owner's machine, `npx playwright install chromium` is used. The config must read the variable and must not hard-code a path.
- **Fake backend for E2E:** a small Node server under `web/e2e/fake-api/` serves the contract fixtures and simulates auth, library and playback. The E2E suite never calls the live VPS.
- **No external network:** Playwright routes block all hosts except `localhost`. Fonts are self-hosted (`O-13`). Any request to another host fails the test.
- **Probe rule:** temporary probe specs use the name `zz-probe*.spec.ts`, are deleted before commit, and are never merged.
- **Node version:** pinned in `.nvmrc` (`U5.1`). Python version pinned as decided in `O-7`.
- **Determinism:** fixed clock in E2E via Playwright `clock` API for timers; seeded random for any visual generation.
- **Artifacts:** on failure, trace and screenshot are kept under `web/test-results/` (git-ignored). Nothing is committed from results.

## 4. Viewports and themes

| Name | Size | Device scale | Input | Used for |
|---|---|---|---|---|
| phone-portrait | 390 × 844 | 2 | touch | login, home, player, gestures |
| phone-landscape | 844 × 390 | 2 | touch | player, navbar at 56 px |
| tablet-portrait | 768 × 1024 | 2 | touch | home, login |
| laptop | 1280 × 800 | 1 | mouse and keyboard | all screens |
| tv | 1920 × 1080 | 1 | keyboard (D-pad emulation) | all screens, focus order |

Themes: `dark` (default) and `light`. Every visual case runs in both. Behaviour cases run in `dark` unless stated.

## 5. Test cases by part

Format: ID — case — layer — expected result. Only the key cases are listed here; each sub-task may add more cases in its own commit, and the count is recorded in `PROGRESS.md`.

### 5.1 Part 1 — Login (`U1`)

**U1.1 Backend authentication**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.1.1-01 | Guest A calls `logout-all` | L3 | Guest B's token still valid (`/auth/me` 200). Fails before the fix (B-1). |
| T-U1.1.1-02 | Admin calls `logout-all` | L3 | Admin's other sessions end as designed; guests unaffected. |
| T-U1.1.2-01 | Five wrong codes from one device | L3 | Sixth attempt returns 429 with `Retry-After`. |
| T-U1.1.2-02 | Device-id rotation from one IP | L3 | IP bucket applies; 429 after the IP limit. |
| T-U1.1.2-03 | Success resets the device bucket | L3 | Next attempt allowed. |
| T-U1.1.3-01 | Refresh token expiry | L3 | 401 after expiry. |
| T-U1.1.3-02 | Refresh token reuse after logout | L3 | 401 (and, if `O-4` = rotation, the whole family revoked). |
| T-U1.1.4-01 | Login code TTL from config | L3 | Code expires at the configured minutes (not 5 hard-coded). |
| T-U1.1.5-01 | Every error code in the contract table | L2 | Status and `code` match the table; frontend mapping test passes. |
| T-U1.1.6-01 | Database down during `/auth/verify-code` | L3 | 503 with `SERVICE_UNAVAILABLE` within 10 s; no stack trace in body. |
| T-U1.1.7-01 | Log scan during a full login run | L3 | No code, PIN or token in logs. |
| T-U1.1.8-01 | Stream token issued for file A used on file B | L3 | Rejected (401 or 403). |
| T-U1.1.8-02 | Stream token used after its expiry | L3 | Rejected (401). |
| T-U1.1.2-04 | Repeated failures from one device across windows | L3 | Limit applies per device and IP window; the family account is not locked permanently. |

**U1.2 Frontend login states**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.2.1-01 | 429 response shows countdown from `retry_after_seconds` | L4 | Countdown visible; keypad disabled until zero; then enabled. |
| T-U1.2.2-01 | Offline during submit | L5 | One error message, one retry action; announced once to screen readers. |
| T-U1.2.2-02 | Server 500 during submit | L5 | Unavailable message; no duplicate toast. |
| T-U1.2.2-03 | Request timeout (no response for 10 s) | L5 | Timeout message; retry works. |
| T-U1.2.3-01 | Retry after failure | L4 | Spinner appears once, controls disabled while busy, state clean after success. |
| T-U1.2.5-01 | Keyboard and D-pad only sign-in | L4 | Complete sign-in using arrow keys and Enter. |
| T-U1.2.6-01 | Deep link `?code=` | L4 | Code used once; address bar cleaned; back button does not replay the code. |

**U1.3 Login performance**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.3.2-01 | No third-party request before first render | L4 | Zero requests to non-`localhost` hosts. |
| T-U1.3.5-01 | Warm start with token | L4 | One `/auth/me` call on the critical path. |
| T-U1.3.6-01 | Verification cost of one login, p95 | L3 | Within the login server-time target (section 7). |

**U1.4 Login end-to-end matrix**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.4.3-01 | Family code sign-in, each viewport, each theme | L4 | Reaches home; no console errors. |
| T-U1.4.3-02 | Guest PIN sign-in, each viewport | L4 | Reaches home as guest; manage controls absent. |
| T-U1.4.3-03 | Wrong PIN ×5 then lockout message | L4 | Message matches server; countdown works. |
| T-U1.4.4-01 | Fault matrix: offline, slow 3G, drop mid-request, 5xx, timeout, malformed JSON | L5 | Each case has one message and one recovery action. |
| T-U1.4.5-01 | Axe scan on login at each viewport | L6 | Zero serious or critical violations. |

### 5.2 Part 2 — Home (`U2`)

**U2.1 Design**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.1.6-01 | No token defined twice | L1 | Test fails if a token name appears in two files. |
| T-U2.1.7-01 | Home screenshots, light and dark, three viewports | L4 | Match approved baselines within the tolerance (G-D2). Baselines are generated from the approved build and kept outside the repository; no baseline image is committed unless the owner approves an exception (`O-9`). |
| T-U2.1.3-01 | Navbar contrast pairs from `DESIGN.md` section 6 | L1 | All pairs meet AA. |

**U2.2 Loading**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.2.1-01 | Skeleton to content, no layout shift | L4 | CLS ≤ 0.02. |
| T-U2.2.2-01 | Sign-in transition ends at readiness, minimum 650 ms | L4 | Never shorter than 650 ms; ends when data is ready. |
| T-U2.2.3-01 | Boot timeout at 10 s | L5 | Fallback with retry; retry succeeds when service returns. |

**U2.3 Themes**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.3.1-01 | Clean profile opens in dark | L4 | `data-theme="dark"` on first paint. |
| T-U2.3.2-01 | Toggle switches without reload; survives reload | L4 | Instant change; value persists. |
| T-U2.3.3-01 | First paint has no wrong-theme flash | L4 | Screenshot at DOMContentLoaded matches saved theme. |

**U2.4 Library**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.4.1-01 | Search, filter and sort combinations | L3 | Results match a reference query on the fixture library. |
| T-U2.4.2-01 | Paging with inserts between pages | L3 | No duplicate or missing items across pages. |
| T-U2.4.5-01 | Lazy images do not load off-screen | L4 | Off-screen images not requested. |
| T-U2.4.6-01 | Empty, no-results and error states | L4 | Each shows its title, sentence and single action. |

**U2.5 Delete**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.5.1-01 | Batch delete across pages 1–3 | L4 | Deleted cards removed on all pages (B-3 reproduction first). |
| T-U2.5.2-01 | Modal focus trap and Escape | L4 | Focus stays in modal; Escape closes; focus returns to trigger. |
| T-U2.5.3-01 | Delete removes DB row and channel message (fake Telegram) | L3 | Both removed; dependents (watch progress, subtitles) removed. |
| T-U2.5.3-02 | Channel delete fails for one of three | L3 | Two removed; one reported with its id; UI shows partial failure. |
| T-U2.5.5-01 | Guest calls delete | L3 | 403. |

**U2.6 Playback entry**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.6.1-01 | Hover and focus on 20 cards | L3 | No playback session created (device slot count unchanged). |
| T-U2.6.2-01 | Every fixture item opens a playable source or a clear error | L4 | Zero broken sources. |

**U2.7 Performance**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.7.1-01 | No animation frames on home after first paint | L4 | No `requestAnimationFrame` loop detected in instrumentation. |
| T-U2.7.2-01 | Library first page latency and payload | L3 + L7 | Targets in section 7. |

### 5.3 Part 3 — Player (`U3`)

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U3.1.1-01 | Compatibility matrix run (MP4/H.264/AAC, MKV, HEVC, AC3, WebM) | L8 + L4 | Results recorded; unsupported shows the decided message. |
| T-U3.2.1-01 | Multi-track file shows options; single-track shows "Original" only | L4 | Matches owner rule. |
| T-U3.2.2-01 | English-only subtitle rule on backend and player | L3 + L4 | Non-English tracks never offered; English offered when present. |
| T-U3.3.2-01 | Media probe stores tracks; player reads them | L3 | `audio_tracks` populated and returned. |
| T-U3.4.1-01 | Range requests: 206, 416, HEAD, suffix ranges | L2 | Correct status and headers. |
| T-U3.4.2-01 | Memory under two concurrent streams | L7 | RSS within budget (section 7). |
| T-U3.4.4-01 | Client disconnect mid-stream | L3 | Resources released; no leaked tasks. |
| T-U3.4.5-01 | Range and headers through Caddy | L2 and owner | 206 and Content-Range present; stream responses not buffered; no compression on media. |
| T-U3.4.6-01 | Decode statistics on test devices | L4 and L8 | Dropped frames within target; software-decode cases recorded in the benchmark notes. |
| T-U3.5.1-01 | Third device hits device limit | L3 + L4 | 409 `DEVICE_LIMIT`; dialog shown once. |
| T-U3.5.2-01 | Stream token expiry during playback | L5 | Renewal happens before expiry; playback continues. |
| T-U3.5.3-01 | Resume after reload at 60 s | L4 | Resumes within 1 s. |
| T-U3.5.5-01 | Gestures on phone emulation | L4 | Brightness, volume, seek, hold 2x, lock. |
| T-U3.5.6-01 | D-pad map in player | L4 | Every control reachable; focus visible. |
| T-U3.5.7-01 | Network drop mid-play | L5 | Error card with one action; resumes after reconnect. |
| T-U3.6.6-01 | Benchmarks | L7 | Section 7 targets. |

## 6. Backend and deployment tests (`U4`)

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U4.1-01 | Every key read by `config.py` appears in `.env.example` | L1 (script) | Zero missing keys. |
| T-U4.2-01 | CORS preflight for `hearth.pages.dev` and preview pattern | L2 | Allowed; wildcard rejected. |
| T-U4.6-01 | Migration dry run on a copy of staging data | L3 | No data loss; row counts match. |
| T-U4.6-02 | Startup without schema changes | L3 | No DDL executed on normal boot. |
| T-U4.7-01 | Backup then restore to a scratch database | owner (L8) | Restore completes; row counts match. |
| T-U4.9-01 | Production smoke: health, login, library, playback start | owner (L8) | Checklist in `OWNER_ACTIONS.md` passes. |
| T-U5.10-01 | Dead-code and unused-file scan | L1 (script) | Zero unreported findings. |

## 7. Benchmarks and targets (proposed; owner approves at `U5.8`)

Measured in the lab with network throttling (Fast 4G and Slow 4G profiles) and on real devices where stated.

| Metric | Target | Where measured |
|---|---|---|
| Login first contentful paint, laptop, Fast 4G | ≤ 1.5 s | L7 |
| Login first contentful paint, phone, Slow 4G | ≤ 2.5 s | L7 |
| Login time to interactive, phone | ≤ 3.0 s | L7 |
| Initial JavaScript for login, gzip | ≤ 130 KB | build report |
| `/auth/verify-code` and `/auth/guest/login` server time, p95 | ≤ 800 ms, measured from the VPS | L3 and owner |
| Library first page server time, p95, warm | ≤ 300 ms | L3 |
| Library first page payload (24 items) | ≤ 40 KB | L3 |
| Home LCP, phone, Slow 4G | ≤ 2.5 s | L7 |
| Home CLS | ≤ 0.02 | L7 |
| Background image, landscape 1920 variant | AVIF ≤ 150 KB; WebP fallback ≤ 200 KB | build report |
| Player time to first frame, p50 / p95, owner network | ≤ 2 s / ≤ 4 s | owner (L8) with L7 proxy |
| Player rebuffer events per 10 min, stable network | ≤ 1 | owner (L8) |
| Seek to new position, first frame | ≤ 2 s | L4 with streaming fixture |
| Resume accuracy | within ±1 s | L4 |
| Backend RSS under two concurrent streams | ≤ 300 MB (service cap 400 MB) | L7 on the VPS (owner runs the script) |

Benchmark runs are recorded with date, commit, device, and network profile in `PROGRESS.md`.

## 8. Manual device scripts (owner, L8)

Run at each freeze on staging, then again after cutover.

**M-1 Sign-in (phone, TV, laptop):** dark theme on a clean browser profile. Sign in with a family code. Confirm the transition, home screen, and theme. Sign out. Sign in as guest. Confirm no manage controls.

**M-2 Library and delete (laptop, admin):** search, change filter, sort. Enter manage mode. Select three items on page 2, delete. Confirm all three disappear everywhere. Check the Telegram channel message is gone (owner check in the channel). Use a test item only.

**M-3 Themes (all devices):** toggle light and dark. Reload. Open in a new tab. Confirm instant switch and persistence. Compare with the approved light and dark screenshots.

**M-4 Playback (phone, laptop, TV):** play one MP4 item, seek forward and back, pause and resume after 60 s, switch quality (Auto and Original), check subtitles on an English-subtitled item, check audio menu on a multi-track item. Record time to first frame with a stopwatch on the owner's network.

**M-5 Network trouble (phone):** turn on airplane mode during sign-in and during playback. Confirm one clear message and recovery after reconnect.

**M-6 TV remote (TV browser):** sign in and play using only the D-pad. Confirm focus is visible and nothing is trapped.

Each script records the device, browser version, date, commit, and pass or fail per step in `OWNER_ACTIONS.md`.

## 9. Legacy test triage (`U5.2`)

Existing tests on `frontend-production` at `7529959`. Default action is **Keep until replaced** (owner decision `O-9`).

### 9.1 Backend (pytest, 24 files)

| File | Covers | Action |
|---|---|---|
| `test_bot_access.py`, `test_bot_db_wake.py`, `test_bot_upload_handlers.py` | Bot access and upload | Keep; extend under U2.5 and U4 |
| `test_config_validation.py`, `test_cors_config.py` | Config rules | Keep; update for `hearth.pages.dev` under U4.2 |
| `test_contract_fixtures.py` | Contract drift | Keep; rebuild fixtures under U1.1.5 |
| `test_files_operations.py`, `test_watch_filter.py`, `test_subtitle_route.py` | Files and watch state | Keep; extend under U2.4 and U3.2 |
| `test_media_probe.py` | Probe | Keep |
| `test_migrate_v2.py`, `test_schema_migration.py`, `test_verify_schema.py`, `test_t12_84_reconciliation.py` | Schema | Rewrite under U4.6 (boot-time DDL removal) |
| `test_playback.py` | Device limit | Keep; extend under U3.5 |
| `test_range_parser.py` | Ranges | Keep |
| `test_stream_cache_auth.py`, `test_stream_disconnect_cleanup.py`, `test_streaming_security.py` | Streaming | Keep; extend under U3.4 |
| `test_subtitles_sidecar.py` | Subtitles | Keep; align to English rule under U3.2.2 |
| `test_telegram_clients.py`, `test_service_unavailable.py` | Telegram and 503 | Keep |
| `test_t12_1_workflows.py`, `test_t12_90_reliability.py` | Workflows | Review under U5.2; rename to behaviour names |

### 9.2 Frontend unit (Vitest, 12 files)

| File | Covers | Action |
|---|---|---|
| `components/ConnectionError.test.tsx` | Boot error | Rewrite under U2.2.3 |
| `components/MediaPlayer.test.tsx` | Player | Rewrite under U3.5 |
| `components/deleteConfirm.test.tsx` | Delete modal | Rewrite under U2.5.2 |
| `components/loaders/loaders.test.tsx` | Loaders | Rewrite under U2.2 |
| `lib/__tests__/api.test.ts` | API mapping | Keep; extend under U1.1.5 |
| `lib/__tests__/contract.test.ts` | Contract | Keep |
| `lib/__tests__/homeW5.test.ts` | Legacy "W5" home behaviour | Rename and rewrite under U2.4 |
| `lib/__tests__/mobilePlayer.test.ts` | Gesture helpers | Keep |
| `lib/__tests__/paging.test.ts` | Paging merge | Keep; add duplicate and delete cases (U2.5.1) |
| `lib/__tests__/store.test.ts` | Store | Keep; update speed list (B-18) |
| `lib/__tests__/useDebouncedValue.test.tsx`, `useThumbnail.test.tsx` | Hooks | Keep |

### 9.3 Playwright (4 files)

| File | Action |
|---|---|
| `e2e/visual/smoke.spec.ts` | Keep |
| `e2e/visual/boot.behaviour.spec.ts` | Rewrite under U1.4 and U2.2 |
| `e2e/visual/login.behaviour.spec.ts` | Rewrite under U1.4; fix the loader assertion (see `HANDOVER.md` known issue on the login loader) |
| `e2e/visual/home.behaviour.spec.ts` | Rewrite under U2.8 |
| `e2e/visual/pixel-diff.ts` | Keep `SEEDED_RANDOM`; remove `diffRatio` if unused (U5.1) |
| `e2e/fixtures/home.ts` | Keep as sample data; rename `DESIGN_LIBRARY` to `SAMPLE_LIBRARY` (U5.1) |

Retirement rule: a legacy test is deleted in the same commit as its replacement passes, and the commit message lists the retired IDs.

## 10. Evidence and gates

For each gate (`G-U1`, `G-U2`, `G-U3`, `G-U4`, `G-D1`–`G-D5`):

1. Run the full command set on a clean clone of the branch.
2. Record in `PROGRESS.md`: commit, date, command, test counts (passed, failed, skipped), coverage summary, benchmark results, and any accepted exceptions.
3. Attach no secrets and no personal data to the record.
4. The owner signs off in `OWNER_ACTIONS.md`.

Zero failed tests and zero lint warnings are required for a gate. Skips must be listed with a reason and an owner-approved exception.

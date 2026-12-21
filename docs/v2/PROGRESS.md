# Hearth Play V2 — Progress Tracker

Last updated: 19-12-2026 (owner's time zone Asia/Kolkata). Owner: Earuva Teja.

Status values: `Not started`, `In progress`, `Blocked (reason)`, `Done (commit)`, `Verified (gate)`, `Frozen (date)`. Definitions in `AGENT.md` section 4.

---

## 1. Baseline (facts at the start of V2)

| Item | Value |
|---|---|
| Production branch head | `frontend-production` at `7529959` (merge of PR #82) |
| Last merged work | PR #82 (`w5-w6-w7-update`) merged by the owner on 19-12-2026 |
| PR #79 (W6 login) | Closed by the owner; its commits are contained in PR #82 |
| PR #80, #81 | Merged earlier (home fixes; connect and boot fixes) |
| Legacy live site | `https://teleplay.pages.dev/` (still live) |
| V2 target | `https://hearth.pages.dev/` (not yet created) |
| Remote branches | About 60, mostly historical (`W*`, `E*`, `T12.*`, `t13.*`, `hearth/*`, `docs/*`). Pruning is decision `O-8`. |
| Repo docs before V2 | `PLAN.md`, `PROGRESS.md`, `HANDOFF.md`, `AUDIT_REPORT.md` and several older docs (superseded; see `U0.3`) |
| Tests before V2 | 24 backend test files; 12 Vitest files (154 tests); Playwright visual and behaviour specs with known failures before PR #82 cleanup |
| Known open items | See `HANDOVER.md` section 6 (issues) and `PLAN.md` section 5 (bug register) |

## 2. Status by task

### U0 — Baseline, audit, documentation rebuild

| ID | Task | Status | Commit / note |
|---|---|---|---|
| U0.1 | Repository audit (backend, frontend, deploy, ops) | Done | Facts in `HANDOVER.md` section 2–5 |
| U0.2 | Rebuild document set under `docs/v2/` and `AGENT.md` | Done | `AGENT.md` `42641ed`; `DESIGN.md` `046b92d`; `PLAN.md` `94c5502`; `PROGRESS.md` and `TEST_PLAN.md` `ae85d9d`; `DEPLOY.md` `f88650e`; `DEVELOPER_MANUAL.md` `3504dc0`; `OWNER_ACTIONS.md` `2ad7d58`; `HANDOVER.md` `b7fb7e6` |
| U0.3 | Retire superseded root planning files | Done (`b7fb7e6`) | Root `PLAN.md`, `PROGRESS.md`, `HANDOFF.md` replaced by pointers; legacy set listed under `O-8` |
| U0.4 | Owner decisions register agreed | Done (19-12-2026) | All 16 decisions accepted at the recommended options; see `PLAN.md` section 4 |

### U1 — Part 1: Login page

| Group | Status |
|---|---|
| U1.1 Backend authentication hardening (U1.1.1–U1.1.8) | In progress: U1.1.1–U1.1.4 merged (PRs #85–#88); U1.1.5 done on `v2/u1-1-5-error-codes` (PR open); U1.1.6 merged (PR #90); U1.1.1–U1.1.7 merged (PRs #85–#91); U1.1.8 done on `v2/u1-1-8-stream-token` (PR open). With U1.1.8 merged, U1.1 is complete |
| U1.2 Frontend login states and loading (U1.2.1–U1.2.6) | Done in code: U1.2.1–U1.2.4 merged (PRs #93–#96); U1.2.5 done on `v2/u1-2-5-keypad-parity` (PR #97, open); U1.2.6 done on `v2/u1-2-6-deep-link` (PR open). With both merged, U1.2 is complete |
| U1.3 Login performance and tokens (U1.3.1–U1.3.7) | In progress: U1.3.1 merged (PR #99); U1.3.2 merged (PR #101); U1.3.3 merged (PR #102); U1.3.4 done on `v2/u1-3-4-static-bg` (PR #103); U1.3.5 done on `v2/u1-3-5-session-bootstrap` (PR #104); U1.3.6 done on `v2/u1-3-6-verify-cost` (PR #105); U1.3.7 done on `v2/u1-3-7-login-split` (PR #106). Phone keypad-ready target not met (3 857 ms, K-23) |
| U1.3.8 | Sign-in background scene restored with text protection (`O-17`) | Done on `v2/u1-3-8-login-scene`; PR opened for the owner to merge |
| U1.4 Login tests and freeze (U1.4.1–U1.4.6) | In progress (21-12-2026): U1.4.1 backend tests on `feat/u1-4-1-backend-tests` (PR #108). U1.4.2 to U1.4.6 follow, one PR each, in order |

Gate `G-U1`: not passed.

### U2 — Part 2: Home page

| Group | Status |
|---|---|
| U2.1 Design: background, navbar, footer, cards (U2.1.1–U2.1.7) | Not started (design spec written in `DESIGN.md`) |
| U2.2 Post-login loading (U2.2.1–U2.2.4) | Not started |
| U2.3 Themes (U2.3.1–U2.3.4) | Not started (dark default already in code; to be verified) |
| U2.4 Library lists, search, filters, cards (U2.4.1–U2.4.6) | Not started |
| U2.5 Delete flows (U2.5.1–U2.5.5) | Not started |
| U2.6 Playback entry (U2.6.1–U2.6.2) | Not started |
| U2.7 Performance and cleanup (U2.7.1–U2.7.4) | Not started |
| U2.8 Home tests and freeze (U2.8.1–U2.8.7) | Not started |

Gate `G-U2`: not passed. Blocked on `G-U1`.

### U3 — Part 3: Media player

| Group | Status |
|---|---|
| U3.1 Audit and reproduction (U3.1.1–U3.1.2) | Not started |
| U3.2 Tracks and subtitles (U3.2.1–U3.2.5) | Not started |
| U3.3 Format support (U3.3.1–U3.3.2) | Not started |
| U3.4 Streaming performance and memory (U3.4.1–U3.4.6) | Not started |
| U3.5 Controls and session (U3.5.1–U3.5.8) | Not started |
| U3.6 Player tests and freeze (U3.6.1–U3.6.7) | Not started |

Gate `G-U3`: not passed. Blocked on `G-U2`.

### U4 — Deployment, cutover and release

| Group | Status |
|---|---|
| U4.1–U4.12 | Not started. Blocked on `G-U1`–`G-U3` (except U4.1, which can start with `U1`) |

### U5 — Test program

| ID | Status |
|---|---|
| U5.1 Harness (Playwright setup, no external network, Node pin, fake API, verify commands) | Done (PR #84 merged, `660d8e7`). Backend ruff and mypy and web lint still fail (K-8, K-18, K-19); see HANDOVER section 6 |
| U5.2 Legacy test triage | Not started |
| U5.3–U5.10 | Not started |

### U6 — Documentation and handover

| ID | Status |
|---|---|
| U6.1 Keep documents in sync | In progress (continuous); cross-reference check passed on `b7fb7e6` |
| U6.2 Handover package per freeze | Not started |
| U6.3 Final consistency review (grep gate) | Not started |

## 3. Decisions taken by the agent (autonomous, reversible)

| Date | Decision | Reason | Reversible by |
|---|---|---|---|
| 19-12-2026 | Documentation branch `v2-docs` created from `frontend-production` at `7529959` | Keeps production untouched; owner merges after review | Not merging |
| 19-12-2026 | Legacy root `PLAN.md`, `PROGRESS.md`, `HANDOFF.md` replaced by pointers to `docs/v2/` | Avoid two conflicting plans | Git history |
| 19-12-2026 | New documents placed in `docs/v2/`; `AGENT.md` at repository root | Clear separation; agents find the rules first | Move files |
| 19-12-2026 | Design background recommended as static image with CSS fallback (`O-2`) | Fidelity to owner reference; no animation | Owner decision |
| 19-12-2026 | All 16 owner decisions accepted at recommended options | Owner said: go as you recommend | Owner decision |
| 19-12-2026 | U1.1.2 account-lockout policy: no permanent lock on the family account; limits are per device (5/hour) and per IP (20/hour) sliding windows only | A permanent lock would let anyone lock the household out; the code is one-use and rate-limited already | Change `ratelimit.py` and the tests |
| 19-12-2026 | U1.1.3 refresh policy: option (b) of `O-4` with reuse-safe logout. Refresh tokens need an open row in the new `refresh_tokens` table; logout closes that device's rows; logout-all closes all; no rotation | Logout must end the refresh token; rotation with reuse detection stays for V2.1 | Change `auth.py`, `routers/auth.py` and the tests |
| 19-12-2026 | U1.1.2 client address: only loopback (Caddy) is a trusted proxy; `X-Real-IP` first, then the rightmost `X-Forwarded-For` | The leftmost `X-Forwarded-For` entry is client-supplied; private ranges are not proxies | Git history |
| 19-12-2026 | U1.1.6 request budget: `AUTH_REQUEST_TIMEOUT_SECONDS`, default 10, allowed 1–30 | Bounds every `/api/auth/*` request so a hung database or Telegram call cannot hold a connection; 503 uses the documented shape | Set the env var (config bounds only) |
| 19-12-2026 | U1.1.7 constant-time: no code change. The guest PIN already uses `hmac.compare_digest`. The family code is consumed by one atomic `DELETE ... WHERE code = ?`, so there is no Python comparison to make constant-time. | Changing it would not remove a timing channel; the database does the match | Revisit if codes are ever compared in Python |
| 19-12-2026 | U1.1.7 log hygiene: `aiosqlite` logger set to WARNING (`app/main.py`), next to pyrogram and `sqlalchemy.engine`. | The driver logged bound parameters (login codes) at DEBUG | Remove the line only with a replacement that keeps parameters out of logs |
| 19-12-2026 | U1.1.8 CORS and CSRF: `allow_credentials=True` left as is | No cookies are set and the web app sends no credentials, so there is nothing to protect today. Recorded in `HANDOVER.md` as a review; revisit before any cookie auth | Set `allow_credentials=False` in `app/main.py` |
| 19-12-2026 | U1.2.1 attempt feedback: no client-side attempt counter. The server does not report remaining attempts, and a client count could lock a user out with no way to recover. The keypad is locked only by the server's `retry_after_seconds`. | Acceptance: no client-only lock that can strand a user | Add a server field for remaining attempts first, then show it |
| 19-12-2026 | U1.2.1 cooldown is an absolute deadline (`web/src/components/login/cooldown.ts`, App state `loginCooldown`). A deep-link 429 stores the deadline and no message text; a remount after the deadline shows nothing. | Previously the seconds value and message were kept in App state and re-applied on every mount (a stale lock) | Revert the commit |
| 19-12-2026 | U1.2.1 family hint from the server: `login_code_ttl_minutes` in `/auth/bot/info` (`LOGIN_CODE_TTL_MINUTES`). If the value cannot be read, the hint says "Family codes expire soon." (K-20, closed). | The hard-coded "5 minutes" could drift from the server | Remove the field and restore the copy |
| 19-12-2026 | U1.2.2 login request limit: 12 s on the client (`LOGIN_REQUEST_TIMEOUT_MS`), was the 30 s default. | Above the server's 10 s budget, so a server answer wins when it can; short enough that a stalled sign-in does not look like a hang | Change the constant (test T-U1.2.2-03 uses the same value) |
| 19-12-2026 | U1.2.2 timeout is a failure kind of its own (`TIMEOUT`), with its own message. Offline stays `NETWORK`. | A slow server was reported as "Check your connection" | Revert the commit |
| 19-12-2026 | U1.2.2 deep link: offline, timeout and 5xx show the connection/unavailable message; only a rejection says "Code expired". The `?code=` is already removed from the URL, so after a connection failure the user types the code again from the bot. | A transient failure does not mean the code is spent | Keep the code in the URL until success (a privacy trade-off, see `PLAN.md` U1.2.6) |
| 19-12-2026 | U1.2.3 scope and result: the busy state on the sign-in screen (spinner, locked controls and keys, clean state after a failure) already behaved the same each time. Background token refresh is silent by design (no loader); verified by reading `refreshAccessToken` and App's auth listener. The new test holds the behaviour. | The acceptance text is met by the current code plus a guard test | Revisit if a loader is added to refresh |
| 19-12-2026 | Owner accepted the K-7 closure (U1.2.3) as recommended. | Owner decision | — |
| 19-12-2026 | K-7 closed as a test bug, earlier than the planned `U1.4.3`: the probe showed the loader closing about 2 s after sign-in. The fix keeps every check and states the removal directly. Owner should accept this closure. | The old assertion could not pass once the element was removed | Restore the old assertion only if the loader should stay in the DOM |
| 19-12-2026 | U1.2.4 copy scope: all sign-in text and aria labels from the login screen and App's sign-in transition and messages go into `loginText.ts` as `COPY`. Text is unchanged. Helpers used only inside `loginText.ts` (`humanizeRetry`) and the login request limit (`LOGIN_REQUEST_TIMEOUT_MS`) are no longer exported. Loader and toast copy outside sign-in ("Logging out...", "Opening Hearth") is not moved. | Acceptance: one source for all login copy; no unused exports | Move more copy later if needed |
| 19-12-2026 | U1.2.5 keypad arrow navigation is spatial: a 3-column grid. Left and Right stop at row edges; Up and Down move by row; Down from the bottom row reaches Sign in; Up from Sign in returns to key 0. Up on the top row still goes to the mode switch (design). Arrows on the mode switch are no longer redirected to key 1. | Acceptance: all keys reachable on a D-pad; the wrap made focus jump rows | Revert the commit |
| 19-12-2026 | U1.2.5 touch and keyboard already matched (pointer-down for touch; click with `detail === 0` for keyboard and remote). Touch and focus ring are guard tests only. | Evidence, not a change | — |
| 19-12-2026 | U1.2.6 deep link: the code is removed from the address bar before the request (`replaceState`), so back and forward never replay it. The page now sends no referrer (`<meta name="referrer" content="no-referrer">` in `index.html`), so a code in the URL cannot reach another host through a referer. The countdown pass-through was already done in U1.2.1. | The code is one-time; the page-load requests (fonts) are the only ones made while the code is in the URL | Remove the meta tag only if a feature needs a referer |
| 20-12-2026 | U1.3.4 background (DESIGN section 5, CSS fallback until the owner's images exist): the canvas scene (`loginScene.js`, `loginScene.d.ts`), its strip canvases, and the `wash` overlay are removed. The page background is the layered radial gradient from DESIGN section 3.2 (tokens in `tokens.css`, light only, as the scene was). The phone strips stay as empty `aria-hidden` spacers so the form keeps its position. Owner images (B5) are still needed for the U2.1.1 / U2.1.2 assets, which will replace this fallback. | Retired test E2.3.2 (canvas frame compare, the K-22 source) is replaced by U1.3.4-01 and -02 | Owner decides the dark login background when images exist |
| 20-12-2026 | U1.3.3 tokens: colour and shadow values for the sign-in screen moved from `login.css` to `web/src/styles/tokens.css` (DESIGN section 15). 22 theme-independent declarations that repeated `index.css` were removed (they inherit the same values). `login.css` keeps only login-specific values (`--space-2xl`, `--space-3xl`, `--dur-long` 420 ms). The login stays light in dark mode, as before, because the tokens are light-forced on `.hl-login`. | Computed values compared before and after: zero differences in light and dark | Duplicates between `index.css`, `home.css` and `tokens.css` remain for `U2.1.6` |
| 20-12-2026 | U1.3.2 fonts (O-13, self-hosted): Google Fonts links removed from `index.html`. Files are the fontsource variable `wght` files for all subsets (`web/public/fonts`, with OFL licence files), and `web/src/fonts.css` declares them under the app's family names. Only the subsets a page uses are downloaded. The `opsz` axis is not served (fontsource ships it as a separate file), so the display face may differ slightly at some sizes. | Owner accepted O-13 (self-hosted) | Re-check the display face visually on the owner's devices (K-24) |
| 20-12-2026 | K-23 decision: keep the 130 kB login target and the 3.0 s phone target; fix by splitting the login route out of the app bundle as new task U1.3.7. Changing the target was rejected because the miss comes from one shared bundle, not from the target being unreasonable. | Owner accepted this recommendation on 20-12-2026 | Revisit only if U1.3.7 cannot reach 130 kB |
| 20-12-2026 | U1.3.1 measurement method: Chrome, cold cache, median of 5, CDP throttling (Fast 4G laptop; Slow 4G phone with 4× CPU). Time to interactive proxied by keypad ready, since Lighthouse is not installed. Harness kept out of the repo. | Measure only; no product code changed | Re-run the same method after each U1.3 task |

## 4. Owner decisions

All 16 decisions (`O-1` to `O-16`) are accepted at the recommended option, dated 19-12-2026. The register is in `PLAN.md` section 4. Measurement-dependent decisions (`O-5`, `O-7`, `O-10`) are finalised in their tasks and recorded here.

## 5. Session log

| Date | Session | What happened | Next step |
|---|---|---|---|
| 20-12-2026 | U1.3.5 session bootstrap: no product change needed. The boot path already makes one `GET /auth/me` on a warm start, refreshes once on an expired token, and does not refresh on a timeout (10 s). Four tests (U1.3.5-01..04) lock this in. Measured warm start to library: about 900 ms with no delay and about 890 ms with 400 ms on `/auth/me`, because the 650 ms loader floor (W5.9) dominates. The floor is kept on purpose. | Owner can choose to lower the floor later (product call, not a bootstrap fix) | Found: the player makes its own `/auth/me` and fails open to admin (K-26) |
| 20-12-2026 | U1.3.6 decision: a remote Neon database makes each statement a network round trip, so statements are counted. Commits are kept at 2 on purpose: code consumption and the refresh session stay in their own transactions (U1.1.3). | Owner decision not needed | Revisit only if VPS measurements miss the target |
| 20-12-2026 | U1.3.7 login route split: the library (`FileBrowser`), player (`MediaPlayer`), context menu and delete dialog load with `React.lazy` after sign-in, inside one `Suspense` whose fallback is the existing loader. The sign-in entry script drops from 146 259 to 94 765 bytes gzip (zlib). The legacy bundles are unchanged (old browsers only). | Budget met (130 000 bytes). Phone keypad-ready 3 857 ms, target 3 000 ms: not met (K-23 open) | Owner decides the next step for the phone target |
| 20-12-2026 | U1.3.7 measured on the split build (U1.3.1 method, 5 runs): laptop FCP 496 ms, keypad ready 1 556 ms; phone FCP 1 500 ms, keypad ready 3 857 ms (was 5 124). Full E2E and Vitest on the branch are in the PR. | PR #106 | Owner decision on K-23 |
| 20-12-2026 | U1.3.6 login verification cost: family sign-in went from 5 statements to 3 steady state (2 commits kept). Two changes: the expired-refresh-session cleanup moved from each sign-in to the existing 5-minute purge (all accounts; still refused by `/auth/refresh`), and the membership check and user lookup are one join (same decisions). Guest sign-in was already 2 statements and is unchanged. In-process (SQLite, 200 sign-ins): p50 9.4 → 8.0 ms, p95 12.4 → 9.9 ms. Full backend pytest: 383 passed. | The owner measures the VPS p95 (target 800 ms) | Next task U1.3.7 |
| 20-12-2026 | K-26 found in U1.3.5: `MediaPlayer.tsx` `fetchRole()` makes a second `GET /auth/me` when a video opens, and on any failure it sets the role to `admin` (fail-open). `api.ts` documents fetchMe as fail-closed. The backend still enforces admin-only writes, so this is a UI-side risk, not a data exposure. | Not changed here (player is U3 scope) | Owner decides: fix in U3 or pull forward |
| 20-12-2026 | U1.3.4 background: canvas removed, gradient fallback, E2.3.2 retired. Full suite 214 passed, 17 skipped, 0 failed (exit 0). Vitest 169 passed; tsc clean; ESLint on login clean. Visual check by screenshot (laptop and phone) against the base. | PR #103 on `v2/u1-3-4-static-bg` (stacked base for U1.3.5) | Next task U1.3.5 |
| 20-12-2026 | U1.3.8 sign-in scene (owner decision `O-17`, option A, reduced): the static gradient stays; the ASCII field returns with only `#`, `%`, `@`, sparser and fainter than v1; the event-label rail returns (same copy). Both are blurred inside the header, hero, PIN card and footer, and cut out of them, so text and the card are never disturbed. The scene is a separate chunk loaded in an idle callback, so it does not delay the keypad. Centre loader: one 420 ms entrance rise of 4 px (transform only; the text is never faded, so the boot checks still see full opacity). Retired test T-U1.3.4-01 (its no-canvas rule is superseded); its CSS-animation check moved to T-U1.3.8-05. | Text and card layout checked pixel-identical to production on laptop, TV and phone (fixture `login-layout-baseline.json`); keypad ready laptop 1559 ms (production 1564), phone 3891 ms (production 3925); no long tasks at 4x CPU | Set the field alpha to 0 in `loginScene.ts`, or remove the scene's start call in `LoginScreen.tsx` |
| 21-12-2026 | Owner decisions after PR #107 merge (`e190287`): PR #107 merged; K-23 closed by decision O-18 (phone keypad-ready about 3.9 s accepted; 3.0 s target retired for login); the repository is `EaruvaTeja/TelePlay` (no rename; the git "moved" notice is a redirect message, and the origin URL is set to the canonical address). | Done | U1.4 started |
| 21-12-2026 | U1.4.1 backend contract and security tests: all 31 `T-U1.1.*` cases exist and pass (`backend/tests`, 383 passed). Two fixes found on the way, both in app or test code, bug B-30: the purge clock sentinel, and the test fixture that reset it to `0.0`. Backend lint (ruff) passes on the changed files. Test IDs map to test function names as `test_t_u1_1_2_04` and so on. | PR #108 | Owner to merge |
| 21-12-2026 | Owner review, third round (PR #109, `O-21`): desktop text cards (not the track) blurred by 2.5 % of the chip height (0.70 px laptop, 0.93 px TV). Login spec set rerun. Freeze of the login scene is recorded in the U1.4.6 row (PR #113), pending owner sign-off. | PR #109 (`feat/u1-4-2-frontend-unit-tests`) | Owner merges PR #109, then #110 to #113 in order |
| 21-12-2026 | Owner review, second round (PR #109). Desktop (`O-19`, revised): the red middle track removed; a track added above the headline on the owner's green line (tracks at 1280 x 800: 121, 225, 539, 643). Phone (`O-20`): the ASCII field no longer shows over the labels (solid paper backing on each strip), and the strip blur reduced by 1 % (1.4 to 1.386 px). Login spec set rerun after the change. | PR #109 (`feat/u1-4-2-frontend-unit-tests`) | Owner previews and checks |
| 21-12-2026 | Owner review of the login rail (PR #109, owner decision `O-19`): desktop rail goes from two tracks to four. Two new tracks below the lowest reference lane; at wide screens (where the panel leaves no room below) one or two go between the top lane and the headline, above it. Chips in one track never overlap on screen (sampled at 1024, 1280, 1440 and 1920 wide: 0 overlaps, 0 headline hits). Overlap at the start and the end, off screen, is allowed. Nothing is drawn behind the headline card. Phone unchanged. `loginScene.ts`, `login.scene.spec.ts` (U1.3.8-02 now 4; new U1.3.8-08). | PR #109 (`feat/u1-4-2-frontend-unit-tests`) | Owner previews and checks; then PRs #110 to #113 are updated |
| 21-12-2026 | U1.4.4 network fault matrix: new `e2e/visual/login.faults.spec.ts` (6 cases x 3 viewports = 18 runs): offline, slow (4 s delay), connection dropped mid-request, 503, no answer within the 12 s client limit, and a 200 with a body that is not JSON. Each gives one alert with the design copy and a working recovery (typing the code again). No product code changed. Passed in all viewports. Slow 3G is a delay, not a throttled link. | PR #111 on `feat/u1-4-4-login-fault-matrix` (stacked on `feat/u1-4-3-login-e2e-flows`, PR #110) | Owner to merge after #110. Next task U1.4.5 |
| 21-12-2026 | U1.4.5 accessibility: new `e2e/visual/login.a11y.spec.ts` with axe (`@axe-core/playwright` 4.14.1, devDependency) on the sign-in screen, WCAG 2.0/2.1 A and AA, in dark and light themes at each viewport: zero serious or critical violations (8 passed). Keyboard check: Tab alone reaches every sign-in control (laptop, TV). No product code changed. Axe's one incomplete result is not a violation and is recorded for the owner's manual check. | PR #112 on `feat/u1-4-5-login-accessibility` (stacked on `feat/u1-4-4-login-fault-matrix`, PR #111) | Owner to merge after #111. Next task U1.4.6 (freeze) |
| 21-12-2026 | U1.4.3 end-to-end login flows: new `e2e/visual/login.flows.spec.ts` (12 runs = 4 tests x 3 viewports): family code sign-in in dark and light themes, guest PIN sign-in with no manage entries, five wrong PINs then the server's lockout with a countdown that ends. Sign-in goes to the fake backend through `route.fetch`; the library comes from the shared home fixtures; no external host. Passed in all three viewports. The existing `login.behaviour.spec.ts` was re-run alongside it. No product code changed. | PR #110 on `feat/u1-4-3-login-e2e-flows` (stacked on `feat/u1-4-2-frontend-unit-tests`, PR #109) | Owner to merge after #109. Next task U1.4.4 |
| 21-12-2026 | U1.4.2 frontend unit and component tests for the U1.2 items: new `LoginScreen.test.tsx` (23 tests, real React rendering in jsdom, API and background scene mocked). Covers the keypad (digits, Backspace, back and clear keys, auto-submit once at full length, guest PIN length), the busy state, the keypad grid edges and Sign in routes (T-U1.2.5-02, -03), the rate-limit countdown, its locking, and the expired deadline on a later mount (T-U1.2.1-01, -03), the failure copy for rejected code, network, 500, timeout, no session and the deep-link message (T-U1.2.2-01, -02, -05 and the copy check), and the guest wording. Not covered here, stays in e2e: the deep link itself and its URL clean-up (T-U1.2.6-01..03), the 12 s request timeout in `api.ts` (T-U1.2.2-03), the focus ring and touch taps (T-U1.2.5-04, -05). No product code changed. Vitest 192 passed (16 files); tsc clean; ESLint on the login folder clean. Three existing ESLint warnings in `MediaPlayer.tsx` (K-8) are unchanged. | PR #109 on `feat/u1-4-2-frontend-unit-tests` | Owner to merge. Next task U1.4.3 (Playwright login suite) |
| 20-12-2026 | U1.3.8 revision 4 (owner, with the reference `hearth-login-v2.html`, not committed): the rail is ported from the reference: desktop chips with the trailing accent line, cut corners and clip 10 px around the header, headline, PIN card and footer (sharp, no blur, as the reference); phone strips (blur 1.4 px, opacity 0.38, paper ground, no centre line) and faint ticker rows (blur 1.6 px, opacity 0.12); frame caps 40 ms desktop and 100 ms phone, as the reference. Hero: `.instructions` is a plain block and the lead carries the gap, as the reference, so the TV hint wraps at the headline width. Hero text rectangles equal the reference at 1280, 1920 and 390 px wide (h1, lead and TV hint). Field, blue background, header and footer unchanged. Not ported: the reference's paper wash on the left and its pulse ring (the owner asked to keep the current background). Scene main thread (headless, 4 s): TV 1.4 %, laptop 2.0 %, phone at 4x CPU 6.4 %. Keypad ready, median of 5: laptop 1573 ms (production 1564), phone at 4x CPU 3861 ms (production 3925). Fixture updated for `.instructions` and `.tv-hint` only. Full suite 259 passed, 17 skipped, 0 failed; Vitest 169 passed; tsc clean; ESLint 0 errors, 3 known K-8 warnings. | PR #107 updated; owner to check and merge | Next task U1.4.1 in the next chat |
| 20-12-2026 | U1.3.8 revision 3 (owner review of PR #107, round 2): rail blur reduced to a recommended 5 % at rest; near a block 30 % (was 70 %: at 70 % the labels smeared into a grey shadow on the PIN card); phone strips 20 % (owner range 10-30 %; was 75 %). Header and footer cards widened: extended 28 px beyond the content column on desktop and 12 px on phone, with the same inner padding, so the brand, the footer text and the headline keep their column line. Text and PIN card positions unchanged on laptop, TV and phone; header and footer rectangles changed on purpose and their fixture entries updated. Full suite 258 passed, 17 skipped, 1 flaky on one run (E3.5.1 TV, home, which passed 3 of 3 when rerun alone), 0 failed after rerun. Vitest 169 passed; tsc clean; ESLint 0 errors, 3 known K-8 warnings. Scene main thread (headless, 4 s): TV 2.6 %, laptop 3.1 %, phone at 4x CPU 8.7 %. Keypad ready, median of 5: laptop 1566 ms (production 1564), phone at 4x CPU 3885 ms (production 3925). | PR #107 updated; owner to merge | Next task U1.4.1 in the next chat |
| 20-12-2026 | U1.3.8 revision 2 (owner review of PR #107): header and footer redrawn as finished rounded cards with an inset ring, sizes unchanged; desktop rail blur 10 % at rest and 70 % touching a block (eases over 56 px, back when it leaves; never cut at an edge); phone strips 75 %; the centre line on the phone strips removed. Scene rebuilt so that every moving piece is one element with a baked background image (moving canvases measured as the main cost on phone). Main-thread share in headless Chrome over 4 s: TV 3.2 % (was about 20 %), laptop 3.3 % (was about 20 %), phone at 4x CPU 10.4 % (was about 95 %). Keypad ready, median of 5: laptop 1564 ms (production 1564), phone at 4x CPU 3876 ms (production 3925). Layout fixture unchanged on all three sizes. Full suite 259 passed, 17 skipped, 0 failed; Vitest 169 passed; tsc clean; ESLint 0 errors, 3 known K-8 warnings. Speed was measured in headless Chrome only; a real phone check is the owner's (K-29). | PR #107 updated on `v2/u1-3-8-login-scene`; owner to merge | Next task U1.4.1 in the next chat, on the owner's go |
| 20-12-2026 | U1.3.3 tokens: 226 computed custom properties compared on `:root` and `.hl-login` in light and dark: zero differences. Full suite 206 passed, 1 failed (E2.3.2 TV, the known K-22 flake), 21 skipped; repeats on the base (2 of 15 failed) and the change (0 of 15 failed) show the flake predates this task. | PR open on `v2/u1-3-3-tokens` | Next task U1.3.4 |
| 20-12-2026 | U1.3.2 fonts: 0 third-party requests on `/login` (was 1 stylesheet plus 2 font requests). Two new E2E tests U1.3.2-01 and -02 (01 failed before the change). Full suite 205 passed, 17 skipped, 0 failed. Vitest 169 passed. | PR open on `v2/u1-3-2-fonts` | Next task U1.3.3 |
| 20-12-2026 | U1.3.1 login measurement | Measured login on the `47b9894` build. FCP met on both profiles. Phone keypad-ready 5.1 s (target 3.0 s) and login JS 150.7 kB gzip (target 130 kB) not met. Fonts not measurable here. Baseline in `TEST_PLAN.md` section 7. PR open on `v2/u1-3-1-performance`. | Owner decision on login JS budget (K-23) |
| 19-12-2026 | Owner accepted all decisions; target site confirmed as `hearth.pages.dev`; docs updated for the decisions and for the open doubts (HANDOVER section 13) | Owner merges PR #83; first task starts in the next chat |
| 19-12-2026 | Second review (full read of every document) | Found and fixed: wrong PR #83 base in owner step B3; backup schedule claimed but not installed by the runbook (O-16, C7); no legacy redirect plan (O-15, U4.12, F5.2a); 39 sub-tasks without test cases (TEST_PLAN section 11); unlabelled proposed values in DESIGN; ambiguous uptime-check wording; stale counts | Owner review of PR #83 |
| 19-12-2026 | Re-verification pass on `v2-docs` | Checked files, PR states and layout against the repository; corrected PR #79 status in `HANDOVER.md`; added U1.1.8, U1.3.6, U3.4.5, U3.4.6, U4.5 detail, U5.10, R-12, PLAN section 10 (free-tier rules), owner checks C6, F3.6, I5, and proposed-value labels in `DESIGN.md` | Owner review of PR #83 |
| 19-12-2026 | U1.2.6: deep link `?code=` review. Tests `login.behaviour.spec.ts` U1.2.6-01..03 (02 fails before the change; 01 and 03 are guards). Branch `v2/u1-2-6-deep-link` from `3288af7`. Full suite: 199 passed, 17 skipped, 0 failed. One flake seen once (E2.3.2, see K-22). | Task U1.2.6 | Revert the commit |
| 19-12-2026 | U1.2.5: keypad keyboard, D-pad and touch parity. Spatial arrow grid (`LoginScreen.tsx`, `submitButtonRef`). Tests `login.behaviour.spec.ts` U1.2.5-01..05 (02 and 03 fail before the change; 01, 04, 05 are guards). Branch `v2/u1-2-5-keypad-parity` from `a507f1c`. Full suite: 190 passed, 17 skipped, 0 failed. Unit: 169 passed. | Task U1.2.5 | Revert the commit |
| 19-12-2026 | U1.2.4: copy consistency. Static guard `copy.test.ts` (T-U1.2.4-01): no sign-in literals in the screen or App, no unused `COPY` string, no stray exports. Branch `v2/u1-2-4-copy` from `4a81cff`. Full suite: 177 passed, 15 skipped, 0 failed. Unit tests: 169 passed. | Task U1.2.4 | Revert the commit |
| 19-12-2026 | U1.2.3: deterministic loader on submit and retry (guard test `login.behaviour.spec.ts`, U1.2.3-01). K-7 closed (W6.2.1 test fixed; 18 repeat runs passed, no flakiness). Full suite: 177 passed, 15 skipped, 0 failed. Branch `v2/u1-2-3-loader` from `e7ec452`. | Task U1.2.3 | Revert the commit |
| 19-12-2026 | U1.2.2: failure paths on the sign-in screen. Timeout is its own failure with its own message; deep-link failures use the same rule as the screen; a throw after sign-in says the session could not start, not that the connection failed. Tests `login.behaviour.spec.ts` (U1.2.2-01..04; 03 and 04 fail before), `loginText.test.ts` (-05). Branch `v2/u1-2-2-failure-paths` from `bd23caa`. | Task U1.2.2 | Revert the commit |
| 19-12-2026 | U1.2.1: login attempt feedback and cooldown (B-9), and the family hint from the server (K-20). Backend `login_code_ttl_minutes` in `/auth/bot/info` (test `test_bot_info_ttl.py`, failed before the change). Web: deadline-based cooldown (`cooldown.ts` and its unit test), deep-link 429 no longer stores a stale message, hint from the server with a fallback. E2E: 3 new tests in `login.behaviour.spec.ts`; request-recording tests now count only POSTs. Branch `v2/u1-2-1-attempt-feedback` from `ca13dd6`. K-7 unchanged (3 failures, same as before). | Task U1.2.1 | Revert the commits |
| 19-12-2026 | U1.1.8: stream-token scope and expiry tests (`tests/test_stream_token_scope.py`, T-U1.1.8-01..02). Guard tests: the code already enforces both, and mutation checks confirmed each test fails when its check is removed. Review written in `HANDOVER.md`. Branch `v2/u1-1-8-stream-token` from `5adeb49`; commit `0faae80`. | Task U1.1.8 | Revert the commit |
| 19-12-2026 | U1.1.7: log-scan test over a full login run (`tests/test_log_hygiene.py`, T-U1.1.7-01..02). Test 01 failed before the fix (aiosqlite DEBUG logged login codes); fixed in `0f99eb2`, test in `815d113`. Branch `v2/u1-1-7-log-hygiene` from `8ef1ad6`. | Task U1.1.7 | Revert the commits |
| 19-12-2026 | U1.1.6: per-request budget on `/api/auth/*` (`app/request_budget.py`). On expiry, 503 `SERVICE_UNAVAILABLE` if no response has started; CORS stays outermost. Tests `test_auth_timeouts.py` (T-U1.1.6-01..05; 02, 03 and the default check failed before the fix). Branch `v2/u1-1-6-timeouts` from `7bb28f3`; commits `fff90e4` (tests) and `68f8e72` (feature). | Task U1.1.6 | Revert the commit |
| 19-12-2026 | U1.1.5: one error shape and stable codes for the auth surface (`docs/v2/ERROR_CODES.md`). `app/errors.py`; 503 and 422 use the same shape; contract fixture renamed `error-invalid-code`; frontend contract test maps every documented code. Decision: expired and unknown family codes share `INVALID_CODE` (no enumeration hint). Tests `T-U1.1.5-01` (12 cases) failed before the change. Backend pytest 366 pass; Vitest 155 pass | Owner merges the U1.1.5 PR; then `U1.1.6` |
| 19-12-2026 | U1.1.4: login-code TTLs and sync batch size read from config (B-12). Family `/login` code, web-link code, `/help` text and sync batches now use `LOGIN_CODE_TTL_MINUTES`, `WEB_LINK_CODE_TTL_MINUTES` and `SYNC_BATCH_SIZE`. Found while auditing: `SYNC_BATCH_SIZE` was also unused. Tests `T-U1.1.4-01..05` failed before the fix. Defaults unchanged, so no production value moves. Login screen text still says 5 minutes (K-20, U1.2) | Owner merges the U1.1.4 PR; then `U1.1.5` |
| 19-12-2026 | U1.1.3: refresh-token policy (`T-U1.1.3-01..06`). Failing first: refresh tokens survived their device's logout, and a signed token without a session was accepted (02, 04, 05 failed before the fix). New `refresh_tokens` table; `/auth/refresh` requires an open session; logout and logout-all revoke rows (in one transaction for logout-all). Backend pytest 347 pass. Deploy note: each family device signs in once after upgrade | Owner merges the U1.1.3 PR; then `U1.1.4` |
| 19-12-2026 | U1.1.2: login rate limits audited and tested (T-U1.1.2-01..08). Documented limits held (01–04, 07 passed before the fix). Spoofed `X-Forwarded-For` could rotate the IP bucket at app level (05, 06, 08 failed before); fixed in `client_ip()`. Production was protected by uvicorn `--proxy-headers` (07). Fake API wrong-family-code status corrected to 400 (U5.1 fix). Backend pytest 341 pass; ruff clean on changed files | Owner merges the U1.1.2 PR; then `U1.1.3` |
| 19-12-2026 | U1.1.1: guest `logout-all` fixed (B-1). Failing test first (`T-U1.1.1-01`, `4859806`), then `require_admin` on `/auth/logout-all` (guests get 403). `T-U1.1.1-02` (admin logout-all leaves guests) added as a guard. Backend pytest 331 pass; the new file passes; ruff clean on changed files | Owner merges the U1.1.1 PR; then `U1.1.2` |
| 19-12-2026 | U5.1 harness on `v2/u5-1-test-harness` from `frontend-production` `0126254`: `.nvmrc` (20); `npm run e2e` (renamed from `e2e:visual`); `npm run verify`; `backend/scripts/verify.sh`; shared fixture `e2e/fixtures/network.ts` blocks every non-local request; fake API `web/e2e/fake-api/` serving contract fixtures; `diffRatio` removed (unused); `DESIGN_LIBRARY` renamed `SAMPLE_LIBRARY`. Results: vitest 154 pass; Playwright 150 pass, 3 fail (K-7, unchanged), 15 skipped; pytest 329 pass; ruff 19 errors; mypy 89 errors; web lint 3 warnings (K-8) | Owner merges the U5.1 PR; then `U1.1.1` |
| 19-12-2026 | Owner's merge of PR #82; documentation rebuild | Audit by three read-only passes; full document set written and committed on `v2-docs`; cross-references checked (143 task IDs, decisions O-1..O-14, bugs B-1..B-29) | Owner reviews `v2-docs` and answers section A of `OWNER_ACTIONS.md`; then `U5.1` and `U1.1.1` |

## 6. Freezes

| Part | Frozen on | Commit | Owner sign-off |
|---|---|---|---|
| Login (`U1`) | Not frozen | — | — |
| Home (`U2`) | Not frozen | — | — |
| Player (`U3`) | Not frozen | — | — |

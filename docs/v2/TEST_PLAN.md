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

Status: implemented on `v2/u5-1-test-harness`. Commands: `npm run e2e` (Playwright, config reads `PLAYWRIGHT_CHROMIUM_EXECUTABLE`), `npm run verify` (typecheck, lint, unit, E2E), `backend/scripts/verify.sh` (pytest, ruff, mypy). Known failures at this point: web lint (K-8), backend ruff (K-18), mypy (K-19), and the K-7 login loader test. The UI specs still mock the API per test with `page.route`; moving them to the fake API is later work in `U1` and `U2`.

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

Format: ID — case — layer — expected result. Sections 5.1–5.3 list the key cases. Section 11 gives at least one case for every sub-task that the key lists do not cover, so every sub-task has a traced case. Each sub-task may add more cases in its own commit, and the count is recorded in `PROGRESS.md`.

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
| T-U1.1.3-02 | Refresh token reuse after logout | L3 | 401. Fails before the U1.1.3 fix. (`O-4` is option b: no rotation, so no family revocation.) |
| T-U1.1.3-03 | Logout of one device leaves other devices signed in | L3 | The other device's refresh still works (200). Guard. |
| T-U1.1.3-04 | A refreshed token stays bound to its device | L3 | After logout of that device, the refreshed token returns 401. Fails before the fix. |
| T-U1.1.3-05 | Signed refresh token with no stored session | L3 | 401 (fail closed). Fails before the fix. |
| T-U1.1.3-06 | `logout-all` revokes every refresh token of the account | L3 | Both devices' refresh tokens return 401. Guard. |
| T-U1.1.4-01 | Login code TTL from config | L3 | Code expires at the configured minutes (not 5 hard-coded); reply and `/help` state it. Fails before the fix. |
| T-U1.1.4-02 | Web-link code TTL from config | L3 | Code expires at `WEB_LINK_CODE_TTL_MINUTES`. Fails before the fix. |
| T-U1.1.4-03 | `/help` states the configured family-code lifetime | L3 | Text contains the configured minutes. Fails before the fix. |
| T-U1.1.4-04 | Sync lookup batches use `SYNC_BATCH_SIZE` | L3 | 25 files with size 10 make calls of 10, 10, 5. Fails before the fix. |
| T-U1.1.4-05 | Every validated setting is read by app code | L2 (static) | Guard for the three settings. Fails before the fix. |
| T-U1.1.5-01 | Every error code in the contract table (`docs/v2/ERROR_CODES.md`) | L2 | Status, `code` and `message` match the table; validation (422) and 503 use the same shape; frontend mapping test (`contract.test.ts`) passes. Fails before the U1.1.5 change (9 of 11 cases). |
| T-U1.1.6-01 | Database down during `/auth/verify-code` | L3 | 503 with `SERVICE_UNAVAILABLE` within 10 s; no stack trace in body. |
| T-U1.1.6-02 | Database hangs on an `/auth/*` request | L3 | Cut off at the budget (`AUTH_REQUEST_TIMEOUT_SECONDS`, default 10 s) with 503 `SERVICE_UNAVAILABLE`. Fails before the U1.1.6 change. |
| T-U1.1.6-03 | Telegram call hangs inside `/auth/*` (bot info) | L3 | Cut off at the budget with 503 `SERVICE_UNAVAILABLE`. Fails before the U1.1.6 change. |
| T-U1.1.6-04 | Unexpected exception inside `/auth/*` | L3 | 500 or 503 with the documented shape; no traceback or internal text in the body. Guard test (passes before and after). |
| T-U1.1.6-05 | Budget 503 on a cross-origin request | L3 | Response carries the CORS header so the web client can show the message. Also checks the default budget is 10 s. |
| T-U1.1.7-01 | Log scan during a full login run | L3 | No code, PIN or token in any log record, exception text, stdout or stderr. Wrong and right codes and PINs, refresh and logout-all included. Fails before the U1.1.7 fix (aiosqlite logged SQL parameters at DEBUG). |
| T-U1.1.7-02 | Scanner sanity check | L3 | A deliberately logged code is detected, so 01 cannot pass by checking nothing. |
| T-U1.1.8-01 | Stream token issued for file A used on file B | L3 | Rejected with 401 `STREAM_TOKEN_INVALID`, GET and HEAD; the token is valid on file A. Guard test (passes before the change; a mutation that removes the check fails it). |
| T-U1.1.8-02 | Stream token used after its expiry | L3 | Rejected (401), GET and HEAD. Control: the same claims with a future `exp` are accepted. Guard test. |
| T-U1.1.2-04 | Window expiry: after the window passes, attempts count again | L3 | Attempt allowed (not 429). No permanent lock on the family account. |
| T-U1.1.2-05 | Spoofed `X-Forwarded-For` with rotated device ids, behind Caddy headers | L3 | IP bucket still applies to the real address; 429 at the IP limit. Fails before the U1.1.2 fix. |
| T-U1.1.2-06 | `client_ip()` precedence: `X-Real-IP`, then rightmost `X-Forwarded-For`; untrusted peer ignores both | L3 (unit) | Real address returned in each case. Fails before the U1.1.2 fix (two cases). |
| T-U1.1.2-07 | Production chain: uvicorn `ProxyHeadersMiddleware` in front of the app, spoofed `X-Forwarded-For` | L3 | IP bucket applies; 429 at the IP limit. Passes before and after (guard). |
| T-U1.1.2-08 | Private-range (non-loopback) peer with forwarded headers | L3 (unit) | Peer address used; headers ignored. Fails before the U1.1.2 fix. |

**U1.2 Frontend login states**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.2.1-01 | 429 response shows countdown from `retry_after_seconds` | L4 | Countdown visible; keypad disabled until zero; then enabled. Also: a deep-link 429 counts down and leaves no message behind (`login.behaviour.spec.ts`). |
| T-U1.2.1-02 | `/auth/bot/info` states the configured code lifetime | L3 | `login_code_ttl_minutes` equals `LOGIN_CODE_TTL_MINUTES` (test: 9). Fails before the change (field missing). |
| T-U1.2.1-03 | A rate-limit deadline that has passed shows no countdown on a later mount | L1 | `activeLoginCooldown` keeps a future deadline and drops a past one (`cooldown.test.ts`). |
| T-U1.2.1-04 | The family hint shows the server's lifetime, or "expire soon" when unknown | L4 | 10 minutes from the mock; 503 gives "Family codes expire soon." (`login.behaviour.spec.ts`). |
| T-U1.2.2-01 | Offline during submit | L5 | One connection message (one `role=alert`), retry sends a second request and shows its own answer; no toast. Passes before the change (guard). |
| T-U1.2.2-02 | Server 500 during submit | L5 | Unavailable message once; no toast. Passes before the change (guard). |
| T-U1.2.2-03 | Request with no answer | L5 | Own timeout message (not the connection one) after the 12 s client limit (`LOGIN_REQUEST_TIMEOUT_MS`, above the server's 10 s budget); retry works. Fails before the change. |
| T-U1.2.2-04 | Deep link (`?code=`) offline | L5 | Connection message, not "Code expired". Fails before the change. |
| T-U1.2.2-05 | Failure copy rules | L1 | `failureCopy` and `isTransientFailure` give the right message per failure kind (`loginText.test.ts`). |
| T-U1.2.3-01 | Retry after failure | L4 | Spinner appears once, controls disabled while busy, state clean after success. Guard test: the behaviour already matched; the test holds it. |
| T-U1.2.3-02 | Centre loader after sign-in (W6.2.1, K-7) | L4 | Loader shows "Signing you in", then is removed when home is ready. Fixed in U1.2.3: the old check was a negated class check on a removed element. |
| T-U1.2.5-01 | Keyboard and D-pad only sign-in | L4 | Complete sign-in using arrow keys and Enter. |
| T-U1.2.5-02 | Arrow keys stop at the edge of the keypad grid | L4 | No wrap from 3 to 4 or 4 to 3. Fails before the change (the old grid wrapped rows). |
| T-U1.2.5-03 | Arrow down from the bottom row reaches Sign in; up returns to key 0 | L4 | Fails before the change (no route to Sign in on a D-pad). |
| T-U1.2.5-04 | Focused key shows a visible focus ring | L4 | `:focus-visible` matches and the outline is solid. Guard test. |
| T-U1.2.5-05 | Touch taps enter one digit per tap (phone viewport, `hasTouch`) | L4 | Eight taps send one request with the code. Guard test. |
| T-U1.2.6-01 | Deep link `?code=` | L4 | Code used once; address bar cleaned; back button does not replay the code. |
| T-U1.2.6-02 | No referrer from the sign-in page | L4 | `<meta name="referrer" content="no-referrer">` present; no request carries a referer with `code=`. Fails before the change (no policy set). |
| T-U1.2.6-03 | Deep-link rate limit passes its countdown through and cleans the URL | L4 | Countdown message, keypad locked then unlocked, `code` gone from the URL. Guard test (passes before). |

**U1.3 Login performance**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.3.2-01 | No third-party request before first render | L4 | Zero requests to non-`localhost` hosts (`login.behaviour.spec.ts`; failed before the change, passes after). |
| T-U1.3.2-02 | Display and body fonts load from the app origin | L4 | Bricolage Grotesque and IBM Plex Sans report `loaded`; every font request is same-origin (`login.behaviour.spec.ts`). |
| T-U1.3.5-01 | Warm start with token | L4 | One `/auth/me` call on the critical path. |
| T-U1.3.5-02 | Expired access token: one refresh, one retry of `/auth/me`, then the library | L4 | Exactly 2 `/auth/me` calls and 1 `/auth/refresh`; refresh before the retry (`session.bootstrap.spec.ts`). |
| T-U1.3.5-03 | Refresh fails: one attempt, then sign-in, no loop | L4 | 1 `/auth/me`, 1 refresh, sign-in screen shown. |
| T-U1.3.5-04 | `/auth/me` never answers: retry panel, no refresh | L4 | Retry button within 25 s; 0 refresh calls. |
| T-U1.3.3-01 | No colour literals in `login.css` (`e2e/visual/login.tokens.spec.ts`) | L3 | Zero colour literals outside comments. Fails before the change (28 found). |
| T-U1.3.3-02 | Each sign-in colour and shadow token is defined once, in `web/src/styles/tokens.css` | L3 | Exactly one definition per token. |
| T-U1.3.3-03 | Sign-in computed tokens unchanged in light and dark | L4 | One-off probe (not in the repo): 226 computed custom properties on `:root` and `.hl-login` compared before and after, light and dark: zero differences. |
| T-U1.3.4-01 | RETIRED in `U1.3.8` (owner decision `O-17`): the "no canvas" rule no longer applies. Its CSS-animation check moved to T-U1.3.8-05. | — | — |
| T-U1.3.8-01 | The sign-in scene draws the ASCII field behind the page as a background image and ignores pointer input (`login.scene.spec.ts`) | L4 | The tile image has ink; `aria-hidden`; `pointer-events: none`. |
| T-U1.3.8-02 | The rail of event labels is present: desktop lanes (exactly 4 on desktop, `O-19`; phone strips have a solid paper backing, `O-20`); phone has two strips and background rows | L4 | `data-scene-rails` set; two strips, each a track of baked tiles at opacity 0.38; at least 3 tracks on phone. |
| T-U1.3.8-03 | The ASCII field moves while the scene runs | L4 | Field track transform changes over 700 ms. |
| T-U1.3.8-04 | Reduced motion draws one still frame and does not animate | L4 | State `still`; field transform unchanged over 700 ms. |
| T-U1.3.8-05 | No CSS animation or background transition at rest on the sign-in screen (the CSS part of T-U1.3.4-01) | L4 | Zero animated or transitioning elements. |
| T-U1.3.8-06 | The centre loader has a minor entrance and a reduced-motion switch-off | L1 (static) | `loaders.css` has the `cl-rise` entrance and the reduced-motion rule. |
| T-U1.3.8-07 | The field uses only `#`, `%`, `@`; the protected blocks are read from the layout | L4 | `data-scene-glyphs` is `#%@`; at least two protected boxes. |
| T-U1.3.8-08 | Headline, instruction, TV hint and PIN card sit at the production positions (fixture `web/e2e/fixtures/login-layout-baseline.json`, recorded from `frontend-production` at `60f30f1`) | L4 | Every listed box equal to the baseline on laptop, TV and phone. |
| T-U1.3.8-09 | Rail blur (`O-21`, `O-20`): desktop text cards blurred by 2.5 % of the chip height (`data-scene-blur` 0.70 laptop, 0.93 TV; the computed filter is a blur); phone strips 1.386 px (`data-scene-blur` 1.386) | L4 | Values as stated on each project. |
| T-U1.3.8-08 | Desktop rail (`O-19`): on screen, chips in one track never overlap, and no chip covers the headline card (sampled for 8 s) | L4 | 0 overlaps and 0 headline hits on laptop and TV. Overlap at the start and the end (off screen) is allowed. |
| T-U1.3.8-10 | Header and footer are finished cards: 14 px radius, full inset ring, no open border, extended 28 px (desktop) or 12 px (phone) past the column, inner padding equal to the extension | L4 | Computed radius 14 px, inset `box-shadow`, border widths 0; padding equals the extension. |
| T-U1.3.4-02 | The sign-in background is the CSS gradient fallback (DESIGN section 3.2), not an image or a script scene | L4 | Computed `background-image` contains `radial-gradient` and no `url(`. |
| T-U1.3.6-02 | Guest sign-in, steady state: at most 2 statements, no commit | L3 | Same file; guard (passes before). |
| T-U1.3.6-03 | Expired refresh sessions purged on the periodic cadence for all accounts; still refused by `/auth/refresh` | L3 | Same file; fails before (per-sign-in cleanup only). |
| T-U1.3.6-05 | Login server time p95 (target section 7, from the VPS) | owner (L8) | In-process baseline: p95 12.4 ms, after: 9.9 ms (SQLite, 200 sign-ins). The VPS number is the owner's. |
| T-U1.3.7-01 | Sign-in entry script after the route split: at most 130 000 bytes gzip (zlib) | L3 (build) | `e2e/visual/login.bundle.spec.ts`; fails before (146 259 bytes), passes after (94 765 bytes). |
| T-U1.3.7-02 | Sign-in entry script holds no library or player code (`Sort order`, `Brightness controls` absent) | L3 (build) | Same file; fails before. |
| T-U1.3.7-03 | Phone login keypad ready, Slow 4G with 4× CPU | L7 (manual) | Median of 5 cold loads ≤ 3.0 s, same method as the U1.3.1 baseline. **Not met after U1.3.7: 3 857 ms.** Owner decision O-18 (21-12-2026): accepted at about 3.9 s; the 3.0 s target is retired for login. |

**Family membership authorization checks**

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1e271cc5497210daa34561fbcfaecdbd6bd9f92a03c1e7cfa1925676ebec40f6 -->

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.3.6-01 | Family sign-in, steady state: at most 4 statements and 2 commits | L3 | `tests/test_login_query_budget.py`; the membership lock and user lookup use separate statements so the user lookup sees the latest committed state. |

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b83f50512b2184b463489d96c0a94acee9db4d7e466e7e97422bc301333a4059 -->

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.3.6-04 | Missing or inactive family membership is refused (`INVALID_CODE`) | L3 | Same file. |
| T-U1.3.6-06 | Existing family access and refresh credentials fail when membership is missing or inactive | L3 | Same file; the admin role, token version and refresh session are left intact to verify that membership alone is sufficient to deny access. |

<!-- /coderabbit-ai-generated:v1 -->

**U1.4 Login end-to-end matrix**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U1.4.3-01 | Family code sign-in, each viewport, each theme | L4 | Reaches home; no console errors. **Result 21-12-2026:** `e2e/visual/login.flows.spec.ts`, 2 themes x 3 viewports, passed. Sign-in goes to the fake backend (`route.fetch`), so the accepted code and the success shape are the contract's. Header badge reads Family; theme attribute as set. |
| T-U1.4.3-02 | Guest PIN sign-in, each viewport | L4 | Reaches home as guest; manage controls absent. **Result 21-12-2026:** passed in 3 viewports. Header badge reads Guest; no Manage videos or Library management entries; no delete controls. |
| T-U1.4.3-03 | Wrong PIN ×5 then lockout message | L4 | Message matches server; countdown works. **Result 21-12-2026:** passed in 3 viewports. Five wrong PINs get the design message each time; the sixth gets the server's 429 (`RATE_LIMITED`, `retry_after_seconds`, mocked in the test to 3 s, since the fake backend has no lockout). The screen shows the design wording in seconds; the keypad reopens at zero. |
| T-U1.4.4-01 | Fault matrix: offline, slow 3G, drop mid-request, 5xx, timeout, malformed JSON | L5 | Each case has one message and one recovery action. **Result 21-12-2026:** `e2e/visual/login.faults.spec.ts`, 6 cases x 3 viewports = 18 passed. Each case: one `role=alert` with the design copy, keypad usable, digits cleared; the recovery (typing the code again) signs in to home through the fake backend. Slow 3G is a 4 s response delay, not a throttled connection (Playwright's CDP throttle is not used). The timeout case waits the real 12 s client limit. Offline, drop and malformed reuse the copy in `loginText.ts`. |
| T-U1.4.5-01 | Axe scan on login at each viewport | L6 | Zero serious or critical violations. **Result 21-12-2026:** `e2e/visual/login.a11y.spec.ts`: axe (WCAG 2.0/2.1 A and AA, `@axe-core/playwright` 4.14.1) in dark and light themes at each viewport, 0 serious or critical violations; a probe run showed axe is active (22 passes, 0 violations, 1 result it marks incomplete, not a violation). Keyboard: Tab alone reaches Family code, Guest PIN, keys 1, 5, 9, 0, Clear, Delete and Sign in (laptop and TV; phone is touch, covered by U1.2.5-05). |

### 5.2 Part 2 — Home (`U2`)

**U2.1 Design**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.1.6-01 | No token defined twice | L1 | Test fails if a token name appears in two files. |
| T-U2.1.7-01 | Home screenshots, light and dark, three viewports | L4 | Match approved baselines within the tolerance (G-D2). Baselines are generated from the approved build and kept outside the repository; no baseline image is committed unless the owner approves an exception recorded in `OWNER_ACTIONS.md`. |
| T-U2.1.3-01 | Navbar contrast pairs from `DESIGN.md` section 6 | L1 | All pairs meet AA. |

**U2.2 Loading**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.2.1-01 | Skeleton to content, no layout shift | L4 | CLS ≤ 0.02. |
| T-U2.2.2-01 | Sign-in transition ends at readiness, minimum 650 ms | L4 | Never shorter than 650 ms; ends when data is ready. |
| T-U2.2.4-01 | (removed 22-12-2026) Top-bar line during a background fetch | L4 | Not used: the top bar keeps its existing loader; no second line. |
| T-U2.2.3-01 | Boot timeout at 10 s | L5 | Fallback with retry; retry succeeds when service returns. |

**U2.3 Themes**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.3.1-01 | Clean profile opens in dark | L4 | `data-theme="dark"` at DOMContentLoaded and after load; the Switch to light theme control is shown. |
| T-U2.3.2-01 | Toggle switches without reload; same-tab reload keeps it; new tab starts dark; open tabs follow | L4 | No navigation after the switch; a same-tab reload keeps the choice; a new tab opens dark; a change in one tab reaches the other (both directions). |
| T-U2.3.3-01 | First paint has no wrong-theme flash | L4 | At DOMContentLoaded on a same-tab reload, `data-theme` and the boot screen background match the saved choice: light `rgb(244, 248, 255)`, dark `rgb(7, 11, 11)`. |
| T-U2.3.4-01 | Sign-in screen starts light; its switch does not change the home theme (O-42) | L4 | Light boot screen and `data-login-theme="light"` on a fresh visit; the top-bar switch sets dark for that tab; `hearth_theme` is unchanged; the sign-in palette `--color-paper` is `#070b12` in dark. |
| T-U2.3.5-01 | New visit starts dark; reset on sign-out (O-40) | L4 | Saved light, new visit: dark. Switch to light and reload in the same tab: light. Sign out: sign-in page shown and `hearth_theme` is dark. |
| T-U1.4.7-01 | Sign-in starts light with a top-bar theme button (O-42) | L4 | `data-login-theme="light"`; the button is visible in the top bar with `aria-pressed="false"` (laptop, TV, phone). |
| T-U1.4.7-02 | The switch turns the sign-in screen dark and back (O-42) | L4 | Dark and light scene faces by luminance; the button label and `aria-pressed` follow. |
| T-U1.4.7-03 | Card text and sign-in button meet 4.5:1 in both themes (O-43) | L4 | Scene text on card face, and button text on button, disabled and enabled, each at least 4.5:1 (colours read from the rendered page). |
| T-U1.4.7-04 | Sign-in choice is per tab (O-42) | L4 | A same-tab reload keeps dark; a new tab starts light. |

**U2.4 Library**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.4.1-01 | Sort orders and echo; search goes to the server | L1, L3 | `backend/tests/test_library_sort.py` (each sort order, echo, bad sort); `web/e2e/visual/library.u24.spec.ts` (title order across the whole library, server search, control hidden without an echo) on laptop, TV, phone; `api.test.ts` sort params. Watch-and-search combinations: `test_watch_filter.py`. |
| T-U2.4.2-01 | Paging with inserts and deletes between pages | L1, L3 | `test_library_sort.py`: cursor walk for newest, oldest and title (each file once); a file inserted above and below the cursor; a seen file deleted while paging; cursor from another sort and garbage cursors are 422. E2E: next page uses `cursor`, never `offset`. `recent` pages by offset (covered by offset tests). |
| T-U2.4.5-01 | Lazy images do not load off-screen | L4 | Planned, not in U2.4 PR. |
| T-U2.4.5-02 | Card art keeps a 16:9 frame; thumbnails are lazy and async | L3 | `library.u24.spec.ts` (laptop, TV, phone). |
| T-U2.4.6-01 | Empty, no-results and error states | L4 | Planned, not in U2.4 PR. States in code: empty (title and sentence), no results (title, sentence, one action "Clear"; `home.behaviour` covers Clear), error (title, sentence, "Retry"). |

**U2.5 Delete**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.5.1-01 | Batch delete across pages 1–3 | L4 | Deleted cards removed on all pages (B-3 reproduction first). Implemented: `web/e2e/visual/delete.u25.spec.ts` (page 2 batch delete, count 28); laptop and TV; skipped on phone (More sheet, covered by home.behaviour). |
| T-U2.5.5-01 | Guests cannot delete: 403 ADMIN_REQUIRED on single and batch delete, with no database or channel call | L1 | `backend/tests/test_guest_delete_forbidden.py` (real routes over HTTP; the database and the channel fail the test if touched). |
| T-U2.5.5-02 | A guest sees no library items (Manage videos, Add videos, delete) and sends no delete request | L4 | `web/e2e/visual/delete.guest.u25.spec.ts` (laptop, TV, phone). The Manage menu itself stays for guests (thumbnails). |
| T-U2.5.4-01 | One toast per delete outcome; a double press sends one request and shows one toast | L4 | `web/e2e/visual/delete.toast.u25.spec.ts` (laptop, TV, phone). The double press did not reproduce a duplicate in the browser; a synchronous in-flight guard was added in `FileBrowser.confirmBatchDelete` as hardening. Single delete from the long-press menu is not covered by an e2e test yet. |
| T-U2.5.3-01 | Partial failure: DB and channel state after a mixed batch, retry, single Telegram and DB failures | L1 | `backend/tests/test_delete_partial_integration.py`: real SQLite rows and a fake channel, checked after each call. Found and fixed: a DB failure in a batch expired the rows, so the next file failed and the whole batch returned 500. |
| T-U2.5.3-02 | The message names the videos that were not deleted | L1, L3 | `api.test.ts` (names added, none without names); `web/e2e/visual/delete.partial.u25.spec.ts` (laptop, TV). |
| T-U2.5.2-01 | Delete dialog: focus trap (Tab, Shift+Tab), Escape blocked while busy, busy state, Cancel returns focus | L4 | `web/e2e/visual/delete.u25.spec.ts` on laptop and TV; `deleteConfirm.test.tsx` (focus returns to the opener; to the page heading when the card was deleted). |
| T-U2.5.2-02 | Delete dialog: failure shows the reason, Try again removes the cards; touch Cancel and Delete | L4 | `delete.u25.spec.ts` (failure path returns 207 with the failed ids; phone project for touch). |
| T-U2.5.2-01 | Modal focus trap and Escape | L4 | Focus stays in modal; Escape closes; focus returns to trigger. |
| T-U2.5.3-01 | Delete removes DB row and channel message (fake Telegram) | L3 | Both removed; dependents (watch progress, subtitles) removed. |
| T-U2.5.3-02 | Channel delete fails for one of three | L3 | Two removed; one reported with its id; UI shows partial failure. |
| T-U2.5.5-01 | Guest calls delete | L3 | 403. |

**U2.6 Playback entry**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.6.1-01 | Hover and focus on 20 cards | L3 | No playback session created (device slot count unchanged). Test: `e2e/visual/playback.u26.spec.ts` (laptop, TV, phone). |
| T-U2.6.2-01 | Every fixture item opens a playable source or a clear error | L4 | Zero broken sources. Test: `e2e/visual/playback.entry.u26.spec.ts` (laptop, TV, phone); the stream is not real media, so the check covers the clear error only. |
| T-U2.6.3-01 | A stream that plays briefly and fails again ends in the error card, not a restart loop; nothing plays behind the card | L4 | Error card appears (fake clock). Test: `e2e/visual/playback.retry.u26.spec.ts`; needs `PLAYBACK_MEDIA` set to a local H.264 MKV, skipped otherwise. |

**U2.7 Performance**

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U2.7.1-01 | No animation frames on home after first paint | L4 | No `requestAnimationFrame` loop detected in instrumentation. Test: `e2e/visual/perf.u27.spec.ts` (0 calls in 3 s; control with a loop: 181). |
| T-U2.7.2-01 | Library first page latency and payload | L3 + L7 | Targets in section 7. |

### 5.3 Part 3 — Player (`U3`)

| ID | Case | Layer | Expected |
|---|---|---|---|
| T-U3.1.1-01 | Compatibility matrix run (MP4/H.264/AAC, MKV, HEVC, AC3, WebM) | L8 + L4 | Results recorded; unsupported shows the decided message. |
| T-U3.2.1-01 | Multi-track file shows options; single-track shows "Original" only | L4 | Matches owner rule. |
| T-U3.2.2-01 | Every subtitle language listed and served on backend and player (replaces the English-only rule, 27-12-2026) | L3 + L4 | Non-English tracks offered and served by id; untagged tracks kept; sidecar with the same label hides an embedded duplicate. |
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

### Baseline measured at U1.3.1 (19-12-2026, commit `47b9894`, build of `web/`)

Method: production build (`npm run build`) served with `vite preview`; cold cache; one median of 5 runs per profile; Chrome (`/usr/bin/google-chrome`) under CDP throttling. Laptop profile is 1280×800 with Fast 4G (150 ms latency, 1.6 Mbps down, 750 kbps up). Phone profile is 390×844 at 2× with Slow 4G (400 ms latency, 400 kbps each way) and 4× CPU slowdown. External font hosts are blocked, as in the E2E suite. Time to interactive is not measured by Lighthouse. The proxy is the time until the first keypad key is in the DOM (`keypad ready`). The harness is kept out of the repository.

| Metric | Target | Laptop, Fast 4G | Phone, Slow 4G, 4× CPU | Result |
|---|---|---|---|---|
| Login first contentful paint | ≤ 1.5 s laptop; ≤ 2.5 s phone | 596 ms | 1 856 ms | Met |
| Login keypad ready (TTI proxy) | ≤ 3.0 s phone | 1 918 ms | 5 124 ms | Not met on phone |
| Login `load` event | (none) | 1 202 ms | 4 385 ms | Recorded |
| Initial JavaScript for login, gzip | ≤ 130 KB | 150.7 kB (Vite, modern bundle `index-*.js`; 484.5 kB raw) | same | Not met (about 16% over) |
| Login CSS, gzip | (none) | 23.0 kB | same | Recorded |
| Background image on login | AVIF ≤ 150 KB; WebP ≤ 200 KB | none on the login path | same | Not applicable |
| Logo image on login | (none) | `logo.png`, 19.6 kB | same | Recorded |
| Font files (3 families, self-hosted from `web/public/fonts`) | (none) | first Latin face 41 kB; loaded from the app origin, no third-party request | same | Recorded after `U1.3.2` |
| Requests on `/login` | (none) | 7 total; 1 third-party (font CSS); 2 font requests failed | same | Recorded |

Notes for the owner:
- The login page loads the whole app's modern bundle. No route-level split exists yet, so the 130 kB target and the phone keypad target need a decision (see `PROGRESS.md` section 4 and K-23).
- The Home and player targets in this section are measured in `U2.7.2` and `U3.1.2`, not here.
- Server-time targets for `/auth/verify-code` and `/auth/guest/login` are measured in `U1.3.6` and by the owner on the VPS.

### After the route split (U1.3.7, same method)

| Metric | Target | Laptop, Fast 4G | Phone, Slow 4G, 4× CPU | Result |
|---|---|---|---|---|
| Sign-in entry script, gzip (zlib) | ≤ 130 000 bytes | 94 765 bytes (was 146 259) | same | Met |
| Login first contentful paint | ≤ 1.5 s laptop; ≤ 2.5 s phone | 496 ms | 1 500 ms | Met |
| Keypad ready (TTI proxy) | ≤ 3.0 s phone | 1 556 ms | 3 857 ms (was 5 124) | Not met on phone |
| Login JS transferred (Chrome, KiB) | (none) | 93 | 93 | Recorded |

The phone keypad-ready target is still about 0.9 s over. Owner decision O-18 (21-12-2026): accepted at about 3.9 s; the target is retired for login (K-23 closed).

### Sign-in scene, revision 3 (U1.3.8, PR #107, owner review round 2)

Headless Chrome, same method as revision 2. Scene main thread over 4 s with the scene running; keypad ready is the median of 5 runs.

| Profile | Scene main thread, rev 2 | Scene main thread, rev 3 | Keypad ready, production | Keypad ready, rev 3 |
|---|---|---|---|---|
| TV 1920 x 1080 | 3.2 % | 2.6 % | not re-measured | not re-measured |
| Laptop 1280 x 800, Fast 4G | 3.3 % | 3.1 % | 1564 ms | 1566 ms |
| Phone 390 x 844, Slow 4G, 4x CPU | 10.4 % | 8.7 % | 3925 ms | 3885 ms |

The blur values change paint only inside the blurred layers, and the wider cards change no timing, so the numbers stay on the same level as revision 2. Real-device speed is still the owner's check (K-29).

### Sign-in scene, revision 2 (U1.3.8, PR #107)

Main-thread share over a 4 s window in headless Chrome (`scene_cpu`), with the scene running, and keypad ready (5 runs, median):

| Profile | Scene main thread, rev 1 (canvas layers) | Scene main thread, rev 2 | Keypad ready, production | Keypad ready, rev 2 |
|---|---|---|---|---|
| TV 1920 x 1080 | about 20 % | 3.2 % | not re-measured | not re-measured |
| Laptop 1280 x 800, Fast 4G | about 20 % | 3.3 % | 1564 ms | 1564 ms |
| Phone 390 x 844, Slow 4G, 4x CPU | about 95 % | 10.4 % | 3925 ms | 3876 ms |

Cause of the change: moving canvas elements were repainted every frame. Each moving piece is now one element with a background image (baked once per size, blur included), moved with transform only. Real-device speed is still the owner's check (K-29).

### After the sign-in scene (U1.3.8, `O-17`)

Same harness, 5 runs each, production build (`60f30f1`) against this branch:

| Profile | Keypad ready, production | Keypad ready, U1.3.8 | Long tasks while the scene runs |
|---|---|---|---|
| Laptop, Fast 4G | 1564 ms | 1559 ms | 0 |
| Phone, Slow 4G, 4x CPU | 3925 ms | 3891 ms | 0 at 4x CPU |

The phone target (3.0 s) is still not met on either build (K-23, closed by owner decision O-18, 21-12-2026: about 3.9 s accepted). The scene chunk is 4.1 kB gzip and loads after the keypad.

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

Existing tests on `frontend-production` at `7529959`. Default action is **Keep until replaced** (owner decision `O-9`). Design-comparison and visual specs are retired when their replacement lands; backend pytest is kept until replaced.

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
| `e2e/visual/login.behaviour.spec.ts` | Rewrite under U1.4. First investigate the loader behaviour (`HANDOVER.md` K-7), then correct the test or the app, never the test alone |
| `e2e/visual/home.behaviour.spec.ts` | Rewrite under U2.8 |
| `e2e/visual/pixel-diff.ts` | Keep `SEEDED_RANDOM`; `diffRatio` removed in U5.1 (unused) |
| `e2e/fixtures/home.ts` | Keep as sample data; rename `DESIGN_LIBRARY` to `SAMPLE_LIBRARY` (U5.1) |

Retirement rule: a legacy test is deleted in the same commit as its replacement passes, and the commit message lists the retired IDs.

Retired in `U1.3.8`: T-U1.3.4-01 (the "no canvas" rule, superseded by owner decision `O-17`). Its CSS-animation check is now T-U1.3.8-05. T-U1.3.4-02 (gradient fallback) still holds and is kept.

## 10. Evidence and gates

For each gate (`G-U1`, `G-U2`, `G-U3`, `G-U4`, `G-D1`–`G-D5`):

1. Run the full command set on a clean clone of the branch.
2. Record in `PROGRESS.md`: commit, date, command, test counts (passed, failed, skipped), coverage summary, benchmark results, and any accepted exceptions.
3. Attach no secrets and no personal data to the record.
4. The owner signs off in `OWNER_ACTIONS.md`.

Zero failed tests and zero lint warnings are required for a gate. Skips must be listed with a reason and an owner-approved exception.

## 11. Coverage for every sub-task

Generated from the acceptance column of `PLAN.md` for each sub-task that section 5 does not cover. The layer is a proposal; it is confirmed when the task starts. Each case is the minimum; the task may add more.

| ID | Case | Layer (proposed) | Expected (from acceptance) |
|---|---|---|---|
| T-U1.2.4-01 | Acceptance: Copy consistency: move hard-coded strings to `loginText.ts`, remove unused copy | L1 (static) | One source for all login copy: the screen and App contain no sign-in literals; every `COPY` string is used; `humanizeRetry` and `LOGIN_REQUEST_TIMEOUT_MS` are not exported (`copy.test.ts`). The check fails on the pre-U1.2.4 code (3 of 4). Visible text is unchanged, so the E2E copy tests still apply. |
| T-U1.3.1-01 | Acceptance: Measure: time to first render, time to interactive, bundle size, font and image weight on throttled networks | L7 | Numbers recorded in `TEST_PLAN.md` benchmarks. |
| T-U1.3.3-01 | Acceptance: Move login styles to shared tokens (`DESIGN.md` section 15) | L3 | No duplicate colour values in `login.css`. |
| T-U1.3.4-01 | RETIRED in `U1.3.8` (`O-17`); replaced by T-U1.3.8-01 to -08 | — | — |
| T-U1.4.1-01 | Acceptance: Backend contract and security tests for every U1.1 item | L3 | Test cases listed in `TEST_PLAN.md`; all pass. **Result 21-12-2026: 31 of 31 present; `backend/tests` 383 passed, 0 failed (PR #108).** |
| T-U1.4.2-01 | Acceptance: Frontend unit and component tests for every U1.2 item | L1 | All pass. Result (21-12-2026): `LoginScreen.test.tsx` 23 tests and the three L1 files pass; Vitest 192 passed. Items that need a real browser or the real API layer (deep link, request timeout, focus ring, touch taps) stay in e2e as listed in PROGRESS. |
| T-U1.4.6-01 | Acceptance: Freeze | Gate | Gate G-U1 passed, owner signs off, part frozen in `PROGRESS.md`. **Result 21-12-2026:** evidence recorded (full e2e 299 passed, 19 skipped, 0 failed, after `O-19` to `O-21`; Vitest 192 passed; backend 383 passed; tsc clean; ESLint 0 errors). **Owner sign-off pending** (`OWNER_ACTIONS.md` D1b). Not yet passed. |
| T-U2.1.1-01 | Acceptance: Light background asset set (AVIF, WebP, portrait crop) from the owner-approved source | L7 | Sizes and weights per `DESIGN.md` section 5; visually approved. |
| T-U2.1.2-01 | Acceptance: Dark background asset set | L4 | Same as U2.1.1, dark theme. |
| T-U2.1.4-01 | Acceptance: Footer design for both themes | L4 | `DESIGN.md` section 7; approved. |
| T-U2.1.5-01 | Acceptance: Card design for both themes (surface, border, focus, progress, selected) | L4 | `DESIGN.md` section 8; approved. |
| T-U2.2.4-01 | Acceptance: Progress indicator for background fetches (navbar top bar) | L4 | Visible only while fetching; never blocks the page. |
| T-U2.3.4-01 | Acceptance: sign-in screen always dark (O-40) | L4 | Dark sign-in palette; design sign-off `G-U1` pending the owner. |
| T-U2.4.3-01 | Acceptance: Remove legacy folder delete type and dead code (B-18) | L1 | No reference to folders in UI or types. |
| T-U2.4.4-01 | Acceptance: Speed list single source (B-18) | L1 | One list in one module. |
| T-U2.5.4-01 | Acceptance: One toast per outcome, no duplicates | L4 | Tested. |
| T-U2.7.3-01 | Acceptance: Cache headers for thumbnails and static assets | L8 | Verified on the production response headers (owner check in `DEPLOY.md`). |
| T-U2.7.4-01 | Acceptance: Remove dead code listed in B-18 | L1 | Dead-code scan clean; build clean. |
| T-U2.8.1-01 | Acceptance: Backend contract tests for listing, metadata, watch state, delete | L3 | Pass. |
| T-U2.8.2-01 | Acceptance: Database integrity tests (delete removes rows and dependents) | L3 | Pass. |
| T-U2.8.3-01 | Acceptance: Frontend unit and component tests | L1 | Pass. |
| T-U2.8.4-01 | Acceptance: Playwright suite: theme toggle, delete flows, loading and error states, three viewports, both themes | L4 | Pass. |
| T-U2.8.5-01 | Acceptance: Visual comparison for both themes against approved screenshots (G-D2) | L4 | Pass. |
| T-U2.8.6-01 | Acceptance: Accessibility and performance checks | L6 | Pass. |
| T-U2.8.7-01 | Acceptance: Freeze | Gate | Gate G-U2 passed; owner signs off. |
| T-U3.1.2-01 | Acceptance: Measure time to first frame, rebuffer count and seek latency | L7 | Baseline recorded. |
| T-U3.2.3-01 | Acceptance: Embedded subtitles: implement or remove the unused `embedded` source (B-22) | Doc | Decision recorded and code matches. |
| T-U3.2.4-01 | Acceptance: Formatting of track labels and subtitle rendering | L4 | Visual check at three viewports. |
| T-U3.2.5-01 | Acceptance: Fallback when tracks or subtitles are missing or fail to load | L4 | No error card for missing optional tracks. |
| T-U3.3.1-01 | Acceptance: Unplayable formats (MKV, HEVC, AC3) (bug B-2): decide fallback (for example a clear unsupported message, or server remux) | Doc | Decision recorded; no silent black screen. |
| T-U3.4.3-01 | Acceptance: Connection reuse and Telegram client health (concurrency default, FloodWait) | Doc | Documentation and config match; load test. |
| T-U3.5.4-01 | Acceptance: Quality menu (Auto, Original), speed list, picture size | L1 | Behaviour per the design; tests. |
| T-U3.5.8-01 | Acceptance: Dead code and duplicated helpers removed (B-18) | L1 | Dead-code scan clean. |
| T-U3.6.1-01 | Acceptance: Backend streaming contract tests (range requests, HEAD, 416, auth) | L3 | Pass. |
| T-U3.6.2-01 | Acceptance: Seek and resume accuracy tests | L1 | Pass at 1 s tolerance. |
| T-U3.6.3-01 | Acceptance: Audio and subtitle switching tests | L1 | Pass. |
| T-U3.6.4-01 | Acceptance: Network drop and recovery tests | L1 | Pass. |
| T-U3.6.5-01 | Acceptance: Cross-device UI tests (phone, laptop, TV viewport, touch, D-pad) | L8 | Pass. |
| T-U3.6.7-01 | Acceptance: Freeze | Gate | Gate G-U3 passed; owner signs off. |

## U3.1 audit results (24-12-2026)

Harness: `web/e2e/visual/media.audit.u31.spec.ts` (laptop project). Samples: `web/e2e/media/make-samples.sh` (generated, git-ignored, 20 s clips, no real films). Browser: Google Chrome for Testing 158 on Linux (headless). Media is served by the test with HTTP range support. These are local results: no Telegram, no VPS, no real network, so they are a lower bound for the production path.

### T-U3.1.1-01 compatibility matrix (bare `<video>` element)

| File | Video and audio result in this browser |
|---|---|
| H.264 + AAC, MP4 | Plays. Video and audio decode. |
| H.264 + AAC, MKV (`video/x-matroska`) | Plays. Video and audio decode. |
| H.264 + AC-3, MKV | Video plays. **Audio decodes 0 bytes: silent, no error.** Tracked as B-30. |
| HEVC + AC-3, MP4 | Refused (media error 4, source not supported). |
| HEVC + AC-3, MKV | Refused (media error 4, source not supported). |
| Two audio tracks (AAC eng + AAC fra), MKV | Plays the first track. Chrome exposes no track switching here. |
| VP9 + Opus, WebM | Plays. Video and audio decode. |

Not yet run (owner, real devices): Edge, Android Chrome, a TV browser (`U3.1.1` device part, see OWNER_ACTIONS section L). Chrome on Windows and Android may decode HEVC and AC-3 differently from this Linux build.

### T-U3.1.2-01 playback baseline (real player, local media, laptop)

| File | First frame | Audio bytes after 4 s | Rebuffers (`waiting` after first `playing`) | Seek to 12 s |
|---|---|---|---|---|
| H.264 + AAC, MP4 | 364 ms | 68212 | 1 | 12 ms |
| H.264 + AAC, MKV | 180 ms | 67447 | 2 | 12 ms |
| H.264 + AC-3, MKV | 192 ms | **0 (silent)** | 3 | 14 ms |
| HEVC + AC-3, MKV | no frame | n/a | n/a | n/a: error card "This device can't decode this file's format." |
| Two audio tracks, MKV | 186 ms | 37660 | 5 | 45 ms |

Notes: the rebuffer count is coarse. It counts `waiting` events after the first `playing`, on a local server, so it includes the player's own buffering at start and seek. The production baseline must be measured on the VPS and Telegram path (owner, section L). The target values for these measurements are in section 7 of this file.

## U3.2 onward: planned tests (not yet written)

These IDs are planned. Each one is written in the PR for its sub-task, then its result goes into this file.

| ID | Sub-task | Test |
|---|---|---|
| T-U3.2.1-01 | U3.2.1.2 | Backend: `audio=` on a multi-track file gives the O-49 response (pytest) |
| T-U3.2.1-02 | U3.2.1.3 | Player: track menu matches O-49 for single- and multi-track fixtures (Playwright, laptop) |
| T-U3.2.2-01 | U3.2.2.2 | Backend: non-English sidecar is not listed and returns 404 by id (pytest) |
| T-U3.2.2-02 | U3.2.2.3 | Player: the English rule matches the backend cases (Vitest) |
| T-U3.2.3-01 | U3.2.3.2 | Backend: `source="embedded"` is rejected on write per O-50 (pytest) |
| T-U3.2.5-01 | U3.2.5.1 | Subtitle 404 does not show the error card (Playwright) |
| T-U3.2.5-02 | U3.2.5.2 | Silent AC-3 sample shows the audio note after 3 s, with no error card (Playwright, laptop) |
| T-U3.3.1-01 | U3.3.1.2 | Mocked HEVC source shows the "can't decode" message (Playwright) |
| T-U3.4.1-01 | U3.4.1.3 | Client drops after 32 KiB: the producer stops (pytest) |
| T-U3.4.7-01 | U3.4.7 | A forced reconnect makes no stop request during the retry (Playwright) |
| T-U3.4.8-01 | U3.4.8 | At most 2 concurrent `/api/stream` requests during file switches (Playwright) |
| T-U3.4.10-01 | U3.4.10 | 10 min of playback makes at most 20 progress writes (Playwright) |
| T-U3.4.11-01 | U3.4.11 | Heartbeat gaps of 25 s or less in a 10-min test; no 410 (Playwright) |
| T-U3.4.12-01 | U3.4.12.2 | A 422 on counts is returned once, with no retry (Vitest) |
| T-U3.4.13-01 | U3.4.13 | First-load `/api/files` requests are 2 or fewer (Playwright; runs the U2.8 specs too) |
| T-U3.4.14-01 | U3.4.14 | A reopen within 60 s makes no head-probe request (Playwright) |
| T-U3.5.7-01 | U3.5.7.1 | A stall shows one message and one action (Playwright) |
| T-U3.5.7-02 | U3.5.7.2 | A partial batch delete shows the failed items and the reason (Vitest) |
| T-U3.6.8-01 | U3.6.8 | Regression run of all HAR-fix tests and the U3.1 harness (CI) |

## U3.2 results (24-12-2026)

### U3.2.2 English-only rule (done)
- `backend/tests/test_subtitle_english_rule.py`: pinned cases (15) and the serve gate: an English track is served (200), an English VTT passes through unchanged, a Hindi track is 404 by id. `backend/tests/test_subtitle_route.py`: the 'native' VTT is now 404 by id (it was served before the gate).
- `web/src/lib/__tests__/subtitleLanguage.test.ts`: the same 15 cases on the web side. `MediaPlayer.tsx` now uses `isEnglishSubtitle` (the stricter local rule is removed).
- Results: pytest 43 passed (subtitle files); Vitest 24 passed (new unit test and MediaPlayer); tsc and ESLint clean; ruff clean.

### U3.2.1 multi-audio remux (in progress, branch `u3-2-multi-audio`)
- Backend (`backend/tests/test_remux.py`, 40 tests): codec strings; audio mode; argv (copy and AAC transcode); limiter; log sanitising; probe layout; fragmented MP4 output with the chosen track; measured start matches the real duration for tracks 0 and 1 at starts 0, 3.0 and 3.5; probe failure gives RemuxUnavailable; endpoint 200, 404, 503 busy (Retry-After 5, refused before any probe or measure), 401 before probe, 422 unsupported (slot released), start header, source URL reads the full range, head cache does not answer downloads.
- Session ownership (real FFmpeg and stand-in processes): early close SIGKILLs FFmpeg and frees the slot; a clean exit is a clean end; a nonzero exit, and a 'Stream ends prematurely' log line with exit 0, are failures; idle timeout ends and frees; a consumer that stops reading is ended by the watchdog and frees the slot; a cancelled close still reaps and frees the slot.
- Source truncation (measured by hand, not in pytest): a source capped at 16 MiB gave a 21.8 s output of 60 s, a cached 8 MiB head gave 10.7 s, and both exited with code 0. The full-range source (`download=1`) gave 60.0 s.
- Web unit (`audioTracks.test.ts` 22, `remuxPlayback.test.ts` 7): O-49 menu rule, codec and error mapping, URL building. `MediaPlayer.test.tsx` updated to O-49: no selector for one track; non-preferred tracks hidden.
- Playwright laptop, `audio.u321.spec.ts` (T-U3.2.1-E2E-01): menu is `Original / Default, Telugu, Hindi, English`; no remux before a choice; a blob source and audio bytes after choosing Telugu; on Hindi, a new blob source, new decoded audio, playback advancing, and the position within bounds (no more than 6 s ahead of the switch point); back to the direct source. Not covered by an e2e run: remux recovery after a network drop, quota retry, and SourceBuffer error paths (unit-level only, see below).
- Regression on laptop (passed): `playback.u26`, `playback.entry.u26`, `media.audit.u31`. `playback.retry.u26` skips by its own condition.
- Results: pytest (full backend) 498 passed; Vitest 276 passed; tsc clean; ESLint `--max-warnings 0` clean on changed files.
- Not yet run: Android Chrome, Samsung Tizen, Firefox, Edge; seek and resume in a real browser against the VPS; a real 2-hour file (see OWNER_ACTIONS N).

### U3.2.4.1 audio label format (branch `u3-2-4-audio-labels`)
- `web/src/lib/__tests__/audioTracks.test.ts`: codec names (AAC, AC-3, E-AC-3, MP3, DTS, others upper-cased), layouts (Mono, Stereo, 5.1, 7.1, other counts as "N ch"), a missing codec or layout is left out, and the full menu labels (`Telugu · AAC · Stereo`, `English · AAC · Stereo · Default`, `Original / Default · AAC`).
- `web/e2e/visual/audio.u321.spec.ts` (laptop): the menu shows the new labels; T-U3.2.1-E2E-01 passes.
- Results: vitest 292 passed; tsc and eslint clean on changed files.
- Not run: the three-viewport visual check of U3.2.4.2 (owner).

### U3.2.4.2 subtitle layout (branch `u3-2-4-2-subtitle-layout`)
- `web/src/lib/__tests__/captionText.test.ts` (6): the caption text from active cues (empty, one cue, markup removed, empty cues dropped, CRLF, cues without text).
- `web/e2e/visual/caption.u3242.spec.ts` (tv, laptop, phone): a generated 12 s sample with an English subtitle; the track is `hidden` (never `showing`); the caption text is the cue; font size is 1.1 × the device token; the caption sits above the bottom bar while the controls show; on phone, locking the controls keeps it on screen.
- Results: vitest 298 passed; tsc and eslint clean; caption test passes at tv, laptop and phone; existing laptop playback, audio and media audit tests pass (two skipped by their own rules).
- Not done: owner approval of the three screenshots (U3.2.4.2 acceptance).

### U3.3 format support (branch `u3-3-format-support`)
- U3.3.1 (O-51: clear message only). `web/e2e/visual/format.u331.spec.ts` (tv, laptop, phone): T-U3.3.1-E2E-01 `hevc_ac3.mp4` and T-U3.3.1-E2E-02 `hevc_ac3.mkv` show "This device can't decode this file's format." and the picture never plays. Results: 6 passed. The message wording is unchanged; aligning it with U3.5.7 waits for that task.
- U3.3.2 (stored video info). `backend/tests/test_u332_media_info.py` (6): the H.264 string is stored and other codecs store ""; the upload probe stores both values; a stored value is used with no live probe; a stored "" answers without a probe; a NULL value still probes live; the route answers from stored info and never probes. Existing remux tests now stub the lookup to the live path (`_endpoint`, and the 422 case).
- Results: backend 539 passed; ruff clean on changed files; the HEVC spec passes on tv, laptop and phone.
- Not done: device results for HEVC and AC-3 on Edge, Android Chrome and the TV browser (owner, OWNER_ACTIONS Q).

### U3.2.5 fallbacks for missing or failing tracks (branch `u3-2-4-2-subtitle-layout`)
- `web/e2e/visual/fallback.u325.spec.ts` (laptop, tv, phone): T-U3.2.5.1-E2E-01 a subtitle that fails to load (404) turns Off, shows "Subtitles couldn't load. Playing without them.", no error card, and the picture keeps playing; T-U3.2.5.1-E2E-02 a saved subtitle the file does not have turns Off with no note and no error card; T-U3.2.5.1-E2E-03 a saved audio track the file does not have plays the default with no error card; T-U3.2.5.2-E2E-01 a picture whose audio Chrome cannot decode (`silent_audio.mkv`, WMA audio) shows "Audio can't play in this browser for this file." after about 3 s and no error card; T-U3.2.5.2-E2E-02 a file whose audio plays shows no note.
- Negative check: removing the subtitle fallback makes T-U3.2.5.1-E2E-01 fail (the saved choice stays `en-7`).
- Audio that fails during a switch already falls back to the default track with a toast (existing `onRemuxError`, U3.2.1); a saved track the file lacks resets to the default (existing effect, U3.2.1). Both are covered by the U3.2.5.1 case for missing tracks.
- Existing specs kept green: `caption.u3242` (tv, laptop, phone; the phone lock check now expects the caption to stay), `audio.u321`, `playback.u26`, `playback.retry.u26`, `playback.entry.u26`, `media.audit.u31` (laptop).
- Results: vitest 298 passed; tsc and eslint clean.
- Not done: the owner's device check of the note's position on phone and TV (OWNER_ACTIONS P).

### U3.2.3 embedded subtitles (branch `u3-2-embedded-subs`)
- `backend/tests/test_embedded_subtitles.py` (26 tests): English text tracks keep their ffmpeg ordinal, image subtitles skipped, title-only English detected, duplicate labels numbered, undetermined language rejected; only Matroska is extracted; argv copies timestamps and maps each track; real ffmpeg extraction writes only the requested English track with the source timestamp (1.000, not shifted); a failed source read keeps nothing; garbage input keeps nothing; a usable WebVTT needs a header and a cue and must be within the 1 MiB serving limit; an early normal end of the source keeps nothing; duplicate and long labels stay unique and within 200 characters; a viewer's stop request is honoured even before ffmpeg starts; a failed insert is reconciled before its storage copy is removed; a non-English sidecar does not hide an embedded track; a viewer waiting on the slot sees no retry started and no upload.
- Full pipeline with real ffmpeg, Telegram and the database faked: probe result, extraction, one storage send, one `source="embedded"` row, shared slot returned.
- A refused row removes the storage copy. The probe runs extraction only for Matroska with English tracks, and not when the switch is off. The listing hides an embedded track a sidecar already provides. A waiting slot gives up after its timeout.
- Large file (over 16 MiB, so the probe reads only head and tail): English subtitle track still found, and only two reads made.
- Contention: a viewer is refused when only viewers hold the slot; a viewer stops a background job and takes its slot; a viewer arriving during a slow extraction takes the slot, and the extraction retries and stores the track.
- Results: full backend 533 passed. Not run: a real Telegram upload, a VPS run of extraction on a 2-hour file, and the player's menu with an embedded track on a device.

### U3.2 spike: multi-track delivery (ffmpeg 6.1.1, sandbox, not the VPS)
Input: 20 s clip, one H.264 video, four AAC tracks (eng, tel, hin, chi), two SRT subtitles (eng, hin).

| Approach | Command shape | Result | Wall time | Peak RSS |
|---|---|---|---|---|
| A. Remux video + one track (copy) | `-map 0:v:0 -map 0:a:1 -c copy` | 2.2 MB output (input 3.2 MB) | 0.11 s | 55 MB |
| B. Audio-only extract (copy) | `-map 0:a:1 -c copy` | 324 KB for 20 s (about 130 kbps) | 0.07 s | 55 MB |
| C. Fragmented MP4 pipe from `-ss 10` | `-movflags frag_keyframe+empty_moov` | Playable: video and audio, 12.1 s | 0.08 s | 56 MB |
| D. Embedded English subtitle to WebVTT | `-map 0:s:0 -c:s webvtt` | Cues correct; language tag kept on the stream | 0.06 s | 55 MB |

Extrapolation for a 2-hour file (not measured; measure on the VPS before any approval):
- Audio-only track at 128 kbps: about 115 MB per track.
- Full remux per track: about the full file size per track (1.5–2 GB).
- Live remux: no storage; one ffmpeg process per alternate-track session, about 55 MB RAM in the spike. Start time and seek latency on a 2-hour MKV are unmeasured.

Not yet verified: MSE playback of the fragmented output in Chrome (Option C), TV and phone support for MSE, and VPS RAM headroom. These are the first steps after O-55 is approved.

## U3.6 Player tests and freeze: results (26-12-2026, local lab)

Run on `u3-6-player-tests` from `frontend-production` (`dbf6892`). Local server and generated samples only; no real films, no VPS, no Telegram.

| ID | Result | Where |
|---|---|---|
| T-U3.6.1-01 backend streaming contract (range, HEAD, 416, auth, cache, token scope) | Pass: 87 tests in `test_range_parser.py`, `test_streaming_security.py`, `test_stream_cache_auth.py`, `test_stream_token_scope.py`, `test_remux.py` | backend |
| T-U3.6.2-E2E-01 seek lands within 1 s, frame within 2 s, saved position matches | Pass (laptop) | `seek.u362.spec.ts` |
| T-U3.6.2 resume within 1 s of the saved point | Pass (laptop, tv, phone via `controls.u35.spec.ts`) | `controls.u35.spec.ts` |
| T-U3.6.3-E2E-01 subtitles: English only, Off by default, English shows its cue (O-50) | Pass (laptop) | `subtitles.u363.spec.ts` |
| T-U3.6.3 audio switching keeps position; saved track missing falls back | Pass (laptop) | `audio.u321.spec.ts`, `fallback.u325.spec.ts` |
| T-U3.6.4-E2E-01 dropped stream recovers by itself and playback continues | Pass (laptop) | `recovery.u364.spec.ts` |
| T-U3.6.4 stall, error card for 404, 401, session-start 503 and network drop | Pass (laptop) | `stall.u3571.spec.ts`, `controls.u35.spec.ts` |
| T-U3.6.5 cross-device: format, caption, controls, fallback, audio, session, playback entry | Pass: 26 passed on tv and phone; 18 skipped (laptop-only specs) | tv and phone projects |
| T-U3.6.6 benchmark (local lab, laptop, 5 files): first frame 68–258 ms; seek to 12 s 11–48 ms | Within targets for first frame (≤ 2 s) and seek (≤ 2 s). Rebuffers are coarse and local. Owner-network p50/p95 and rebuffers per 10 min are NOT measured here (owner, L8) | `media.audit.u31.spec.ts` |
| T-U3.6.8 regression: HAR-fix specs (U3.4.7–U3.4.14, `session.u34`, `library.fetch.u34`, `heartbeat.u3411`, `playback.retry`) and the U3.1 harness (`media.audit.u31`) | Included in the full laptop run; see PROGRESS.md for counts | laptop project |

Open for the owner: the owner-network benchmark (T-U3.6.6, real devices and VPS path), the freeze (T-U3.6.7), and gate sign-off. Known limit, unchanged: the AC-3 sample is silent in this Chrome build (`audio bytes 0`, O-51 remains a clear message for HEVC; AC-3 audio is not decoded in this build).


## Backend freeze for the subtitle and audio release (28-12-2026, PR #174)

Scope: the backend on `feat/v2-playback-audio-subtitles`, from `origin/main` `f2b2260`. No schema change (`models.py`, `schema_migrations.py`, `scripts/` unchanged on this branch), so no migration step.

| ID | Case | Result |
|----|------|--------|
| T-BF-01 | Every language is listed and served by id (no English-only rule) | `test_subtitle_all_languages.py` pass |
| T-BF-02 | A sidecar hides an embedded track only when label AND language identity match; `nl` and `nld` match; `Movie.English.srt` matches the embedded English track | `test_language_identity.py`, `test_embedded_subtitles.py` pass |
| T-BF-03 | Deleting a video removes the video message and every subtitle message (sidecar and embedded), in one confirmed Telegram delete; a subtitle that is not confirmed keeps the row | `test_delete_removes_subtitle_messages.py` pass |
| T-BF-04 | A subtitle row added during the delete (extraction finishing) is swept after the row goes | `test_a_subtitle_added_during_the_delete_is_removed_too` pass |
| T-BF-05 | A cancelled embedded extraction leaves no ffmpeg process (fails on the previous code) | `test_a_cancelled_extraction_kills_ffmpeg_before_returning` pass |
| T-BF-06 | A language tag longer than 35 characters is treated as missing; the track is kept | `test_an_over_long_language_tag_is_treated_as_missing_and_the_track_is_kept` pass |
| T-BF-07 | Bot delete and sync delete remove subtitle messages of every source | Code review and fake-database tests (the sync fakes answer subtitle queries). No dedicated assertion yet. |
| T-BF-08 | Streaming logs: `stream start … first_byte=`, `cache=hit`, `remux spawned … spawn=`, `remux first output … ready=` | `remux first output` logged at the first chunk; covered by the remux tests |

| T-BF-09 | Round 2 review fixes: request body over 1 MiB gets 413 (declared or streamed); stream tokens redacted in the access log; IPv6 counted per /64; subtitle decoding falls back to cp1252 | `test_backend_freeze_units.py` (9 tests) pass |

Round 2 fixes (same freeze, not yet deployed): a cache-miss 416 releases its stream slot; a plain GET (no Range) returns the full body instead of a silent 16 MiB partial; a cache-hit accepts only one `bytes=a-b` range; a FloodWait over 30 s is raised at once instead of retried during the penalty; the media probe skips the head/tail download when ffprobe is absent; the device header is validated before it is stored; a progress save without duration keeps the stored duration; a sidecar is capped at 50 per video; a duplicate `get_or_create_user` race is handled; `/myfiles` paging is stable; `/docs`, `/redoc` and `/openapi.json` are off unless `HEARTH_EXPOSE_API_DOCS=1`. Sidecar linking stays uploader-only (rule W-D23, owner decision; a library-wide rule was tried and reverted).

Round 2 not covered by a dedicated test yet: 416 slot release, plain-GET full body, FloodWait raise, probe skip, device header validation, progress duration keep, sidecar cap, user-creation race. The code paths are reviewed; the owner may ask for these tests before the tag.

Totals: backend `pytest -q tests` 584 passed; `ruff check app` clean; web `tsc`, `vitest` (289), `lint`, `build` pass; contract fixtures regenerated with no drift.

Not measured in this sandbox: VPS timings (`first_byte`, `ready`) and a Telegram delete against the real channel. Owner checks after deploy: `OWNER_ACTIONS` and the DEPLOY steps.

Known limits (documented, not changed):
- Extraction jobs wait in memory. A restart mid-job is not resumed for uploads that already have audio rows (pre-existing; needs a persisted job state or a backfill, both owner decisions).
- At most 8 embedded text tracks per upload, in container order; a warning is logged for the rest.
- A sidecar with the same label and language hides the embedded copy for every viewer.

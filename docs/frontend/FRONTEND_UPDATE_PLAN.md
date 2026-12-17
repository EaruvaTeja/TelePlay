
> **Status update, 2026-12-15.** The W-plan (`END_TO_END_PLAN.md`) now governs the next work. Where it differs from this plan, the W-plan wins:
> - **E3.5.2** (static background blobs) is reversed by **W-D4 / W5.3.1**: home design v2 uses an animated background, approved by the owner.
> - **E3.2.1** (Continue watching rail) is reversed by **W-D5 / W5.2.1**: design v2 removes it.
> - **E3.2.2 and E3.3.1** rely on paging and batch delete that do not match the backend (audit C1 and C3). Fixed by **W2**.
> - **E1.1 tokens** were taken from design v5. The final home design (v2) uses a different palette. The source is decided by **W-D6** (see `END_TO_END_AUDIT.md` section 3.1).
> - **E4** (player colours) is replaced by **W7**, which needs owner exception #7.
> - Design files were replaced by the v2 set (PR #61). Design references in this plan that name v5 or v6 mean the v2 files now.
> Everything else in this plan still applies, including the gates and the boundary rules.

# Frontend update plan (E-plan): make the React app match the approved HTML designs

Date: 2026-12-11
Status: **PLAN.** No code changed by this document.
Base branch for all work: `frontend-production` (head at time of writing: `6a12120`).
Pull requests: every E-task PR targets `frontend-production`. The owner reviews and merges.
Final step, owner decision only: merge `frontend-production` into `main`. Cloudflare deploys `main` to https://teleplay.pages.dev/ after that.

## 0. Ground rules (apply to every task)

1. **Backend and database are not touched.** No file under `backend/`, `deploy/`, or any schema, env or API route changes. The API contract used by the frontend stays exactly as it is.
2. **`main` is never pushed to.** All work is on E-branches cut from `frontend-production`.
3. **Design files are the source of truth.** `design/hearth-login-v10_2_1.html` (login) and `design/hearth-home-v5.html` (home). The React screens must match them. Where the React app and a design disagree, the design wins unless a task says otherwise.
4. **`MediaPlayer.tsx` is frozen.** Only task E4 may change it, and only its colour strings, after the owner exception #6 in section 5 is recorded.
5. **Behaviour stays identical.** Auth flows, device limit, cooldown, deep links, playback, delete semantics, role rules and localStorage keys (`access_token`, `refresh_token`, `hearth_device_id`, `hearth_player_prefs`, plus the new `hearth_theme` and `hearth_thumbs` keys listed in section 6) do not change.
6. **Every task is complete before its PR is opened.** A PR never contains half of a task.

## 1. Branch and PR naming

- Branch name: `E<n>/<short-name>`, for example `E1/tokens-fonts`. The E number is the task group (section 4); the name is the work name.
- Every sub-task (for example `E1.1.1`) is committed on that same branch, one commit per sub-task, commit message starting with the sub-task ID, for example `E1.1.1: replace teal palette with Cobalt tokens`.
- One PR per E-task, base `frontend-production`, title `E1: <work name>`.
- Planning and documentation branches use the prefix `docs/` and are not E-tasks.

## 2. Definition of "exact match"

This is the acceptance rule for all screen work (E2 and E3). It is measured, not judged by eye.

| Check | Rule |
|---|---|
| Screens compared | Login, home (signed-in admin and guest), player controls area (E4 colour only). |
| Viewports | TV 1920x1080, laptop 1280x800, phone 390x844 at 2x device pixel ratio. |
| Visual test | Each React screen is screenshotted with Playwright and compared against the same screen rendered from the design HTML, with the same fixture data. |
| Pixel tolerance | A pixel counts as different when a colour channel differs by more than 24 of 255. At most 0.01% of pixels may differ. Set in E2: a single button colour change measured 0.034%, which the first 0.5% limit accepted. The background canvases are hidden on both sides (their chip labels are random by design). |
| Animation | For comparison only, all animation is frozen at a fixed timestamp (the design's canvas, pulse and blink are paused). The animation itself must still be ported and must run in the app. |
| Copy | Every visible string matches the design text exactly. A test extracts text from both and compares. |
| Tap targets | Every button and key is at least 44 px on phone; each key's bounding box matches the design within 1 px. |
| Fixture data | Home uses the fixed 12-file fixture defined in E3.0.1 (no real titles). Login uses no data. |

Known limits: canvas pixels depend on the GPU, so the background comparison uses the frozen-frame rule and a tolerance on the canvas region only (up to 2%). Text rendering differs slightly between engines; the tolerance above covers this, and any larger difference is a failing task.

## 3. Gates (run on every E-branch before its PR)

1. `npm run typecheck` passes.
2. `npm run lint` passes with `--max-warnings 0`.
3. `npm test` passes. The existing 88 tests must still pass. Test counts may only go up.
4. `npm run build` passes.
5. From E1.3.1 onward: the visual suite passes at all three viewports for the screens the task touches.
6. The file allow-list for the task is respected. Each task lists the only files it may change. A change outside the list fails the task.
7. `git diff --stat main...HEAD -- backend deploy` is empty. This proves the backend is untouched.

## 4. Task list

Order is fixed: E1, E2, E3, E4, E5. E2 and E3 may not start before E1 is merged. E4 may not start before the owner authorizes it (section 5). E5 is last.

### E1: Design tokens, fonts and visual test harness (branch `E1/tokens-fonts`)

Goal: the whole app uses the Cobalt light and dark tokens and the three design fonts, and there is a working screenshot test.

**E1.1 Colour tokens**
- **E1.1.1** Replace the teal, ember, rose, sky and purple palettes in `web/src/index.css` with the Cobalt light tokens listed in `FRONTEND_DESIGN_TOKENS.md`. Allowed files: `web/src/index.css`. Acceptance: no `--hearth-teal-*` or `--hearth-ember*` variable remains in `index.css` (except the old names kept as aliases pointing to new values, if needed by unchanged components; see E1.1.3).
- **E1.1.2** Add the dark token block from the home design under `[data-theme="dark"]` in `index.css`. Allowed files: `web/src/index.css`. Acceptance: the dark values equal the design values exactly (checked by a test that parses the design file).
- **E1.1.3** Compatibility aliases. Components that still use the old variable names keep working: each old name is mapped to the new token that it means. Allowed files: `web/src/index.css`. Acceptance: `npm run build` passes and no component changes.

**E1.2 Tailwind and fonts**
- **E1.2.1** `web/tailwind.config.js`: replace the `primary` purple scale and the `dark` slate scale with references to the new tokens. Add `display`, `body` and `mono` font families. Allowed files: `web/tailwind.config.js`. Acceptance: `grep -c "#a855f7\|#0f172a"` returns 0 in `tailwind.config.js`.
- **E1.2.2** `web/index.html`: add the three Google Font families (Bricolage Grotesque 500-700, IBM Plex Sans 400-500, JetBrains Mono 400-500) with the same `display=swap`. Keep the existing favicon and icon links. Allowed files: `web/index.html`. Acceptance: the font request appears in the built HTML and the fonts load in the browser.

**E1.3 Visual test harness**
- **E1.3.1** Add Playwright as a dev dependency with `npm run e2e:visual`. Owner decision D1 is APPROVED (2026-12-11, section 5). Allowed files: `web/package.json`, `web/package-lock.json`, `web/playwright.config.ts`, `web/e2e/visual/**`. Acceptance: the command runs and produces a report even when no screen is compared yet.
- **E1.3.2** Design renderer. A test helper renders each design HTML file in the same browser, at the same viewport, with the same fixture data and frozen animation, and saves the image in memory (no binary baselines are committed). Allowed files: `web/e2e/visual/**`. Acceptance: the helper renders both designs without page errors.

### E2: Login page to match the design (branch `E2/login-page`)

Goal: the login screen is the same as `design/hearth-login-v10_2_1.html` at all three viewports, and sign-in works as before.

**E2.1 Layout and copy**
- **E2.1.1** Rebuild the `LoginScreen` markup in `web/src/App.tsx` to the design structure: top bar with the brand (see D4), hero heading and lead, the TV remote hint, the sign-in panel with the Family / Guest tray, the hint line, the eight or six code cells, the keypad (1-9, Clear, 0, Delete), the Sign in key, the status line, the progress meter, the help line and the two-line footer. Allowed files: `web/src/App.tsx` (login section only), new `web/src/components/login/**`. Acceptance: the visual test for login passes at all three viewports.
- **E2.1.2** Copy. Use the design text exactly. Acceptance: the copy test passes.
- **E2.1.3** The panel's cut-corner shape and the press-down keys use the same CSS as the design (`corner-shape` with a fallback). Acceptance: visual test passes.

**E2.2 Behaviour (no change to the contract)**
- **E2.2.1** Keys act on press (pointerdown), so a tap responds at once. Keyboard and remote Enter still work. Mode switch, cell entry and clear behave as the design. Acceptance: unit tests for single tap, double-click safety, and clear.
- **E2.2.2** Keep the sign-in contract. `POST /api/auth/verify-code` with `{code}`; guest `POST /api/auth/guest/login` with `{pin}`; tokens stored under the existing keys; `X-Device-Id` header; `429` cooldown using `Retry-After`; deep link `?code=` signs in once and clears the query. Acceptance: existing API tests pass; a new test covers the cooldown countdown.
- **E2.2.3** Remote and keyboard navigation (arrow keys, Enter, Back keys 10009, 461, Escape). Acceptance: the TV navigation test from the design passes (up from the first digit reaches the mode switch in one step).

**E2.3 Background**
- **E2.3.1** Port the design's background (D3, approved, required). Desktop: the full-screen fixed canvas with the faint ASCII field, event lanes and pulse ring, with the paper wash. Phone: the full-page field plus the two ticker strips under the header and above the footer, as in v10_2. Acceptance: the canvas renders on desktop and phone with no console errors.
- **E2.3.2** Reduced motion. If the user prefers reduced motion, the background draws one still frame and nothing moves. Acceptance: a test with reduced motion enabled checks that no animation frame is scheduled.
- **E2.3.3** Phone performance. The phone path uses pre-drawn rows (no per-frame text drawing) as in the design. Acceptance: tap-to-response under a 4x CPU slowdown is under 150 ms (median over six taps).

### E3: Home page to match the design (branch `E3/home-page`)

Goal: the home screen matches `design/hearth-home-v6.html` (v5 amended for D7 by E3.0.0) at all three viewports, for admin and guest, with all current features kept.

**E3.0 Fixtures and tests**
- **E3.0.0** Design amendment for D7 (approved). Create `design/hearth-home-v6.html` as a copy of `hearth-home-v5.html` with one change: the Thumbnails switch is shown for guests too, in the same places as for admins (header on PC and TV; More sheet on phone, where a guest More sheet holds only the Thumbnails switch). `hearth-home-v5.html` is kept unchanged for history. Allowed files: `design/hearth-home-v6.html`. Acceptance: the owner reviews the v6 render at three viewports, for admin and for guest, and approves it in the PR. E3 coding does not start before that approval. Note: this is the first E3 sub-task, so it is done on the `E3/home-page` branch.
- **E3.0.1** A fixed fixture: 14 files with generic titles, mixed heights (480p to 2160p), watched and unwatched states (the "May not play" badge was removed by owner request, 2026-12-12), and a continue-watching item. No real film or actor names. Acceptance: fixture is used by both the design renderer and the React app in tests.
- **E3.0.2** Visual tests for admin and guest at all three viewports, including the Thumbnails switch for both (D7). Acceptance: tests exist and fail before E3 work (red), then pass at the end.

**E3.1 Header**
- **E3.1.1** Brand, live devices indicator (`N of M streams`), role pill (Family for admin, Guest for guest), theme toggle, sign-out icon button. Acceptance: visual test passes.
- **E3.1.2** Admin-only controls (Manage, Refresh, Add, Delete, Add sheet) are created only for admins, never hidden with CSS. The Thumbnails switch is created for every role (D7). Phone: admin actions and the Thumbnails switch live in the More sheet, which guests also see, holding only the switch. Acceptance: a guest DOM test finds no Manage, Refresh, Add or Delete control, and finds the Thumbnails switch.

**E3.2 Sections**
- **E3.2.1** Continue watching: the rail at all sizes, progress bar, "N min left" text, prev and next buttons on PC and TV. Acceptance: visual test.
- **E3.2.2** All videos: 2-column grid on phone, `auto-fill` grid on PC, horizontal rail on TV. Search field (sticky on phone), chips All / Unwatched / Watched with counts, sort button (Newest). Acceptance: visual test; filter test.
- **E3.2.3** Card: real thumbnail fetched with the session token (blob URL, lazy), generated artwork as the fallback, watched badge, duration badge (the risky "May not play" badge was removed by owner request, 2026-12-12), mono meta line. Acceptance: test that a thumbnail request sends `Authorization`; test that the fallback shows when the request fails.
- **E3.2.4** Thumbnails switch (D5 and D7, approved). A switch labelled "Thumbnails", for admins and guests alike, placed as in the approved home design: the header on PC and TV, and the More sheet on phone. Setting stored per browser in `hearth_thumbs` (`on` default, `off`). Changing it re-renders the cards at once, with no reload. When off, no thumbnail requests are made and the generated artwork is shown. The switch has `role="switch"` and `aria-checked`, and keeps the focus ring. Acceptance: (a) switch on: thumbnails are requested; (b) switch off: zero thumbnail requests; (c) the state survives a reload; (d) a guest sees the switch and it works the same as for an admin.

**E3.3 Actions**
- **E3.3.1** Manage mode: select several cards, batch delete with one confirmation (`POST /api/files/batch-delete`); the same endpoint handles single-card delete so both paths share a result contract. Confirmation dialog focuses Cancel first and stays open with retry guidance on failure. The `DELETE /api/files/{id}` route remains available for compatibility.
- **E3.3.2** Add sheet (right side on PC and TV, bottom on phone) with the bot username from `GET /api/auth/bot/info`. Acceptance: visual test; Escape closes and returns focus.
- **E3.3.3** Refresh and sign-out (`POST /api/auth/logout`, then to the sign-in page). Acceptance: tests.

**E3.4 States**
- **E3.4.1** Loading skeleton with the card shapes. Empty library copy (admin and guest). Error panel with "Try again". No-results panel with "Clear". Acceptance: visual tests for each state.
- **E3.4.2** Pagination: 24 per page; "Load more" button; on TV, reaching the last cards loads the next page. Acceptance: test.

**E3.5 Navigation and background**
- **E3.5.1** Spatial arrow navigation across rails and grids, with the continue rail's down arrow going to the first All-videos card. Focus rings as the design. Acceptance: TV test.
- **E3.5.2** Background: static blobs (no animation), with the anchor-hue fix from the home design. Acceptance: the blob elements have no animation.
- **E3.1.3** In-app logo (D4, approved, required): replace the inline gradient SVG in the home header and the login header with the design's flame mark in the Cobalt accent. Allowed files: the two header components only. Acceptance: visual tests pass at all three viewports.
- **E3.5.3** Dark theme toggle and persistence (`hearth_theme`). Acceptance: test that the chosen theme survives reload.
- **E3.5.4** Live devices poll every 20 seconds, paused while the tab is hidden; the indicator hides if the endpoint returns 404 or 405. Acceptance: test.

### E4: Media player colours only (branch `E4/player-colours`)

Goal: the player's colours and themes match the new website. Nothing else changes.

**Prerequisite (met):** owner authorization for exception #6 is recorded in `HANDOFF.md` as authorized on 2026-12-11 (section 5, D2). Start only after E3 is merged.

- **E4.1.1** Map the player's teal and ember colour strings (28 references in `MediaPlayer.tsx`) to the Cobalt tokens. Only class strings and style colour values may change. Allowed files: `web/src/components/MediaPlayer.tsx`. Acceptance: a diff check proves that only colour strings changed (no identifiers, no logic, no imports, no exports).
- **E4.1.2** Dark variant of the player chrome follows the site's dark theme. Acceptance: visual check of the control bar in both themes.
- **E4.1.3** No behaviour change. Acceptance: all existing player tests pass unchanged; the exports `TelegramFile`, `formatDuration`, `useUpdateProgress`, `useFile`, `api` and `useAppStore` imports are unchanged; `hearth_player_prefs` and `hearth_device_id` are unchanged.
- **E4.2.1** Add the player design file to `design/` as the colour reference (D6, approved). Allowed files: `design/hearth-player.html`. Acceptance: file exists and is the reviewed version.

### E5: Final verification and handover (branch `E5/final-verify`)

- **E5.1.1** Full visual suite at three viewports for login, home (admin and guest) and the player chrome. Acceptance: all pass.
- **E5.1.2** Full gates from section 3 on the branch. Acceptance: all pass.
- **E5.1.3** Preview check on the Cloudflare branch preview (`frontend-production.teleplay.pages.dev`). Acceptance: owner review.
- **E5.1.4** Progress and handoff docs updated to "complete". Acceptance: the progress file shows every task checked with its PR link.

## 5. Decisions and authorizations

Status as of 2026-12-11, approved by the owner. Each approval is final for this plan.

| ID | Decision | Approved outcome | Status |
|---|---|---|---|
| D1 | Playwright as a dev dependency for visual tests (E1.3.1) | Yes. Headless, no binary baselines in git. | APPROVED 2026-12-11 |
| D2 | Colour-only change to `MediaPlayer.tsx` (task E4) | Yes. Teal player theme moves to the Cobalt blue family. Colour strings only; the diff gate in E4.1.1 stays in force. Recorded in `HANDOFF.md` as exception #6 (authorized line appended). | APPROVED 2026-12-11 |
| D3 | Keep the login background animation (E2.3) | Yes, required. Reduced motion still turns it off. | APPROVED 2026-12-11 |
| D4 | In-app logo (E2.1.1, E3.1.1, E3.1.3) | Yes, required. The header uses the design's inline flame mark in the Cobalt accent, on login and home. `web/public/logo.png` and `favicon.ico` stay as the favicon and app icon. | APPROVED 2026-12-11 |
| D5 | Thumbnails on by default, with a manual on and off switch (E3.2.4) | Yes. Default on. The switch is placed where the approved home design has it: the admin header (next to Manage) and the phone More sheet. Persisted per browser in `hearth_thumbs`. Guests always see the default (on); they have no switch, as in the design. | APPROVED 2026-12-11 |
| D6 | Add `hearth-player.html` to `design/` as the player colour reference (E4.2.1) | Yes. The file is added on the E4 branch, as task E4.2.1, so the design is reviewed with the colour change it supports. | APPROVED 2026-12-11 |
| D7 | Guests also get the thumbnails switch (E3.1.2, E3.2.4, E3.0.2) | Yes, approved 2026-12-11. The switch is available to guests and admins alike, with the same behaviour and the same `hearth_thumbs` setting per browser. This is a change to the approved home design, so the design is amended first (task E3.0.0) and the owner approves that amendment before any E3 code. | APPROVED 2026-12-11 |

D7 resolved: guests also control thumbnails (section 5). Recorded as APPROVED 2026-12-11.

## 6. New browser storage keys (only these are added)

- `hearth_theme`: `light` or `dark`. Default: dark (owner decision 2026-12-17).
- `hearth_thumbs`: `on` or `off`. Default: on.

No other storage keys are added or renamed.

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Tailwind class overrides break layouts when tokens change | E1 changes tokens only, then E2 and E3 remap classes per screen, each with a visual test. |
| Pixel tolerance hides real differences | Copy test and tap-target test are separate from the pixel test. |
| Background animation slows phones | E2.3.3 performance gate; design's pre-drawn rows and static home blobs. |
| The frozen player changes by accident | E4.1.1 diff gate; the frozen-file rule stays in force for E0 to E3. |
| Contract drift | E2.2.2 and E3 tests run against the same API fixtures used by the backend tests. |
| Cloudflare preview differs from live | Final check (E5.1.3) on the preview, then the owner decides on the merge to `main`. |

## 8. Rollback

Every sub-task is one commit. A failed task is rolled back with `git revert` of its commits on the E-branch, before its PR is merged. After merge, `git revert` of the PR's merge commit on `frontend-production`.

## 9. Out of scope

- Any backend, database, API or deploy change.
- Any change to `main` (owner only).
- New features not in the designs.
- Changing the animation of the player.

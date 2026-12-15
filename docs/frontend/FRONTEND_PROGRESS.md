# Frontend update progress

Single source of truth for the E-plan. Update this file in the SAME branch as the work, in the same commit as the sub-task it records.
Plan: `docs/frontend/FRONTEND_UPDATE_PLAN.md`. Agent rules: `docs/frontend/FRONTEND_AGENT_RUNBOOK.md`.

Base: `frontend-production` (head `6a12120` at planning time). `main` is not part of this tracker.

## Status summary

| Group | Branch | Status | PR |
|---|---|---|---|
| Planning | `docs-frontend-update-plan` | in review | (this PR) |
| E1 Tokens, fonts, visual harness | `E1/tokens-fonts` | merged (PR #57) | #57 |
| E2 Login page | `E2/login-page` | merged (PR #58) | #58 |
| E3 Home page | `E3/home-page` | complete: whole-screen check passes at tv, laptop and phone (admin and guest); under review | PR #59 |
| E4 Player colours | `E4/player-colours` | authorized (D2); starts after E3 is merged | |
| E5 Final verification | `E5/final-verify` | not started | |
| W-plan end to end (backend contract, frontend, designs, player, launch) | `docs/end-to-end-plan` | planning, in review | (this PR) |

## Decisions

- [x] D1 Playwright dev dependency (approved 2026-12-11)
- [x] D2 Owner exception #6 for `MediaPlayer.tsx` colour-only change (approved 2026-12-11; authorized line in `HANDOFF.md`)
- [x] D3 Keep login background animation (approved 2026-12-11, required)
- [x] D4 In-app logo: the design's inline flame mark (approved 2026-12-11, required)
- [x] D5 Thumbnails on by default with a manual switch in the admin header and the More sheet (approved 2026-12-11)
- [x] D6 `hearth-player.html` added to `design/` on the E4 branch (approved 2026-12-11)
- [x] D7 Guests also get the Thumbnails switch (approved 2026-12-11; design amended by E3.0.0)

## E1: Design tokens, fonts and visual test harness (`E1/tokens-fonts`)

- [ ] E1.1.1 Replace teal, ember, rose, sky and purple palettes with Cobalt light tokens in `web/src/index.css`
- [ ] E1.1.2 Dark token block from the home design under `[data-theme="dark"]`
- [ ] E1.1.3 Compatibility aliases for unchanged components
- [ ] E1.2.1 `tailwind.config.js`: token references and display, body, mono font families
- [ ] E1.2.2 `index.html`: three Google Font families
- [ ] E1.3.1 Playwright dev dependency and `npm run e2e:visual` (needs D1)
- [ ] E1.3.2 Design renderer helper (no binary baselines committed)
- [x] E1 PR opened into `frontend-production` (PR #57)
- [x] E1 merged by owner (PR #57). Per-sub-task ticks were not recorded during E1; the merged PR is the evidence.

## E2: Login page (`E2/login-page`)

- [x] E2.1.1 Rebuild `LoginScreen` markup to the design structure (commit d68c670; visual test 0 differing pixels at tv, laptop, phone)
- [x] E2.1.2 Copy matches the design exactly (copy test, 7 strings; the copy is read from the design file)
- [x] E2.1.3 Cut-corner panel and press-down keys match the design (covered by the pixel test)
- [x] E2.2.1 Press-on-pointerdown keys; single tap; clear (behaviour tests: one press one digit, Clear, phone key heights 44px)
- [x] E2.2.2 Sign-in contract unchanged (endpoints, body keys, 429 cooldown, `?code=` deep link: behaviour tests; the logic is copied verbatim from the previous screen)
- [x] E2.2.3 Remote and keyboard navigation (arrows, Enter, Backspace, Back keys 10009 and 461, arrow up to the mode switch)
- [x] E2.3.1 Background port: desktop canvas and phone strips (commit 4b4db5c; the design scene code, unchanged apart from its DOM bindings)
- [x] E2.3.2 Reduced motion draws one still frame (canvas identical across frames 700 ms apart)
- [x] E2.3.3 Phone tap response under 4x CPU slowdown is under 150 ms (median 5.8 ms, measured in the page)
- [x] E2 PR opened into `frontend-production` (PR #58)
- [x] E2 merged by owner (PR #58)

## E3: Home page (`E3/home-page`)

- [x] E3.0.0 Design amendment for D7: `design/hearth-home-v6.html` (v5 copy with the guest switch). Render ready; waiting for owner approval before E3 code (the plan's gate).
- [x] E3.0.1 Fixed 14-file fixture (generic titles)
- [x] E3.0.2 Visual tests for admin and guest at three viewports, including the switch for both roles (red before the work)
- [x] E3.1.1 Header: brand, live devices, role pill, theme toggle, sign-out
- [x] E3.1.2 Admin-only controls created only for admins; the Thumbnails switch for every role; phone "More" sheet for both roles
- [x] E3.2.1 Continue watching rail at all sizes
- [x] E3.2.2 All videos: phone grid, PC grid, TV rail; search; filter chips with counts; sort
- [x] E3.2.3 Card: real thumbnail with session token; fallback art; badges; mono meta
- [x] E3.2.4 Thumbnails switch for admins and guests, in the header and the More sheet (`hearth_thumbs`, default on, four acceptance tests)
- [x] E3.3.1 Manage mode; single and batch delete; confirmation focuses Cancel
- [x] E3.3.2 Add sheet with bot username; Escape closes and returns focus
- [x] E3.3.3 Refresh and sign-out
- [x] E3.4.1 Loading, empty (admin and guest), error and no-results states
- [x] E3.4.2 Pagination: 24 per page, Load more, TV end-of-rail load
- [x] E3.5.1 Spatial arrow navigation across rails and grids
- [x] E3.1.3 In-app logo: the design's flame mark in the login and home headers (D4)
- [x] E3.5.2 Static background blobs with the anchor-hue fix
- [x] E3.5.3 Dark theme toggle persisted in `hearth_theme`
- [x] E3.5.4 Live devices poll every 20 s; hides on 404 or 405
- [x] E3 PR opened into `frontend-production`
- [x] E3 merged by owner

## E4: Player colours only (`E4/player-colours`)

- [x] E4.0 Owner exception #6 authorized and recorded in `HANDOFF.md` (D2)
- [ ] E4.1.1 Colour strings in `MediaPlayer.tsx` mapped to Cobalt tokens; diff gate passes
- [ ] E4.1.2 Player chrome follows light and dark themes
- [ ] E4.1.3 No behaviour change; existing player tests pass unchanged; exports and storage keys unchanged
- [ ] E4.2.1 `design/hearth-player.html` added to `design/` (D6)
- [ ] E4 PR opened into `frontend-production`
- [ ] E4 merged by owner and `MediaPlayer.tsx` re-frozen

## E5: Final verification and handover (`E5/final-verify`)

- [ ] E5.1.1 Full visual suite at three viewports (login, home admin and guest, player chrome)
- [ ] E5.1.2 Full gates from plan section 3
- [ ] E5.1.3 Preview check on `frontend-production.teleplay.pages.dev`
- [ ] E5.1.4 Progress and handoff docs marked complete
- [ ] E5 PR opened into `frontend-production`
- [ ] E5 merged by owner

## W decisions (from END_TO_END_PLAN.md section 2)

Each line copies the status from the plan table. Update both files in the same commit.

- [ ] W-D1 Amend the HANDOFF scope lock for home features already built and approved: server search, Manage with batch de (OPEN)
- [ ] W-D2 Quality "Auto" and "Original" when there is no transcoding (OPEN)
- [ ] W-D3 Audio tracks and subtitles data (OPEN)
- [ ] W-D4 Home background: animated as in design v2 (replaces static blobs in E3 (OPEN (confirm))
- [ ] W-D5 Remove the Continue watching rail (design v2 has none; matches H-plan D10) (OPEN)
- [ ] W-D6 Canonical colour tokens for login, home and player (OPEN)
- [x] W-D7 Playback error card ("Try again" / "Close") and centre loader for sign-in and session transitions (APPROVED (2026-12-15))
- [ ] W-D8 Mask typed PIN and code digits on the login screen (H-plan D8) (OPEN)
- [ ] W-D9 Footer wording (H-plan D11) (OPEN)
- [ ] W-D10 One shared delete dialog for single and batch delete (H-plan D12) (OPEN)
- [ ] W-D11 Watched and unwatched filter over the whole library (OPEN)
- [ ] W-D12 Minimum browsers and TV firmware for launch (designs use `oklch`, `color-mix`, `:has`, `backdrop-filter`) (OPEN)
- [ ] W-D13 Final name ("Hearth Play") and what happens to `teleplay (OPEN)
- [x] W-D14 PR #60 (H-plan, docs only, based on the old head): close as superseded (APPROVED (PR #60 closed))
- [ ] W-D15 Backend changes allowed in W3: tests-only and scripts (`backend/tests/`, `backend/scripts/`), and the W-D11 fi (OPEN)
- [x] W-D16 Login background ticker chips use real actor and film names (for example "Prabhas films", "Allu Arjun films") (APPROVED (keep as designed, 2026-12-15))
- [ ] W-D17 Player speeds and crop set (PARTLY APPROVED: speeds keep 10 (2026-12-15); crop set OPEN)
- [ ] W-D18 Phone player lock and design-only parts (PARTLY APPROVED: click to unlock (2026-12-15); preview tools and other gestures OPEN)

## Open questions for the owner (2026-12-15)

Answer these in the PR review or in chat. Each has the agent's recommendation. Nothing in this list is decided by the agent.

Q1. **Crop set (W-D17).** The design has four picture-size options: Fill screen, 16:9, 4:3, Original. React has a crop button (key `c`) with its own options. Which set should the player use? Recommendation: the design's four.
Q2. **Design-only parts (W-D18).** Do not ship the home "Preview tools" panel, the palette sheet on the player page, or the state labels? Recommendation: do not ship.
Q3. **Other player gestures (W-D18).** Keep React's current seek and brightness/volume behaviour, or change to the design's (+10 counter, steps of 5, double-tap seek)? Recommendation: keep React's (device-verified) unless you want the design's.
Q4. **Still open from the first plan.** Answer when you can: W-D1 (amend scope lock for search, batch delete, Thumbnails, theme; rec: amend), W-D2 (Auto and Original without transcoding; rec: both labels, same stored file), W-D3 (audio and subtitles; rec: ship hidden now), W-D4 (animated background; rec: yes), W-D5 (remove Continue watching; rec: yes), W-D6 (canonical colour tokens; rec: home v2 palette), W-D8 (mask PIN digits; rec: yes), W-D9 (footer wording; needs your text), W-D10 (one delete dialog; rec: yes), W-D11 (watched filter; rec: backend filter), W-D12 (minimum TV firmware and browsers; needs your device list), W-D13 (final name and what happens to teleplay.pages.dev; rec: redirect, then retire), W-D15 (backend test-only changes; rec: yes).

## W1: Decisions and governance

- [ ] W1.1.1 Owner decisions recorded
- [ ] W1.1.2 Scope-lock amendment recorded
- [ ] W1.2.1 Baseline recorded
- [x] W1.3.1 PR #60 handled
- [ ] W1.4.1 Canonical token source chosen
- [ ] W1.5.1 Owner exception #7 recorded

## W2: Contract alignment, frontend side

- [ ] W2.1.1 Paging sends `offset` and `limit`
- [ ] W2.1.2 Load more ends at the total
- [ ] W2.1.3 Search and type filter run on the server
- [ ] W2.2.1 Thumbnails use the payload's `thumbnail_url`
- [ ] W2.2.2 Thumbnail failures are quiet
- [ ] W2.3.1 Batch delete reads the 207 body
- [ ] W2.3.2 Single delete path checked
- [ ] W2.4.1 Playback start types match the backend
- [ ] W2.5.1 Bot info reads `username` only
- [ ] W2.6.1 Contract test reads the shared fixtures

## W3: Backend integration

- [ ] W3.1.1 Export the contract fixtures from the real models
- [ ] W3.1.2 Drift check in backend tests
- [ ] W3.2.1 Generated TypeScript types from OpenAPI
- [ ] W3.3.1 Audio and subtitle data design
- [ ] W3.3.2 Audio and subtitle fields on files
- [ ] W3.3.3 `.srt` sidecar via the bot
- [ ] W3.4.1 Batch delete 207 is in the contract
- [ ] W3.5.1 Paging regression test
- [ ] W3.6.1 Remove the legacy `FileUpdate` model

## W4: Frontend cleanup

- [ ] W4.1.1 Remove `LiveDevicesChip` if unused
- [ ] W4.1.2 Remove the `Folder` type and `folder_id` from non-player code
- [ ] W4.1.3 Find unused code with the compiler
- [ ] W4.2.1 Remove unused URL helpers in `api.ts`
- [ ] W4.3.1 Unused CSS report
- [ ] W4.4.1 Images and icons

## W5: Home screen to design v2

- [ ] W5.1.1 Canonical tokens applied to the home screen
- [ ] W5.2.1 Remove the Continue watching rail
- [ ] W5.3.1 Animated background as design v2
- [ ] W5.4.1 Corner loader
- [ ] W5.4.2 Centre loader for site open and PIN-to-home
- [ ] W5.5.1 One delete dialog
- [ ] W5.6.1 Footer wording
- [ ] W5.7.1 Visual match to design v2

## W6: Login page

- [ ] W6.1.1 Canonical tokens applied to login
- [ ] W6.2.1 Centre loader on sign-in success
- [ ] W6.3.1 Mask typed digits
- [ ] W6.4.1 Sign-in contract unchanged
- [ ] W6.5.1 Login visual and copy match

## W7: Media player

- [ ] W7.1.1 Remove the prepare-renditions UI and the `renditions` read
- [ ] W7.1.2 Quality list is Auto
- [ ] W7.2.1 Audio section shows only with several tracks
- [ ] W7.2.2 Subtitles show only when present, default Off
- [ ] W7.3.1 Playback error card per design
- [ ] W7.4.1 Stop reading `file.stream_url`
- [ ] W7.5.2 Phone lock: click to unlock
- [ ] W7.5.1 Colours to the canonical tokens
- [ ] W7.6.1 Tests for player behaviour
- [ ] W7.7.1 Re-freeze and record

## W8: Rebrand and domain move

- [ ] W8.1.1 User-visible name
- [ ] W8.2.1 Build-time API URL for the new origin
- [ ] W8.3.1 Backend origin settings
- [ ] W8.3.2 Cloudflare Pages project and domain
- [ ] W8.4.1 CORS check on both origins
- [ ] W8.5.1 Old origin

## W9: Verification (on every branch, then the whole product)

- [ ] W9.1.1 Full gates on each PR head
- [ ] W9.2.1 Visual suite for login, home (admin and guest) and player chrome
- [ ] W9.3.1 Live smoke on staging
- [ ] W9.4.1 Device matrix
- [ ] W9.5.1 Performance and bandwidth
- [ ] W9.6.1 Boundary check on every PR

## W10: Launch and after launch

- [ ] W10.1.1 Final preview check
- [ ] W10.1.2 Merge to `main`
- [ ] W10.2.1 Rollback plan written and rehearsed
- [ ] W10.3.1 Seven-day watch after launch
- [ ] W10.3.2 Docs closed

## Log

- 2026-12-11: planning branch `docs-frontend-update-plan` created from `frontend-production` (`6a12120`). Plan, progress, runbook and token mapping written. No code changed.
- 2026-12-11: owner approved D1 to D6. Plan updated (section 5 statuses, E1.3.1, E2.3, E3.1.3, E3.2.4, E4 prerequisite). E4 authorized as exception #6, to start after E3. No implementation started.
- 2026-12-11: owner approved D7 (guests also get the Thumbnails switch). Plan updated: D7 row, E3.0.0 design amendment (new `design/hearth-home-v6.html`), E3.0.2, E3.1.2, E3.2.4, E3 goal. No implementation started.
- 2026-12-12: E2 implemented in small commits (E2.3.1, E2.1.1, verification, E2.2 parts 1 to 3). Visual tolerance tightened to 0.01%. Full suite: 19 tv, 19 laptop, 21 phone passing; typecheck, lint, 88 unit tests and build pass. PR open; not merged.
- 2026-12-12: E3.0.0 done. `design/hearth-home-v6.html` is v5 with the guest Thumbnails switch in the header (laptop, TV) and in the More sheet (phone). Only the header and the More sheet differ. Rendered as a guest: header switch visible; More sheet shows only Thumbnails. Awaiting owner approval before E3.0.1 onwards.
- 2026-12-13: E3 complete on `E3/home-page` (PR #59). Whole-screen comparison with design/hearth-home-v6.html passes at tv, laptop and phone for admin and guest (tolerance 0.01%), on by default. Behaviour tests: manage mode (laptop and phone path), batch confirmation, Add sheet, states, Load more across pages, Thumbnails switch, theme switch, arrow navigation, header region. Branch review: 21 files; backend and deploy untouched; MediaPlayer.tsx changed only by the message removal (six lines). Awaiting owner review and merge.
- 2026-12-15: end-to-end audit (`END_TO_END_AUDIT.md`) at `c20ee65`. Baselines: backend 230 tests, web 88 tests, typecheck, lint, build pass. Findings C1 to C10 (paging, thumbnails, batch-delete 207, prepare route, audio and subtitles, search scope, types). Two token systems found across designs. W-plan written (`END_TO_END_PLAN.md`, phases W1 to W10, 70 sub-tasks, decisions W-D1 to W-D15). No code changed.
- 2026-12-15: status corrected from the GitHub PR list. Merged: #55 (images; `files/` removed), #57 (E1), #58 (E2), #59 (E3), #61 (v2 designs). Open: #60 (superseded), #62 (W-plan). E1 and E2 rows were stale.

# Frontend update progress

Single source of truth for the E-plan. Update this file in the SAME branch as the work, in the same commit as the sub-task it records.
Plan: `docs/frontend/FRONTEND_UPDATE_PLAN.md`. Agent rules: `docs/frontend/FRONTEND_AGENT_RUNBOOK.md`.

Base: `frontend-production` (head `6a12120` at planning time). `main` is not part of this tracker.

## Status summary

| Group | Branch | Status | PR |
|---|---|---|---|
| Planning | `docs-frontend-update-plan` | in review | (this PR) |
| E1 Tokens, fonts, visual harness | `E1/tokens-fonts` | not started | |
| E2 Login page | `E2/login-page` | not started | |
| E3 Home page | `E3/home-page` | complete: whole-screen check passes at tv, laptop and phone (admin and guest); under review | PR #59 |
| E4 Player colours | `E4/player-colours` | authorized (D2); starts after E3 is merged | |
| E5 Final verification | `E5/final-verify` | not started | |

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
- [ ] E1 PR opened into `frontend-production`
- [ ] E1 merged by owner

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
- [ ] E2 PR opened into `frontend-production`
- [ ] E2 merged by owner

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

## Log

- 2026-12-11: planning branch `docs-frontend-update-plan` created from `frontend-production` (`6a12120`). Plan, progress, runbook and token mapping written. No code changed.
- 2026-12-11: owner approved D1 to D6. Plan updated (section 5 statuses, E1.3.1, E2.3, E3.1.3, E3.2.4, E4 prerequisite). E4 authorized as exception #6, to start after E3. No implementation started.
- 2026-12-11: owner approved D7 (guests also get the Thumbnails switch). Plan updated: D7 row, E3.0.0 design amendment (new `design/hearth-home-v6.html`), E3.0.2, E3.1.2, E3.2.4, E3 goal. No implementation started.
- 2026-12-12: E2 implemented in small commits (E2.3.1, E2.1.1, verification, E2.2 parts 1 to 3). Visual tolerance tightened to 0.01%. Full suite: 19 tv, 19 laptop, 21 phone passing; typecheck, lint, 88 unit tests and build pass. PR open; not merged.
- 2026-12-12: E3.0.0 done. `design/hearth-home-v6.html` is v5 with the guest Thumbnails switch in the header (laptop, TV) and in the More sheet (phone). Only the header and the More sheet differ. Rendered as a guest: header switch visible; More sheet shows only Thumbnails. Awaiting owner approval before E3.0.1 onwards.
- 2026-12-13: E3 complete on `E3/home-page` (PR #59). Whole-screen comparison with design/hearth-home-v6.html passes at tv, laptop and phone for admin and guest (tolerance 0.01%), on by default. Behaviour tests: manage mode (laptop and phone path), batch confirmation, Add sheet, states, Load more across pages, Thumbnails switch, theme switch, arrow navigation, header region. Branch review: 21 files; backend and deploy untouched; MediaPlayer.tsx changed only by the message removal (six lines). Awaiting owner review and merge.

## Home corrections (H-plan): planned, not started

Plan: `docs/frontend/HOME_CORRECTIONS_PLAN.md`. Owner's reports so far: loading state (R1), delete dialog (R2), refresh (R3), manage and delete (R4), Thumbnails inside Manage (R5), footer (R6), remove Continue watching (R7). More items are added as the owner lists them (R8 onward).

- [ ] H0 Plan and decisions (this document; owner to approve D8 to D12)
- [ ] H1 Design amendment v7 (`design/hearth-home-v7.html`); owner approves the render
- [ ] H2 Loading state (R1)
- [ ] H3 Refresh with progress and result (R3)
- [ ] H4 One delete dialog for single and batch (R2)
- [ ] H5 Manage and delete; Thumbnails inside Manage (R4, R5)
- [ ] H6 Footer at the bottom, design layout (R6)
- [ ] H7 Remove Continue watching (R7)
- [ ] H8 Further items (R8 onward)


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
| W-plan end to end (backend, frontend, designs, player, migration, VPS, launch) | `docs/end-to-end-plan` | revision 2 (owner answers recorded), in review | (this PR) |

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

Each line copies the status from the plan table. Checked means APPROVED. Update both files in the same commit.

- [x] W-D1 Amend the HANDOFF scope lock for home features already built: server search, Manage with batch delete, Thumbnails switch, theme toggle, M... (APPROVED (2026-12-15))
- [x] W-D2 Quality list shows "Auto" (default) and "Original". Both play the stored file (no transcoding). (APPROVED (2026-12-15))
- [x] W-D3 Audio tracks and subtitles (APPROVED (build), subject to the feasibility gate W3.3.0 and the open decisions W-D21 to W-D23)
- [x] W-D4 Home background animated as in design v2 (reverses E3.5.2) (APPROVED (2026-12-15))
- [x] W-D5 Remove the Continue watching rail (APPROVED (2026-12-15))
- [x] W-D6 Canonical colour tokens for login, home and player (APPROVED (2026-12-15), option (a))
- [x] W-D7 Playback error card ("Try again" / "Close") and centre loader for sign-in and session transitions (APPROVED (2026-12-15))
- [x] W-D8 Mask typed PIN and code digits on the login screen (APPROVED (2026-12-15), option (a))
- [x] W-D9 Footer wording on the home screen (APPROVED (2026-12-15))
- [x] W-D10 One shared delete dialog for single and batch delete (APPROVED (2026-12-15), option (a))
- [x] W-D11 Watched, unwatched and in-progress filter over the whole library (APPROVED (2026-12-15), option (a))
- [x] W-D12 Minimum browsers and TV for launch (APPROVED (2026-12-15), TV version to be recorded in W9.4.1)
- [x] W-D13 Final display name ("Hearth Play" or "Hearth") and the fate of `teleplay.pages.dev` after cutover. Owner instruction on record: remove th... (APPROVED (2026-12-15): display name "Hearth" (not "Hearth Play"); `teleplay.pages.dev` kept about 7 days as rollback and transition, then removed; the old TelePlay setup is removed after validation.)
- [x] W-D14 PR #60 (H-plan) (APPROVED (done))
- [x] W-D15 Backend changes: tests and scripts, and the features in W3.3 and W3.6 (APPROVED (2026-12-15))
- [x] W-D16 Login background ticker labels (real actor and film names) (APPROVED (2026-12-15))
- [x] W-D17 Player speeds and picture-size set (APPROVED (2026-12-15))
- [x] W-D18 Player phone lock and other gestures (APPROVED (2026-12-15))
- [x] W-D19 Watched progress in All Videos (APPROVED (2026-12-15))
- [x] W-D20 Design-only parts (APPROVED (2026-12-15))
- [x] W-D21 Multiple audio tracks: how the chosen track reaches the viewer (APPROVED (2026-12-15): start with (c), list tracks and play the default track. The UI shows the options when there are several tracks. Spike W3.3.0 tests (a) and (b) on the VPS; if neither is reliable within the 512 MB budget, the spike report proposes the best practical alternative for owner approval.)
- [x] W-D22 Subtitles: which sources in the first release (APPROVED (2026-12-15): sidecar `.srt` and `.vtt` first. Users see subtitle options whenever a video has them; Off by default otherwise. Backend work needed for a good subtitle experience is approved. Embedded tracks only if the spike shows they fit and the owner agrees.)
- [x] W-D23 How a sidecar subtitle is linked to a video (APPROVED (2026-12-15): both methods. Reply-based association takes precedence over same-base-filename matching.)
- [x] W-D24 Cloudflare account and production branch (APPROVED (2026-12-15))
- [x] W-D25 Release tag for the V2 VPS release (APPROVED (2026-12-15): release candidate tag `deploy-hearth-v2-rc`. Final production tag created later, after validation and deployment succeed.)
- [ ] W-D26 Old-TV CSS compatibility (OPEN (not blocking development; decided after the W9.4.1 measurement))
- [x] W-D27 Migration method (APPROVED (2026-12-15))
- [x] W-D28 Spike samples and thresholds (APPROVED (2026-12-15))
- [x] W-D29 Audio when switching is not approved (APPROVED (2026-12-15))
- [x] W-D30 Test environment (APPROVED (2026-12-15))
- [x] W-D31 Security headers (APPROVED (2026-12-15))
- [x] W-D32 Package name (APPROVED (2026-12-15))

## Open questions (revision 4)

None block the start of work. Answers received 2026-12-15 are recorded above as APPROVED.

Deferred, not blocking:
- **Samsung TV model and Tizen version (W-D12).** Not in the project docs. Recorded at the first device test (W9.4.1).
- **Old-TV CSS (W-D26).** Decided by the measurement on the owner's TV in W9.4.1.
## W1: Decisions and governance
- [x] W1.1.1 Owner decisions recorded
- [x] W1.1.2 Scope-lock amendment recorded (W-D1)
- [x] W1.2.1 Baseline recorded
- [x] W1.3.1 PR #60 handled (W-D14)
- [x] W1.4.1 Canonical token source chosen (W-D6)
- [x] W1.5.1 Owner exception #7 recorded (before W7; sub-scopes a to j, text corrected)

## W2: Contract alignment, frontend side
- [x] W2.1.1 Paging sends `offset` and `limit` (fixes C1) (PR #66/#67 merged)
- [x] W2.1.2 Load more ends at the total (fixes C1) (logic tests; component tests deferred to W9 (owner decision 2))
- [x] W2.1.3 Search runs on the server (fixes C6, part 1) (PR #68/#73)
- [x] W2.1.4 Watched filter runs on the server (fixes C6, part 2; W-D11) (PR #69)
- [x] W2.2.1 Thumbnails use the payload's `thumbnail_url` (fixes C2) (PR #73)
- [x] W2.2.2 Thumbnail failures are quiet (PR #73 useThumbnail tests)
- [x] W2.3.1 Batch delete reads the 207 body (fixes C3) (hook-level tests; component tests deferred to W9 (owner decision 2))
- [x] W2.3.2 Single delete path checked (batch route kept for single delete (owner decision 3))
- [x] W2.4.1 Playback start types match the backend (C8) (PR #73)
- [x] W2.5.1 Bot info reads `username` only (C7) (PR #73)
- [x] W2.6.1 Contract test reads the shared fixtures (PR #73)

## W3: Backend integration
- [x] W3.1.1 Export the contract fixtures from the real models (W-D15) (PR #74 gap branch)
- [x] W3.1.2 Drift check in backend tests (W-D15) (PR #74)
- [ ] W3.2.1 Generated TypeScript types from OpenAPI (optional)
- [x] W3.3.0 Feasibility spike: probing, Range streaming, startup latency and playback (decisions W-D21, W-D22, W-D28) (spike report merged in PR #70; VPS, TV and staging VERIFY items still open (owner-run))
- [x] W3.3.1 Audio and subtitle design (decision record) (design recorded in BACKEND_V2_SPEC section 3)
- [x] W3.3.2 Schema: audio and subtitle storage (owner approved the column list, 2026-12-15) (branch W3/audio-subtitles-build, commit 271fe3f)
- [x] W3.3.3 Probe at upload and a backfill script (branch W3/audio-subtitles-build, commit 8a1cbe6)
- [x] W3.3.4 Sidecar subtitles via the bot (W-D22 sidecar part, W-D23 link rule) (branch W3/audio-subtitles-build, commit 2f60363)
- [x] W3.3.5 Subtitle endpoint and audio choice (W-D21) (branch W3/audio-subtitles-build, commit dd71d68)
- [ ] W3.3.6 Embedded subtitles (only if W-D22 = a). NOT IN THIS RELEASE: W-D22 = a is not approved
- [x] W3.4.1 Batch delete 207 is in the contract (PR #67/#68)
- [x] W3.5.1 Paging regression test (guards C1) (PR #68)
- [x] W3.6.1 Watched filter on the server (W-D11) (PR #68/#69)
- [x] W3.6.2 Library counts endpoint (W-D11) (PR #68)
- [ ] W3.7.1 Remove the legacy `FileUpdate` model (optional, needs approval)

## W4: Frontend cleanup
- [x] W4.1.1 Remove `LiveDevicesChip` if unused (kept by owner decision 5; header integration is future work)
- [x] W4.1.2 Remove the `Folder` type and `folder_id` from non-player code (PR #72)
- [x] W4.1.3 Find unused code with the compiler (PR #72)
- [x] W4.2.1 Remove unused URL helpers in `api.ts` (nothing to remove; helpers used internally)
- [x] W4.3.1 Unused CSS report (report only) (report only, PR #72 (W4_CLEANUP_REPORT.md))
- [x] W4.4.1 Images and icons (done in PR #55; verify only)

## W5: Home screen to design v2
Gate exceptions recorded 2026-12-16 (W5 starts only with these):
- W3.3.6 embedded subtitles: deferred past the first release (W-D22: embedded only if the spike fits and the owner agrees; not requested).
- W3.7.1 `FileUpdate` removal: optional, not approved; left in place.
- W4.1.1 header live-devices chip: component kept (owner decision 5). Header integration deferred to a later header task, so the header does not show live devices in this release.
- Canonical home palette = `design/hearth-home-v2.html` (in the repo). `hearth-home-v6.html` is cited in code comments but is not in the repo; the guest Thumbnails switch in v6 is not used as a source.

- [~] W5.1.1 Canonical tokens applied to the home screen (W-D6). Applied as a `.hb-home` scoped block in `index.css` (light and dark), values copied from the design. Drift test: `web/e2e/visual/home-tokens.spec.ts`. The computed-colour check at the home root is still open and moves to W5.7.1 (visual suite).
- [x] W5.2.1 Remove the Continue watching rail (W-D5). Commit ea5da4d. Source test in `web/src/lib/__tests__/homeW5.test.ts`.
- [x] W5.2.2 Progress indicators in All Videos and resume from the card (W-D19). Commit cf9dd31. Decision: the design's card-body progress row (label, percentage, bar) on every card, not the plan's thumbnail bar. The design is the source of truth (W5.7.1).
- [x] W5.3.1 Animated background as design v2 (W-D4). Commit f7d3bb0. Three drifting fields, dot grid and grain from the design `.bg`; reduced motion stops them. Note: the `home.css` header says it is generated from v6 by `web/scripts/scope-design-css.py`; that source is not in the repo, so this block is hand-edited to match v2.
- [x] W5.4.1 Corner loader (per design v2). Commit 02fc885 (with W5.4.2). Timings follow the design (180 ms, 1.4 s messages, 1.6 s bar, 520 ms minimum). Shown only for the user's own refresh, not for paging or search. Tests: `web/src/components/loaders/loaders.test.tsx`.
- [x] W5.4.2 Centre loader for site open and PIN-to-home (W-D7). Commit 02fc885. Boot and first library load use the centre loader; sign-in hands over through the boot state. Decision: the PIN-to-home gap is covered by the boot state, not a separate loader.
- [x] W5.5.1 One delete dialog (W-D10). Commit f8ebd50. Batch delete now uses `DeleteConfirmModal`; `BatchConfirm` is removed. Copy follows the design. Decision: the separate Telegram warning box is removed because the design sentence says it. The dialog keeps its current modal styling; the visual match is W5.7.1.
- [x] W5.6.1 Footer wording (W-D9). Commit 5caccef. The brand line reads `Hearth · Video Library`. Decision: the live stream-limit note stays as a second span (server data, not design copy).
- [ ] W5.7.1 Visual match to design v2. NOT MET. The home visual suite (`e2e/visual/home.visual.spec.ts`, laptop) differs from the design by about 94% (admin and guest) against the 0.01% gate. Measured with the installed headless shell (`PLAYWRIGHT_CHROMIUM_EXECUTABLE`). Causes seen in the screenshots: the default theme is light (the design defaults to dark); the header, toolbar (count line, "In progress" filter with counts), card badges and footer follow the v6 structure, not v2; the fixture data (14 videos) is not the design's sample (12 videos). The computed-colour check at the home root moves here. Needs an owner decision (see the PR), then a dedicated visual pass.
- [x] W5.7.2 Design-only parts absent (W-D20). Commit 4f932a0. Source scan of all shipped files for the design's preview and demo strings; the scan asserts it read more than 20 files.
- [x] W5.8.1 Manage, More sheet and Thumbnails switch (W-D1, scope lock amended). Commit fffb724. Manage on/off toasts, Thumbnails on/off toasts from the header and More menu, and "Select videos to delete." in the Manage bar.

## W6: Login page
Branch `W6/login-v2`. Full report: `docs/frontend/W6_LOGIN_REPORT.md`. Owner confirmations needed: the palette (D-W6-1) and the W6.2.1 loader, which supersedes the W5 "boot state" decision.
- [x] W6.1.1 Canonical tokens applied to login (W-D6). Commits 2a6cce7 and 287b503. Root-level override in `login.css` (`index.css` not changed); design file amended for the same 14 tokens. Measured differences in the report.
- [x] W6.2.1 Centre loader on sign-in success (W-D7). Commit 54abf8e. `App.tsx` transition state: "Signing you in", 1.9 s, then "Welcome home.". Supersedes the W5 decision (deviation 3 in the report).
- [x] W6.3.1 Mask typed digits (W-D8). Commit 8e8d64f. Dots; the count is read from a visually hidden line.
- [x] W6.4.1 Sign-in contract unchanged. Commit 8e8d64f. The four E2.2.2 tests are unchanged; digit-display tests changed to dot counts.
- [x] W6.5.1 Login visual and copy match. Commits 8e8d64f and 54abf8e. Visual suite at three viewports; copy unit tests cover the visible text, the 40 ticker labels and every message.

## W7: Media player
- [x] W7.1.1 Remove the prepare-renditions UI and the `renditions` read (sub-scope a, C4)
- [x] W7.2.1 Quality list is Auto (default) and Original (sub-scope b, W-D2)
- [x] W7.2.2 Audio section (sub-scope c; W-D3, W-D21, W-D29)
- [x] W7.2.3 Subtitles section only when present, default Off (sub-scope d, W-D3, W-D22)
- [x] W7.3.1 Playback error card per design (sub-scope e, W-D7)
- [x] W7.4.1 Stop reading `file.stream_url` (sub-scope f, C9)
- [x] W7.5.1 Phone lock: click to unlock (sub-scope g, W-D18)
- [x] W7.6.1 Picture-size menu: the design's four options (sub-scope h, W-D17)
- [x] W7.7.0 Gesture diff (sub-scope i, approved in chat)
- [x] W7.7.1 Gestures per design (sub-scope i, W-D18): phone lock is a tap-to-unlock handle, the drag-down gesture reaches the screen midpoint to toggle playback, forward/back seek counters accumulate in 10-second steps, brightness and volume adjust in 5-percent steps, laptop hover volume is isolated, and phone hold-to-2x playback uses the reference 350 ms threshold.
- [x] W7.7.2 Colours to the canonical tokens (sub-scope j, W-D6)
- [x] W7.8.1 Speeds: keep ten (W-D17)
- [x] W7.9.1 Player tests for the approved behaviour
- [~] W7.9.1b Final v8 design port: the v8 reference is implemented for transparent buffering, the TV-set scrubber thumb, seek pill and phone seek feedback, reconnect sequence, v8 retry/close styling, real brightness mapping, and exact phone bottom-bar variants. Manual TV/phone visual verification remains owner-run.
- [~] W7.9.1c Final v8 layout corrections: minimize removed, progress fill changed to the v8 dark-to-light cobalt gradient, bottom bplay/icon sizes follow each device, laptop volume uses the v8 horizontal track, and the info sheet is compact on PC/TV.
- [ ] W7.9.2 Re-freeze and record

## W8: Rebrand in the repo
- [ ] W8.1.1 User-visible name (W-D13)
- [ ] W8.1.2 Remaining `teleplay` references (inventory and change)
- [ ] W8.1.3 Package name (W-D32)
- [ ] W8.2.1 Build-time API URL documented for the new origin

## W9: Verification (on every branch, then the whole product)
- [ ] W9.1.1 Full gates on each PR head
- [ ] W9.2.1 Visual suite for login, home (admin and guest) and player chrome
- [ ] W9.3.1 Live smoke on the production backend with a test account (VERIFY ON STAGING, W-D30)
- [ ] W9.4.1 Browser and device matrix (W-D12; VERIFY ON DEVICE and VERIFY ON TV)
- [ ] W9.5.1 Performance and bandwidth
- [ ] W9.6.1 Boundary check on every PR

## W10: Cloudflare migration to `hearth.pages.dev` (owner steps; agent writes the runbook)
- [ ] W10.0.1 Runbook written (agent)
- [ ] W10.1.1 Inventory of the account (W-D24; answered 2026-12-15)
- [ ] W10.2.1 Create the Hearth Pages project (owner)
- [ ] W10.2.2 Routing, caching and headers verified (VERIFY ON STAGING)
- [ ] W10.2.3 Security headers file (W-D31)
- [ ] W10.2.4 Content-Security-Policy in report-only mode (W-D31)
- [ ] W10.3.1 Frontend to backend communication verified (VERIFY ON STAGING)
- [ ] W10.4.1 Retire the TelePlay Pages project and Workers (W-D13; owner)

## W11: VPS release and integration (owner steps; agent writes the runbook)
- [ ] W11.0.1 Release runbook written (agent)
- [ ] W11.1.1 Tag the merged release (owner, W-D25)
- [ ] W11.2.1 Back up the database before the schema change (owner)
- [ ] W11.2.2 Check out the tag on the VPS (owner)
- [ ] W11.3.1 Settings and origins (owner)
- [ ] W11.4.1 Restart and health (owner)
- [ ] W11.5.1 CORS and API checks from the new origin (VERIFY ON STAGING)
- [ ] W11.6.1 Flow regression on production data (VERIFY ON STAGING, then the live site)
- [ ] W11.7.1 Backfill of audio data (owner, optional, off-peak)

## W12: Launch and after launch
- [ ] W12.1.1 Final preview check
- [ ] W12.1.2 Merge to `main` (owner only)
- [ ] W12.2.1 Rollback plan written and rehearsed
- [ ] W12.3.1 Seven-day watch after launch
- [ ] W12.3.2 Docs closed

## Log

- 2026-12-16: W1 to W4 status updated from evidence (PRs #66 to #74 and branch W3/audio-subtitles-build). W3.3.2 to W3.3.5 implemented on that branch; W3.3.6 not in this release; W3.7.1 not started. W5 not started.
- 2026-12-17: W5 implemented on branch `W5/home-v2` (commits W5.1.1 9e75aa4 through W5.8.1 fffb724; W5.2.1 to W5.8.1 pushed). Gates per commit: vitest 137 passing, typecheck (with --noUnusedLocals), lint with --max-warnings 0, build, and the Node-side token and background specs. W5.7.1 visual gate not met (see W5.7.1).

- 2026-12-15 (W-plan revision 2): owner answers recorded (W-D1 to W-D25). Phases renumbered: W8 rebrand in repo, W9 verify, W10 Cloudflare migration, W11 VPS release, W12 launch. New docs: `BACKEND_V2_SPEC.md`. HANDOFF scope-lock line added (W1.1.2). No product code changed.

- 2026-12-11: planning branch `docs-frontend-update-plan` created from `frontend-production` (`6a12120`). Plan, progress, runbook and token mapping written. No code changed.
- 2026-12-11: owner approved D1 to D6. Plan updated (section 5 statuses, E1.3.1, E2.3, E3.1.3, E3.2.4, E4 prerequisite). E4 authorized as exception #6, to start after E3. No implementation started.
- 2026-12-11: owner approved D7 (guests also get the Thumbnails switch). Plan updated: D7 row, E3.0.0 design amendment (new `design/hearth-home-v6.html`), E3.0.2, E3.1.2, E3.2.4, E3 goal. No implementation started.
- 2026-12-12: E2 implemented in small commits (E2.3.1, E2.1.1, verification, E2.2 parts 1 to 3). Visual tolerance tightened to 0.01%. Full suite: 19 tv, 19 laptop, 21 phone passing; typecheck, lint, 88 unit tests and build pass. PR open; not merged.
- 2026-12-12: E3.0.0 done. `design/hearth-home-v6.html` is v5 with the guest Thumbnails switch in the header (laptop, TV) and in the More sheet (phone). Only the header and the More sheet differ. Rendered as a guest: header switch visible; More sheet shows only Thumbnails. Awaiting owner approval before E3.0.1 onwards.
- 2026-12-13: E3 complete on `E3/home-page` (PR #59). Whole-screen comparison with design/hearth-home-v6.html passes at tv, laptop and phone for admin and guest (tolerance 0.01%), on by default. Behaviour tests: manage mode (laptop and phone path), batch confirmation, Add sheet, states, Load more across pages, Thumbnails switch, theme switch, arrow navigation, header region. Branch review: 21 files; backend and deploy untouched; MediaPlayer.tsx changed only by the message removal (six lines). Awaiting owner review and merge.
- 2026-12-15: end-to-end audit (`END_TO_END_AUDIT.md`) at `c20ee65`. Baselines: backend 230 tests, web 88 tests, typecheck, lint, build pass. Findings C1 to C10 (paging, thumbnails, batch-delete 207, prepare route, audio and subtitles, search scope, types). Two token systems found across designs. W-plan written (`END_TO_END_PLAN.md`, phases W1 to W10, 70 sub-tasks, decisions W-D1 to W-D15). No code changed.
- 2026-12-15: status corrected from the GitHub PR list. Merged: #55 (images; `files/` removed), #57 (E1), #58 (E2), #59 (E3), #61 (v2 designs). Open: #60 (superseded), #62 (W-plan). E1 and E2 rows were stale.
- 2026-12-17: W6 implemented on branch `W6/login-v2` (commits 2a6cce7, 8e8d64f, 287b503, 54abf8e). Full e2e on the W6 branch: 147 passed, 9 skipped, 0 failed (base 010f491: 117 passed, 9 skipped). Vitest 147. See `docs/frontend/W6_LOGIN_REPORT.md`.

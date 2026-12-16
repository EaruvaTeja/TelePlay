# End-to-end plan (W-plan): backend, frontend, designs, migration and launch

Status: **PLAN, revision 2 (2026-12-15).** No product code changed by this document.
Base: `frontend-production` at `c20ee65`. Plan branch: `docs/end-to-end-plan`.
Evidence: `END_TO_END_AUDIT.md` (findings C1 to C10 and design gaps are cited there).
Contract: `API_CONTRACT.md` (current routes; PLANNED routes are in `BACKEND_V2_SPEC.md`).
Designs: `V2_DESIGN_SPEC.md`. Tracker: `FRONTEND_PROGRESS.md`, section "W-plan". Task IDs in this file and the tracker must match.
Supersedes: the E-plan (`FRONTEND_UPDATE_PLAN.md`) where that file says so. The E-plan stays the record of what was built.

Revision 2 changes (2026-12-15): owner answers recorded (W-D1 to W-D15 decided, W-D19 to W-D25 added); backend work is in scope where a sub-task needs it; audio and subtitle support is built (with a feasibility spike first); the Continue watching rail is removed and progress indicators are added to All Videos; the design-only parts never ship; the player's picture-size set, gestures and quality list follow the owner's answers; the phases are renumbered: the migration to `hearth.pages.dev` is W10, the VPS release is W11, and launch is W12.

## 0. Rules

1. **Task IDs.** Phases are `W1` to `W12`. Sub-tasks are `W<n>.<x>.<y>`, for example `W2.1.1`. Every sub-task is one commit with the message `W<n>.<x>.<y>: <short description>`, plus the attribution lines the session requires.
2. **Branches and PRs.** One branch and one PR per phase: `W<n>/<short-name>`, PR title `W<n>: <name>`, base `frontend-production`. The owner reviews and merges. **The agent never merges, never pushes to `main`, never creates a release tag, and never deploys to the VPS or Cloudflare.** Those are owner steps (W10 and W11).
3. **Decisions first.** No phase starts until the decisions it depends on are APPROVED (section 2). A phase lists its decisions.
4. **Backend boundary.** The owner has put backend changes in scope where the product needs them (2026-12-15). Each backend sub-task names its files, its decision and its gate. Schema changes are additive and idempotent. They are applied by the explicit script `backend/scripts/migrate_v2.py` (W3.3.2), after the verified backup, and checked by `verify_schema.py` before boot (runbook B4 and B6). Nothing in `deploy/` changes except the text in `deploy/README.md` (W10, W11).
5. **Frozen player.** `web/src/components/MediaPlayer.tsx` changes only in W7, after owner exception #7 is recorded in `HANDOFF.md` (W1.5.1). Each change is one named sub-scope (a to j). Exports and the keys `hearth_player_prefs` and `hearth_device_id` do not change.
6. **Storage keys.** Existing keys are unchanged: `access_token`, `refresh_token`, `hearth_device_id`, `hearth_player_prefs`. New keys: `hearth_theme`, `hearth_thumbs`. No others without approval.
7. **Gates.** Every branch runs the full gate set (section 4) before its PR. A failed gate stops the phase. A gate is never skipped or weakened.
8. **Secrets.** No token, PIN, code, password, staging URL with credentials, bot token or Cloudflare or VPS credential goes into the repo, a commit message, a PR or a log. Use the owner's environment variables and dashboards.
9. **Evidence labels.** Each result is marked `CONFIRMED` (run or seen), `VERIFY ON STAGING` (there is no staging backend: this means the production backend with a dedicated test account, W-D30), `VERIFY ON DEVICE` or `VERIFY ON TV`. A previous run is not evidence for a new commit.
10. **Read before coding.** Each phase lists "Read first". Start with `START_HERE.md`. Use the spec and contract files, not memory.
11. **Design-only parts never ship.** The home "Preview tools" panel, the player palette sheet and the state labels are review aids (W-D20). No demo data, `setTimeout` simulation or fake device reaches the app (`V2_DESIGN_SPEC.md` section 0).

## 1. What must change (from the audit)

| Audit ID | Problem | Fixed by |
|---|---|---|
| C1 | Paging params don't match (`page`/`per_page` vs `offset`/`limit`); Load more never ends | W2.1.1, W2.1.2 |
| C2 | Thumbnails request a route that doesn't exist; always fall back to art | W2.2.1 |
| C3 | Batch delete shows success on a 207 partial failure | W2.3.1 |
| C4 | "Prepare qualities" route missing; `renditions` read by the player | W7.1 |
| C5 | Audio tracks and subtitles have no data source | W-D3, W3.3 (built, after the spike) |
| C6 | Search and watched filter see only loaded files | W2.1.3, W3.6 (W-D11) |
| C7 | Bot info reads four shapes | W2.5.1 |
| C8 | Playback start types don't match the backend | W2.4.1 |
| C9 | Legacy folder and stream fields | W4, W7.4 |
| Design | Home v2 removes Continue watching, adds progress indicators in All Videos, animated background, loaders, one delete dialog | W5 |
| Design | Two token systems across login, home and player | W1.4, W5.1, W6.1, W7.7 |
| Design | Player picture-size set, gestures and quality list differ from React | W7.6, W7.8, W7.2 |
| Scope | Search, multi-select, Quality Auto/Original, audio, subtitles and the player gestures conflict with the HANDOFF scope lock | W1.1 (W-D1), W-D2, W-D3 |
| Deploy | Production is `teleplay.pages.dev`; the new identity is `hearth.pages.dev`; Cloudflare configuration and the VPS release are not written down | W8, W10, W11 |

## 2. Owner decisions

Status column: `APPROVED` means the owner has answered (date given). `OPEN` means the owner must decide before the listed phase starts. `REC` is the agent's recommendation and is not a decision. Nothing marked `OPEN` is decided by the agent.

| ID | Decision | Owner answer or options | Blocks | Status |
|---|---|---|---|---|
| W-D1 | Amend the HANDOFF scope lock for home features already built: server search, Manage with batch delete, Thumbnails switch, theme toggle, More sheet, Add videos sheet | Owner: "Understood. I'll follow the new design specifications and implement the scope lock behaviour accordingly." Amendment recorded in `HANDOFF.md` by W1.1.2. | W1.1.2, W2.1.3, W5 | APPROVED (2026-12-15) |
| W-D2 | Quality list shows "Auto" (default) and "Original". Both play the stored file (no transcoding). | Owner: keep both labels, even though neither transcodes. Quality list: Auto and Original only. | W7.2 (sub-scope b) | APPROVED (2026-12-15) |
| W-D3 | Audio tracks and subtitles | Owner: check whether support exists; if not, implement it. Subtitles menu shows the file's subtitle tracks when present, else Off. Audio: if several tracks, show them as selectable; if one track, use it and hide the option. | W3.3, W7.2 (sub-scopes c, d) | APPROVED (build), subject to the feasibility gate W3.3.0 and the open decisions W-D21 to W-D23 |
| W-D4 | Home background animated as in design v2 (reverses E3.5.2) | Owner: keep the animated background as in Design V2. | W5.3 | APPROVED (2026-12-15) |
| W-D5 | Remove the Continue watching rail | Owner: remove it; show watched progress indicators in All Videos instead (W-D19). | W5.2 | APPROVED (2026-12-15) |
| W-D6 | Canonical colour tokens for login, home and player | Owner: use the final Home palette as canonical on all three screens; minor adjustments on Login and Player are allowed if not noticeable. | W1.4, W5.1, W6.1, W7.7 | APPROVED (2026-12-15), option (a) |
| W-D7 | Playback error card ("Try again" / "Close") and centre loader for sign-in and session transitions | As decided. | W5.4, W6.2, W7.3 | APPROVED (2026-12-15) |
| W-D8 | Mask typed PIN and code digits on the login screen | Owner: implement the recommendation (mask). | W6.3 | APPROVED (2026-12-15), option (a) |
| W-D9 | Footer wording on the home screen | Owner answer: `Hearth · Video Library`. Simple, clean, professional. It replaces the design footer text; the design's second line is not shipped. | W5.6.1 | APPROVED (2026-12-15) |
| W-D10 | One shared delete dialog for single and batch delete | Owner: implement the recommendation (one dialog). | W5.5 | APPROVED (2026-12-15), option (a) |
| W-D11 | Watched, unwatched and in-progress filter over the whole library | Owner: implement the recommendation: server-side filter and counts (backend change, W3.6). | W2.1.4, W3.6, W5 | APPROVED (2026-12-15), option (a) |
| W-D12 | Minimum browsers and TV for launch | Owner answer: Firefox is removed from the matrix. Targets: Chrome (desktop), Edge (desktop), Android Chrome, Samsung Internet Browser, Samsung Tizen TV Browser. No Firefox-specific work. The exact TV model and Tizen version are not in the project docs; they are recorded at the first device test and do not block development. | W9.4.1, W-D26 | APPROVED (2026-12-15), TV version to be recorded in W9.4.1 |
| W-D13 | Final display name ("Hearth Play" or "Hearth") and the fate of `teleplay.pages.dev` after cutover. Owner instruction on record: remove the TelePlay Pages and Workers setup after the new frontend is validated. | Owner answer: name "Hearth"; keep `teleplay.pages.dev` for about 7 days, then remove the old TelePlay setup after validation. | W8.1.1, W10.4.1 | APPROVED (2026-12-15): display name "Hearth" (not "Hearth Play"); `teleplay.pages.dev` kept about 7 days as rollback and transition, then removed; the old TelePlay setup is removed after validation. |
| W-D14 | PR #60 (H-plan) | Closed, not merged; branch `docs/home-corrections-plan` kept. | none | APPROVED (done) |
| W-D15 | Backend changes: tests and scripts, and the features in W3.3 and W3.6 | Owner: backend changes are in scope where required for the final product. Each sub-task still lists its files and gate. | W3, W11 | APPROVED (2026-12-15) |
| W-D16 | Login background ticker labels (real actor and film names) | Owner: keep as designed. | W6.1 | APPROVED (2026-12-15) |
| W-D17 | Player speeds and picture-size set | Speeds: keep ten (including 1.35). Picture size: the four design options, "Fill screen", "16:9", "4:3" and "Original" (owner: "use the 4 picture size options with the new design"). | W7.6, W7.8 | APPROVED (2026-12-15) |
| W-D18 | Player phone lock and other gestures | Owner: phone lock unlocks by a tap on the handle, as the design. Other gestures follow the design: +10 seek counter, brightness and volume steps of 5, double-tap seek, laptop volume slider on hover. | W7.5 (sub-scope g), W7.7 (sub-scope i) | APPROVED (2026-12-15) |
| W-D19 | Watched progress in All Videos | Owner: a progress indicator on each card, and resume playback directly from the item. The indicator uses fields the API already sends (`last_pos`, `duration`, `completed`). | W5.2.2 | APPROVED (2026-12-15) |
| W-D20 | Design-only parts | Owner: preview and demo tools are for review only. Not shipped: home "Preview tools" panel, player palette sheet, state labels. | W5.7.2, W7.9 | APPROVED (2026-12-15) |
| W-D21 | Multiple audio tracks: how the chosen track reaches the viewer | Owner answer: start with (c); spike W3.3.0 tests (a) and (b); the spike report proposes the best practical alternative if needed. | W3.3.5, W7.2 (sub-scope c) | APPROVED (2026-12-15): start with (c), list tracks and play the default track. The UI shows the options when there are several tracks. Spike W3.3.0 tests (a) and (b) on the VPS; if neither is reliable within the 512 MB budget, the spike report proposes the best practical alternative for owner approval. |
| W-D22 | Subtitles: which sources in the first release | Owner answer: sidecar files first; subtitle options shown when present, Off by default; backend work approved. | W3.3.4, W3.3.6 | APPROVED (2026-12-15): sidecar `.srt` and `.vtt` first. Users see subtitle options whenever a video has them; Off by default otherwise. Backend work needed for a good subtitle experience is approved. Embedded tracks only if the spike shows they fit and the owner agrees. |
| W-D23 | How a sidecar subtitle is linked to a video | Owner answer: support both; reply-based association takes precedence. | W3.3.4 | APPROVED (2026-12-15): both methods. Reply-based association takes precedence over same-base-filename matching. |
| W-D24 | Cloudflare account and production branch | Owner answer: Pages projects: `teleplay.pages.dev` only. Workers: none. The TelePlay deployment stays untouched. Hearth is the new target at `hearth.pages.dev`, deployed from `main`. TelePlay is removed only after successful migration and verification. | W10.1.1, W10.4.1 | APPROVED (2026-12-15) |
| W-D25 | Release tag for the V2 VPS release | Owner answer: `deploy-hearth-v2-rc` for the release candidate; final production tag later. | W11.1 | APPROVED (2026-12-15): release candidate tag `deploy-hearth-v2-rc`. Final production tag created later, after validation and deployment succeed. |
| W-D26 | Old-TV CSS compatibility | Project guardrail (`PLAN.md`, T13 guardrails) says to preserve Chrome 53 and old-Tizen compatibility. The V2 designs use oklch, color-mix and :has, which older TV browsers may not support. Options: (a) raise the TV floor to the oldest TV that passes; (b) add fallbacks for older TVs; (c) decide after the test on the owner's TV. Recommended: (c). | W9.4.1, W7.7.2, W5.1.1 | OPEN (not blocking development; decided after the W9.4.1 measurement) |
| W-D27 | Migration method | Owner answer: explicit `migrate_v2.py` after the verified backup, then pre-boot validation, then start, smoke tests and production verification. Not applied automatically in `init_db`. | W3.3.2, runbook B4 and B6 | APPROVED (2026-12-15) |
| W-D28 | Spike samples and thresholds | Owner answer: `test5.mkv` (ietf-wg-cellar matroska-test-files) for MKV probing, metadata and subtitle detection. An MP4 remuxed locally without faststart (ftyp, mdat, moov) for the end-of-file moov case. Measured: HTTP Range handling, streaming, startup latency, probe memory, playback. Thresholds: probe memory under 64 MB; playback startup impact under 1 s. | W3.3.0 | APPROVED (2026-12-15) |
| W-D29 | Audio when switching is not approved | Owner answer: a single audio track plays normally with its default. Several tracks are shown as informational, read-only information. Switching is revisited after the spike. | W7.2.2, W3.3.5 | APPROVED (2026-12-15) |
| W-D30 | Test environment | Owner answer: there is no staging backend. Use the production backend with a dedicated test account; keep test data isolated from normal use. | W9.3.1, W10.3.1, W11.5.1, W11.6.1 | APPROVED (2026-12-15) |
| W-D31 | Security headers | Owner answer: add `web/public/_headers` for Cloudflare Pages with current best-practice headers that keep the target browsers working. The Content-Security-Policy starts in report-only mode. | W10.2.3, W10.2.4 | APPROVED (2026-12-15) |
| W-D32 | Package name | Owner answer: `web/package.json` and its lockfile name become `hearth` (currently `hearth-web`). No broader repository rename. | W8.1.3 | APPROVED (2026-12-15) |

Decisions W-D16 to W-D25 extend the approved set in the E-plan. Approved E-plan decisions stay in force: D1 (Playwright dev dependency), D3 (login background animation), D4 (flame logo), D5 and D7 (Thumbnails switch for both roles), D6 (player design file). D2 (player colour exception) is superseded by W-D6 and exception #7.

Open questions for the owner, in priority order, are listed in `FRONTEND_PROGRESS.md` under "Open questions for the owner".

## 3. Phases, order and PRs

```
W1 decisions and docs --> W2 contract (frontend) ---+--> W4 cleanup
        |                                          |
        +--> W3 backend (fixtures, audio and        |
             subtitles after spike, watch filter) --+
        |                                          v
        +--> W1.4 tokens -----------------------> W5 home --> W6 login
                                                      |
   owner exception #7 (W1.5) -->  W7 player ----------+
                                                      v
                                 W8 rebrand in repo --> W9 verify on preview
                                                      v
                                 W10 Cloudflare: hearth.pages.dev (owner steps)
                                                      v
                                 W11 VPS release and integration (owner steps)
                                                      v
                                 W12 launch and after launch (owner steps)
```

- **W1** is the docs PR (this PR). It records the owner's answers. It needs the open decisions answered before the phases that list them start.
- **W2** and **W3.1** can run in parallel. **W3.3** (audio and subtitles) starts only after the spike **W3.3.0** is reviewed by the owner.
- **W4** follows W2 (the code it removes is no longer used by W2).
- **W5** and **W6** need W-D6 (approved), W2 and W3.6 (for the watched filter).
- **W7** needs exception #7 (W1.5.1), W-D2, W-D3, W-D17, W-D18 and W-D21 (for sub-scope c).
- **W8** can start after W5 and W6 (it touches the same text and CSS).
- **W9** runs on every branch and once more on the final preview.
- **W10** is owner-run: create the `hearth.pages.dev` project, set variables, verify, then retire the TelePlay Pages project and any Workers (per W-D13). The agent writes the runbook (W10.0.1) but does not run the dashboards.
- **W11** is owner-run: check out the release tag on the VPS, apply the backend and origin settings, restart, verify. The agent writes the runbook (W11.0.1) but does not tag, deploy or SSH.
- **W12** is owner-only at the merge to `main`, then the seven-day watch.

## 4. Gates (every branch)

1. `npm run typecheck` in `web/` passes.
2. `npm run lint` passes with `--max-warnings 0`.
3. `npx vitest run` passes. The count must not go down (baseline 88 at `c20ee65`).
4. `npm run build` passes.
5. Backend `pytest` passes (baseline 230 at `c20ee65`). The count must not go down.
6. Contract drift check (W3.1.2) passes once it exists.
7. Schema test passes for any phase that changes `backend/app/database.py` or `models.py` (run `init_db` twice; the second run changes nothing).
8. Visual suite passes for the screens the phase touches, at tv 1920x1080, laptop 1280x800 and phone 390x844 at 2x (E-plan section 2, 0.01% tolerance). Not required before W5.
9. Boundary check: `git diff --stat origin/frontend-production...HEAD -- backend deploy` lists only the files the sub-task allows. `MediaPlayer.tsx` changes only inside its named sub-scopes in W7.

## 5. Tasks

Each sub-task lists its files (allow-list), its dependencies, its gate and its acceptance test. A sub-task is done only when its acceptance test passes and its box is ticked in the tracker.

### W1: Decisions and governance (branch `W1/end-to-end-plan`, this PR)

**Read first:** `END_TO_END_AUDIT.md`, this file section 2, `START_HERE.md`, `HANDOFF.md` lines 15 to 60 and 255 to 270.

#### W1.1.1 Owner decisions recorded
- Files: `docs/frontend/END_TO_END_PLAN.md`, `docs/frontend/FRONTEND_PROGRESS.md`.
- Acceptance: every decision W-D1 to W-D25 has status APPROVED (with the owner's date) or OPEN. No agent-made decision is marked APPROVED.

#### W1.1.2 Scope-lock amendment recorded (W-D1)
- Files: `HANDOFF.md` (one appended dated line listing the approved home features).
- Depends on: W-D1 APPROVED (2026-12-15).
- Acceptance: `HANDOFF.md` states which home features are allowed; no other line changes.

#### W1.2.1 Baseline recorded
- Files: `docs/frontend/END_TO_END_AUDIT.md` (section 1 only).
- Acceptance: the baseline numbers (backend 230, web 88, typecheck, lint, build) match a fresh run on the PR head. Any difference is recorded before the PR is opened.

#### W1.3.1 PR #60 handled (W-D14)
- Status: **DONE.** PR #60 is closed, not merged. Branch `docs/home-corrections-plan` is kept. Its decisions map here: D8 to W-D8; D9 superseded by the approved D5 and D7; D10 to W-D5; D11 to W-D9; D12 to W-D10.

#### W1.4.1 Canonical token source chosen (W-D6)
- Files: `docs/frontend/FRONTEND_DESIGN_TOKENS.md` (rewritten to the home v2 palette, with the value and the line number of each token in `design/hearth-home-v2.html`; the old v5 values are history).
- Acceptance: each token has a value copied from `design/hearth-home-v2.html` and its line. A test in W5.1.1 reads that file and compares.

#### W1.5.1 Owner exception #7 recorded (before W7)
- Files: `HANDOFF.md` (one appended line listing sub-scopes a to j exactly as W7 names them).
- Depends on: W7 sub-scope list approved (this file). Owner signs the wording in the PR review.
- Acceptance: `HANDOFF.md` lists sub-scopes a to j and says the file is frozen again when W7 merges (W7.9.1).

### W2: Contract alignment, frontend side (branch `W2/contract-alignment`)

**Read first:** `API_CONTRACT.md` sections 0, 1, 3 and 4; audit findings C1 to C3, C7, C8; `web/src/lib/api.ts`; `web/src/components/FileBrowser.tsx` lines 575 to 720.

Goal: every frontend call matches the backend as it is today. No backend change in this phase.

#### W2.1.1 Paging sends `offset` and `limit` (fixes C1)
- Steps:
  1. Change `fetchFiles` (`web/src/lib/api.ts`, about line 740) to send `offset = (page - 1) * perPage` and `limit = perPage`. Do not send `page` or `per_page`.
  2. Send `search` only when the trimmed text is non-empty, and `file_type` only when not "all".
  3. Keep `normalisePage` (about line 476) reading `files`, `total`, `page` and `per_page` from the response. "Has more" no longer depends on `page`.
  4. Tests in `web/src/lib/__tests__/api.test.ts`: page 1 sends `{offset: 0, limit: 24}`; page 2 sends `{offset: 24, limit: 24}`; neither request has `page` or `per_page`.
- Files: `web/src/lib/api.ts` (`fetchFiles`, `FilesQuery`), `web/src/lib/__tests__/api.test.ts`.
- Depends on: none.
- Gate: unit tests.
- Acceptance: the captured request has `offset` and `limit`, and no `page` or `per_page`.

#### W2.1.2 Load more ends at the total (fixes C1)
- Steps:
  1. In `FileBrowser.tsx` (pagination block, about lines 580 to 610) replace `hasMore = page * per_page < total` (line 602) with `hasMore = allFiles.length < total`, where `total` comes from the last response.
  2. The next request uses `offset = allFiles.length`. Keep the de-duplication by id.
  3. Changing search or the type filter clears `allFiles` and starts at offset 0 (the query key includes those values).
  4. Test with 50 fixture files: three requests, 50 unique ids, and the Load more button is gone after the last page.
- Files: `web/src/components/FileBrowser.tsx` (pagination block only), e2e fixture.
- Depends on: W2.1.1.
- Gate: unit or e2e test.
- Acceptance: with 50 fixture files, three Load more steps show 50 unique files; the button disappears at the end.

#### W2.1.3 Search runs on the server (fixes C6, part 1)
- Steps:
  1. Add a debounce helper `web/src/lib/useDebouncedValue.ts` (new, allowed in this task), 250 ms.
  2. Pass the debounced `search` to `useFiles`. The server does the filtering.
- Files: `web/src/lib/useDebouncedValue.ts` (new), `web/src/lib/api.ts`, `web/src/components/FileBrowser.tsx` (search input wiring only).
- Depends on: W2.1.1.
- Gate: unit tests.
- Acceptance: typing sends `search` once after a 250 ms pause; a file that is only on page 3 is found.

#### W2.1.4 Watched filter runs on the server (fixes C6, part 2; W-D11)
- Steps:
  1. Pass the chip value (`all`, `in_progress`, `unwatched`, `watched`) as the `watch` query parameter (defined in W3.6.1). Counts come from `GET /api/files/counts` (W3.6.2), not from loaded items.
  2. Remove the client-side watched filter over `allFiles`.
- Files: `web/src/lib/api.ts`, `web/src/components/FileBrowser.tsx` (filter wiring and counts only).
- Depends on: W3.6.1 and W3.6.2 merged.
- Gate: unit tests.
- Acceptance: each chip sends one request with its `watch` value; the counts match the server's counts for the same user.

#### W2.2.1 Thumbnails use the payload's `thumbnail_url` (fixes C2)
- Steps:
  1. Use `file.thumbnail_url` from the payload (`/api/stream/{id}/thumbnail`). Pass it to the blob loader. Use the same path resolution as `resolveBackendPath` (`api.ts` line 73), which keeps `/api/...` paths.
  2. Do not call `/files/{id}/thumbnail` anywhere (`api.ts` line 835 is the bug to remove).
  3. Read `hearth_thumbs` (default on). When off, no thumbnail request is made and the generated art shows.
  4. Keep the LRU cache of 128 blob URLs and revoke evicted URLs.
  5. Tests: the request URL equals the payload path; switch off gives zero requests; a 404 shows art without a toast.
- Files: `web/src/lib/api.ts` (`getThumbnailUrl`), `web/src/components/FileBrowser.tsx` (card thumbnail call only).
- Depends on: W2.1.1.
- Gate: unit tests.
- Acceptance: the request URL equals the payload's `thumbnail_url`; no request to `/files/{id}/thumbnail`; switch off gives zero thumbnail requests; a 404 shows generated art with no toast.

#### W2.2.2 Thumbnail failures are quiet
- Files: `web/src/lib/api.ts`.
- Depends on: W2.2.1.
- Acceptance: a failed thumbnail is retried at most once per page load and shows no toast.

#### W2.3.1 Batch delete reads the 207 body (fixes C3)
- Steps:
  1. Change `deleteFiles` (`api.ts` line 767) to return the body `{deleted, failed_telegram, failed_db, message}`. A 200 and a 207 are both results; a 4xx or 5xx is an error.
  2. In the batch handler (`FileBrowser.tsx` about line 713), remove only the `deleted` ids from the list and the selection. Keep the failed ids selected.
  3. Toasts use the design copy: all deleted: "N videos deleted from your library and Telegram." Partial: "N deleted, M could not be deleted. Nothing was removed for those; try again." (new copy: owner to approve in the PR review).
  4. Tests: 200 (all removed); 207 with two failed ids (two stay selected); 500 (nothing removed, error toast).
- Files: `web/src/lib/api.ts`, `web/src/components/FileBrowser.tsx`, `web/src/components/Toasts.tsx` (only if a message is added).
- Depends on: W2.1.1.
- Acceptance: for 200 the toast says "N deleted"; for 207 with failures it says "N deleted, M failed" and the failed files stay selected; for 500 nothing is shown as deleted.

#### W2.3.2 Single delete path checked
- Files: `web/src/lib/api.ts`, its tests.
- Acceptance: `DELETE /api/files/{id}` returning 204 removes the card; a 404 or 500 shows an error and keeps the card. (Note: the contract says 200 with a message body; the test follows the contract, and the frontend accepts both.)

#### W2.4.1 Playback start types match the backend (C8)
- Steps:
  1. Replace `PlaybackStartSuccess` (`api.ts` about line 163) with the real body: `{stream_url: string, heartbeat_seconds: number, expires_in: number}`.
  2. Keep `tokenFromStreamUrl` (the token is the `t` query value). Keep the heartbeat clamp 5 to 60 s.
  3. Test with the fixture `web/src/lib/__tests__/fixtures/contract/playback-start.json` (W3.1.1).
- Files: `web/src/lib/api.ts`.
- Depends on: W3.1.1.
- Acceptance: the type matches `PlaybackStartOut`; the token is still taken from the URL.

#### W2.5.1 Bot info reads `username` only (C7)
- Steps:
  1. `fetchBotInfo` reads `username` (and `name` when present) from `{username, name, server_version}`. Build `bot_link` as `https://t.me/<username>`.
  2. Remove the `bot_username`, `bot.username` and `d.username ?? ...` fallbacks in `api.ts` (lines 514 to 522, 592) and `FileBrowser.tsx` (lines 145 to 155).
- Files: `web/src/lib/api.ts`, `web/src/components/FileBrowser.tsx`.
- Depends on: W3.1.1.
- Acceptance: the Add sheet shows the username from `{"username": ...}`; the other shapes are removed.

#### W2.6.1 Contract test reads the shared fixtures
- Files: `web/src/lib/__tests__/contract.test.ts` (new).
- Depends on: W3.1.1.
- Acceptance: the test parses every file in `web/src/lib/__tests__/fixtures/contract/` and checks each field the frontend reads is present with the right type.

### W3: Backend integration (branch `W3/backend-contract`, then `W3/audio-subtitles`, `W3/watch-filter`)

**Read first:** `API_CONTRACT.md` (all); `BACKEND_V2_SPEC.md` (all); `backend/app/schemas.py`; `backend/app/models.py` (File, WatchProgress); `backend/app/database.py` function `init_db` (lines about 100 to 190: `create_all` plus guarded `ALTER`s); `backend/app/bot.py` (`VIDEO_EXTS`, `detect_file_type`, the file-handler about lines 1000 to 1060); `backend/app/routers/files.py`; `backend/tests/test_files_operations.py`, `backend/tests/test_schema_migration.py`, `backend/tests/conftest.py`.

Goal: the backend and the frontend cannot drift apart without a test failing; audio and subtitle data exist end to end; the watched filter runs on the server.

#### W3.1.1 Export the contract fixtures from the real models (W-D15)
- Files: `backend/scripts/export_contract.py` (new), `web/src/lib/__tests__/fixtures/contract/*.json` (generated).
- Depends on: W-D15 (approved).
- Gate: backend pytest; the script runs without a database.
- Acceptance: fixtures include one files page, one file, the continue-watching list (kept for the backend; the web app no longer calls it), playback start, playback count, active devices, device-limit 409, bot info, batch delete 200 and 207, auth response and the error body. They are generated from Pydantic models, not typed by hand.

#### W3.1.2 Drift check in backend tests (W-D15)
- Files: `backend/tests/test_contract_fixtures.py` (new).
- Depends on: W3.1.1.
- Acceptance: the test regenerates the fixtures in memory and fails if they differ from the committed files.

#### W3.2.1 Generated TypeScript types from OpenAPI (optional)
- Status: **not planned.** It needs a new dev dependency; the owner decides separately. Not required for launch.

#### W3.3.0 Feasibility spike: probing, Range streaming, startup latency and playback (decisions W-D21, W-D22, W-D28)
- Goal: decide how audio tracks and embedded subtitles are found and how switching works, within the VPS budget (512 MB RAM).
- Samples (owner answer, W-D28):
  - `test5.mkv` from the ietf-wg-cellar matroska-test-files repository. Downloaded for the spike only; it is not committed to this repo.
  - One local MP4 remuxed without faststart, so the order is ftyp, mdat, moov. Verify the order with ffprobe before measuring. The sample is generated locally and is not committed.
- Where each part runs: the agent runs the ffprobe and local memory measurements in its own environment. The VPS and TV numbers need the owner to run the commands or give SSH access.
- Steps:
  1. ffprobe `test5.mkv` and the end-moov MP4 for audio tracks, subtitle tracks and metadata. Probe three ways: full file; first 8 MB; a sparse temporary file holding the head and tail. Record which gives the track list.
  2. Probe memory: peak RSS of the probe process (threshold under 64 MB) and of the app during one playback.
  3. HTTP Range: confirm 206 and 416 behaviour of the existing stream endpoint for both files.
  4. Startup latency: time from playback start to first frame, with and without a probe running (threshold: impact under 1 s).
  5. Playback on the VPS path, and on the owner's TV (VERIFY ON TV): MP4 with two audio tracks and one sidecar subtitle.
  6. Telegram bytes read per probe and disk used by temporary files.
- Output: `docs/frontend/v2-spec/AUDIO_SUBTITLE_SPIKE.md` with every number labelled (VERIFY ON STAGING means the production backend with a test account, per W-D30).
- Gate: the owner reviews the report.
- Acceptance: the report exists; the thresholds are checked; the proposal for W-D21 (switching (a) or (b)) or an alternative is stated. If a threshold fails, W3.3.2 to W3.3.6 are marked "not in this release" and W7.2.2 shows nothing.

#### W3.3.1 Audio and subtitle design (decision record)
- Files: `docs/frontend/BACKEND_V2_SPEC.md` (section 3, filled in after W3.3.0).
- Acceptance: the spec states the column list, the table list, the probe trigger (upload in the bot, plus a backfill script for existing rows), the `init_db` migration steps, and the rollback (columns are nullable and ignored by the old code, so an old backend still runs).

#### W3.3.2 Schema: audio and subtitle storage (owner approved the column list, 2026-12-15)
- Steps:
  1. `backend/app/models.py`: `File.audio_tracks` (JSON, nullable). `NULL` means "not probed yet"; `[]` means "probed, no audio tracks". Add the table `file_subtitles` as specified in `BACKEND_V2_SPEC.md` section 3.2 (with the expansion columns `kind`, `codec`, `is_default`, `position`, `extra`).
  2. `backend/scripts/migrate_v2.py` (new): applies the idempotent statements (`ALTER TABLE files ADD COLUMN IF NOT EXISTS audio_tracks JSONB`, and the table creation). It supports `--dry-run` and prints the before and after row count of `files`. The owner runs it after the backup (runbook B4). `init_db` keeps its boot behaviour; the new table is created by `create_all`.
  3. `backend/scripts/verify_schema.py`: report the V2 column and table as expected objects, so the pre-boot check (runbook B6) fails if the migration was not applied.
  4. Tests: `migrate_v2.py` run twice changes nothing; an existing row reads `audio_tracks = None`, and the API returns `[]`; `verify_schema` passes after the migration and fails before it.
- Files: `backend/app/models.py`, `backend/scripts/migrate_v2.py` (new), `backend/scripts/verify_schema.py`, `backend/tests/test_schema_migration.py`.
- Depends on: W3.3.0 (go), W3.3.1, owner approval of the column list (granted 2026-12-15).
- Gate: backend pytest, schema test, `verify_schema.py` on a copy of the database.
- Acceptance: the migration is idempotent; the API never returns `null` for `audio_tracks`; `verify_schema` checks the new objects.

#### W3.3.3 Probe at upload and a backfill script
- Steps:
  1. In `backend/app/bot.py` (after the file is stored), run the probe method chosen in W3.3.0 and write `audio_tracks` (`index`, `language`, `label`, `codec`, `channels`, `default`). Upload is never blocked by a failed probe: the row is saved with `[]`.
  2. `backend/scripts/probe_media.py` (new): backfills existing rows in batches of 5, with a pause between files; owner runs it off-peak.
- Files: `backend/app/bot.py`, `backend/app/services.py` (probe helper), `backend/scripts/probe_media.py` (new), tests.
- Depends on: W3.3.2.
- Gate: backend pytest with a fake probe; the script has a dry-run flag.
- Acceptance: a failed probe leaves the upload working; the backfill is resumable.

#### W3.3.4 Sidecar subtitles via the bot (W-D22 sidecar part, W-D23 link rule)
- Steps:
  1. In `backend/app/bot.py`, accept `.srt` and `.vtt` documents. Refuse other non-video files as today.
  2. Link the subtitle to a video by the rule in W-D23 (reply to the video, or the same base name in the same chat). If no video matches, reply with a clear message and store nothing.
  3. Forward the subtitle to the storage channel (as for videos) and insert a `file_subtitles` row with `source = sidecar`.
- Files: `backend/app/bot.py`, tests.
- Depends on: W3.3.2, W-D22 (sidecar part), W-D23.
- Acceptance: a `.srt` replied to a video creates one `file_subtitles` row for that video; a `.srt` with no matching video is refused with a message; other documents behave as before.

#### W3.3.5 Subtitle endpoint and audio choice (W-D21)
- Steps:
  1. `GET /api/files/{id}/subtitles/{sub_id}` (bearer, admin and guest): returns `text/vtt`. SRT is converted to WebVTT on the server; the server caches nothing on disk.
  2. `FileResponse` gains `audio_tracks` (list) and `subtitles` (list of `{id, label, language, source, default}`). Both are empty lists when unknown.
  3. Audio choice follows W-D21: (c) no endpoint; (a) no endpoint (browser-side); (b) `GET /api/stream/{id}?t=...&audio=N` remuxes the chosen track with ffmpeg `-map 0:a:N -c copy` (only if approved after the spike).
- Files: `backend/app/routers/files.py` (subtitle route), `backend/app/streaming.py` (only for W-D21 b), `backend/app/schemas.py`, tests.
- Depends on: W3.3.2, W3.3.4, W-D21.
- Gate: backend pytest; contract fixtures updated (W3.1.2 drift test must pass).
- Acceptance: an SRT subtitle returns valid WebVTT (test with a fixture file); a non-owned file returns 404; `FileResponse` lists match the fixture.

#### W3.3.6 Embedded subtitles (only if W-D22 = a)
- Steps: extract embedded text subtitle tracks once, at upload, to WebVTT with ffmpeg, and store them as `file_subtitles` rows with `source = embedded`. Image-based subtitles (PGS, VobSub) are skipped and not listed.
- Depends on: W3.3.0 (go for embedded), W-D22 = a.
- Acceptance: an MKV sample with one text track lists one subtitle; image-based tracks are not listed.

#### W3.4.1 Batch delete 207 is in the contract
- Files: `backend/tests/test_files_operations.py` (new test), `backend/tests/test_contract_fixtures.py`.
- Depends on: W3.1.2.
- Acceptance: a test with one failing Telegram delete asserts status 207 and the body lists the failed id.

#### W3.5.1 Paging regression test (guards C1)
- Files: `backend/tests/test_files_operations.py` (new test).
- Acceptance: `offset`/`limit` return the right slices; `page` in the response equals `offset // limit + 1`; the total is correct across three pages.

#### W3.6.1 Watched filter on the server (W-D11)
- Steps:
  1. Add `watch` to `GET /api/files` with values `all` (default), `unwatched`, `in_progress`, `watched`. The definitions use `WatchProgress` for the current user: `watched` = `completed` true; `in_progress` = not completed and `position > 0`; `unwatched` = no progress row, or `position = 0` and not completed. Confirm the completed threshold in the progress code (`routers/files.py` about line 233) and write it in the spec.
  2. Invalid value: 422.
- Files: `backend/app/routers/files.py`, `backend/app/services.py`, `backend/tests/test_files_operations.py`, `API_CONTRACT.md` (row for `watch`).
- Depends on: W-D11 (approved), W-D15.
- Gate: backend pytest.
- Acceptance: with a fixture of 3 watched, 2 in progress and 5 unwatched, each value returns the right set; pagination still holds.

#### W3.6.2 Library counts endpoint (W-D11)
- Steps: `GET /api/files/counts` (bearer) returns `{"all": n, "unwatched": n, "in_progress": n, "watched": n}` for the current user, honouring `search` and `file_type`. One aggregate query, with an index on `watch_progress (user_id, file_id)` (check it exists; add it in `init_db` if not).
- Files: `backend/app/routers/files.py`, `backend/app/database.py` (index only if missing), tests, `API_CONTRACT.md`.
- Depends on: W3.6.1.
- Acceptance: counts equal the list totals for each `watch` value; the query count per request is one (test with the SQL echo or a counter).

#### W3.7.1 Remove the legacy `FileUpdate` model (optional, needs approval)
- Files: `backend/app/schemas.py`.
- Acceptance: grep shows no reference; pytest passes unchanged.

### W4: Frontend cleanup (branch `W4/cleanup`)

**Read first:** audit section 6 (dead-code list); `web/src/lib/api.ts`; run the grep in each sub-task before deleting anything.

Goal: remove code the app no longer uses. Each removal is its own commit.

#### W4.1.1 Remove `LiveDevicesChip` if unused
- Files: `web/src/components/LiveDevicesChip.tsx`, `web/src/lib/__tests__/api.test.ts` (its import only).
- Depends on: W2 merged.
- Acceptance: the header still shows live devices; the component is deleted; grep finds no import.

#### W4.1.2 Remove the `Folder` type and `folder_id` from non-player code
- Files: `web/src/lib/api.ts`.
- Acceptance: typecheck passes; grep finds no `Folder` type outside `MediaPlayer.tsx`.

#### W4.1.3 Find unused code with the compiler
- Files: `web/tsconfig.json` (temporary `noUnusedLocals` run, not committed), the files found.
- Acceptance: the list of unused locals and exports is written to the PR. Each removal is its own commit.

#### W4.2.1 Remove unused URL helpers in `api.ts`
- Files: `web/src/lib/api.ts`.
- Depends on: W2.4.1.
- Acceptance: helpers with no caller are removed; typecheck and tests pass.

#### W4.3.1 Unused CSS report (report only)
- Files: none changed. The report goes in the PR.
- Acceptance: a list of CSS rules in `home.css` and `login.css` with no matching class. Removal is a later decision.

#### W4.4.1 Images and icons (done in PR #55; verify only)
- Status: **DONE in PR #55.** This sub-task re-checks the hashes in `ms-files-update.md` and that `web/index.html` links `/favicon.ico`. Change nothing unless the check fails.

### W5: Home screen to design v2 (branch `W5/home-v2`)

**Read first:** `V2_DESIGN_SPEC.md` sections 0, 1, 3 and 5; `design/hearth-home-v2.html` lines 65 to 73 (background), 896 to 960 (delete, stream limit, activation), 1085 to 1165 (loaders); `v2-spec/inventory-home.txt`; `v2-spec/copy-home.txt`.

Goal: the home screen matches `design/hearth-home-v2.html` at three viewports for admin and guest, with the design-only parts left out (W-D20).

Decisions needed: none open for W5.1 to W5.5 (all approved). W5.6 waits for W-D9.

#### W5.1.1 Canonical tokens applied to the home screen (W-D6)
- Files: `web/src/index.css` (home tokens only), `web/src/components/home/home.css`.
- Depends on: W1.4.1.
- Gate: full gates and visual suite (home).
- Acceptance: a test reads `design/hearth-home-v2.html` `:root` and `[data-theme="dark"]` values and compares them with the computed styles at the home root. No difference.

#### W5.2.1 Remove the Continue watching rail (W-D5)
- Steps:
  1. Delete the "Continue watching" block in `FileBrowser.tsx` (about lines 628 to 662 for its data and 908 to 955 for the rail). Keep any progress-cache patching that other parts use.
  2. Remove `useContinueWatching` (`api.ts` about line 936) only if nothing else imports it (grep first).
  3. Test: the page has no "Continue watching" text and makes no request to `/api/files/continue-watching`.
- Files: `web/src/components/FileBrowser.tsx`, `web/src/lib/api.ts`, tests.
- Depends on: none.
- Acceptance: no "Continue watching" text; no request to `/files/continue-watching` on the home page; typecheck and tests pass.

#### W5.2.2 Progress indicators in All Videos and resume from the card (W-D19)
- Steps:
  1. On each card with `last_pos > 0` and `completed` false, show a thin progress bar at the bottom of the thumbnail, width `last_pos / duration`, and a small "Resume" label (copy from `v2-spec/copy-home.txt` if present; otherwise owner copy). `completed` true shows a "Watched" mark.
  2. Activating the card starts playback at `last_pos` (confirm the player already resumes from the saved position; VERIFY ON STAGING).
  3. Uses only the fields `FileResponse` already sends (`last_pos`, `duration`, `completed`). No new request.
- Files: `web/src/components/FileBrowser.tsx` (card markup), `web/src/components/home/home.css`.
- Depends on: W5.2.1.
- Gate: unit tests; visual suite (home).
- Acceptance: a card with a saved position shows the bar at the right width; a completed card shows "Watched"; no extra request is made; a watched card resumes or restarts per the player's existing rule (recorded).

#### W5.3.1 Animated background as design v2 (W-D4; reverses E3.5.2)
- Steps:
  1. Port the three background fields from the design (`hearth-home-v2.html` lines 65 to 73): `bg-float-a` 34 s, `bg-float-b` 42 s, `bg-float-c` 50 s, `alternate ease-in-out infinite`; colours `--bg-a`, `--bg-b`, `--bg-c`, `--bg-dot`, `--bg-grain`; the dot grid and grain.
  2. Under `prefers-reduced-motion: reduce`, stop the drift.
  3. Test: animations exist on the three fields with the timings; with reduced motion they are `none`.
- Files: the home background component (`web/src/components/home/`), `web/src/components/home/home.css`.
- Depends on: none (W-D4 approved).
- Gate: visual suite; frame timing check.
- Acceptance: three drifting fields with the design's timings. With reduced motion on, nothing moves. Phone CPU check in W9.5.1.

#### W5.4.1 Corner loader (per design v2)
- Files: `web/src/components/loaders/CornerLoader.tsx` (new), `web/src/components/home/home.css`.
- Depends on: W5.1.1.
- Acceptance: matches the design's corner loader at phone and laptop; no layout shift of the header. The design's nesting and timings (180 ms, 1.6 s, 1.4 s rotation, 520 ms minimum) are implemented as written.

#### W5.4.2 Centre loader for site open and PIN-to-home (W-D7)
- Steps:
  1. Create `web/src/components/loaders/CentreLoader.tsx` (new): title, sub line, optional progress bar, `role="status"`, `aria-busy`. Show and hide follow the design (`centerShow`, `centerHide`, 180 ms fade on text change).
  2. Site open: show "Opening Hearth" / "Preparing your library" while the first library page loads (`App.tsx` boot state). Hide when the first page renders.
  3. PIN to home: show on a successful sign-in until the home screen is mounted.
- Files: `web/src/components/loaders/CentreLoader.tsx`, `web/src/App.tsx` (session transition only), `web/src/components/home/home.css`.
- Depends on: W5.4.1.
- Acceptance: visible while the library opens and during the PIN-to-home transition; removed when the first page renders; `aria-busy` true while visible. A test covers both.

#### W5.5.1 One delete dialog (W-D10)
- Files: `web/src/components/DeleteConfirmModal.tsx`, `web/src/components/FileBrowser.tsx`.
- Depends on: W2.3.1.
- Acceptance: single and batch delete use the same dialog with the design's copy (one or several). Cancel has focus first. Escape closes it. "Deleting…" shows while the request runs.

#### W5.6.1 Footer wording (W-D9)
- Files: `web/src/components/home/HomeFooter.tsx`.
- Depends on: W-D9 (approved 2026-12-15: `Hearth · Video Library`).
- Acceptance: the footer reads exactly `Hearth · Video Library` (copy test). The design's second footer line is not shipped.

#### W5.7.1 Visual match to design v2
- Files: `web/e2e/visual/home*.ts` (paths already point at `hearth-home-v2.html`).
- Depends on: W5.1 to W5.6.
- Gate: visual suite at tv, laptop and phone, admin and guest, with the 0.01% tolerance.
- Copy test: every string in `v2-spec/copy-home.txt` that is real (not design-only in `V2_DESIGN_SPEC.md` section 3) appears in the rendered app. Design-only entries are listed in the test with a reason.
- Acceptance: all pass, and the copy test passes. Any failure is fixed in the app, not by loosening the tolerance.

#### W5.7.2 Design-only parts absent (W-D20)
- Test: the rendered home has no "Preview tools" panel, no "Show short loading", "Show long loading", "Slow library load" or "Next load fails" button, and no stub toast "Now playing".
- Acceptance: the test passes.

#### W5.8.1 Manage, More sheet and Thumbnails switch (W-D1, scope lock amended)
- Files: `web/src/components/FileBrowser.tsx`, `web/src/components/home/` (sheet markup only).
- Acceptance: Manage shows the bar with "Select videos to delete." and the toasts "Manage videos is on · Select cards to delete." and "Manage videos is off."; the More sheet has Thumbnails for both roles; Thumbnails toasts are "Thumbnails on." and "Thumbnails off."

### W6: Login page (branch `W6/login-v2`)

**Read first:** `V2_DESIGN_SPEC.md` sections 0, 1, 2 and 5; `design/hearth-login-v2.html` script (`submit`, `startCooldown`, `setMode`); `API_CONTRACT.md` section 2; `v2-spec/copy-login.txt`.

Goal: the login screen matches `design/hearth-login-v2.html` and sign-in behaviour is unchanged.

#### W6.1.1 Canonical tokens applied to login (W-D6)
- Files: `web/src/components/login/login.css`, `web/src/index.css` (login tokens only).
- Depends on: W1.4.1.
- Acceptance: the login visual suite passes at three viewports; the copy test includes the ticker labels (W-D16: kept as designed). Minor colour differences from the home palette are allowed only where not noticeable (owner rule), and each one is listed in the PR.

#### W6.2.1 Centre loader on sign-in success (W-D7)
- Files: `web/src/components/login/LoginScreen.tsx`.
- Depends on: W5.4.2.
- Acceptance: the same centre loader as home shows between a successful sign-in and the home screen.

#### W6.3.1 Mask typed digits (W-D8)
- Files: `web/src/components/login/LoginScreen.tsx`, `web/src/components/login/loginText.ts`.
- Acceptance: typed digits show as dots; the value sent to the server is unchanged; a test checks the request body.

#### W6.4.1 Sign-in contract unchanged
- Files: tests only.
- Acceptance: the E2.2.2 tests pass with no change in their expectations (endpoints, body keys, 429 cooldown, `?code=` deep link). The cooldown copy follows the design's "Too many attempts. Try again in N seconds." (`V2_DESIGN_SPEC.md` section 6, row 7).

#### W6.5.1 Login visual and copy match
- Acceptance: login visual suite and copy test pass at tv, laptop and phone.

### W7: Media player (branch `W7/player`, needs exception #7)

**Read first:** `V2_DESIGN_SPEC.md` sections 4 and 6; `API_CONTRACT.md` sections 4.1 to 4.3; `HANDOFF.md` exception rules (lines 19 to 60 and 255 to 270); the line references in each sub-task. Keep a diff of `MediaPlayer.tsx` against `origin/frontend-production` at all times.

Goal: the player offers only what the backend supplies, matches the design, and keeps the behaviour the owner has approved. The file is frozen except for sub-scopes a to j below.

Sub-scopes (exactly these, recorded in HANDOFF by W1.5.1):
- **a.** Remove the prepare-renditions call and menu entry; remove the `renditions` read (C4).
- **b.** Quality list shows Auto (default) and Original only (W-D2).
- **c.** Audio section shows only with two or more tracks (W-D3, W-D21).
- **d.** Subtitles section shows only when the file has subtitles; default Off (W-D3, W-D22).
- **e.** Playback error card per design, with "Try again" and "Close" (W-D7).
- **f.** Stream URL comes only from `POST /api/playback/start`; no read of `file.stream_url` (C9).
- **g.** Phone lock unlocks by a single tap on the handle; the one-second hold is removed (W-D18).
- **h.** Picture-size menu shows the design's four options: Fill screen, 16:9, 4:3, Original (W-D17).
- **i.** Gestures follow the design (W-D18): +10 seek counter on the forward and back controls; brightness and volume steps of 5 with the transient level indicator; double-tap seek on phones; laptop volume slider on hover. W7.7.0 lists the exact changes from the current behaviour first.
- **Colour changes** (W-D6) are part of sub-scope "colours" and are listed as sub-scope j.

Decisions needed first: W1.5.1 (exception #7), W-D2, W-D3, W-D6, W-D7, W-D17, W-D18 (approved), W-D21 for sub-scope c, W-D22 for sub-scope d.

#### W7.1.1 Remove the prepare-renditions UI and the `renditions` read (sub-scope a, C4)
- Steps:
  1. Remove `prepareRenditions` (`MediaPlayer.tsx` about lines 2030 to 2045) and its menu entry. Remove the `renditions` memo (about line 1237) if nothing else reads it (grep first).
  2. Test: no network call to `/prepare`; grep finds no `renditions` read in the player.
- Files: `web/src/components/MediaPlayer.tsx`.
- Depends on: W1.5.1.
- Gate: player tests unchanged and passing.
- Acceptance: no call to `/prepare`; grep finds no `renditions` read.

#### W7.2.1 Quality list is Auto (default) and Original (sub-scope b, W-D2)
- Files: `web/src/components/MediaPlayer.tsx` (quality menu only).
- Acceptance: the list shows Auto (default) and Original; 1080p, 720p, 480p and 2160p are not shown; choosing either does not restart a stream that already plays the same file.

#### W7.2.2 Audio section (sub-scope c; W-D3, W-D21, W-D29)
- Steps:
  1. The section renders only when `serverAudio.length > 1` (about line 1014 of `MediaPlayer.tsx`). Keep that rule.
  2. Default: the track marked default, else the first.
  3. Until the spike approves switching (W-D21), the section is informational and read-only: each track shows its label, language and channels, the default is marked, and a short note says switching is not available yet. No control implies a switch that does not work.
  4. Test with zero, one and two tracks.
- Files: `web/src/components/MediaPlayer.tsx` (audio menu only).
- Depends on: W3.3.5 (data), W-D21 and W-D29.
- Acceptance: zero or one track shows no audio section and plays the default; two or more tracks show the read-only list with the default marked and the note.

#### W7.2.3 Subtitles section only when present, default Off (sub-scope d, W-D3, W-D22)
- Steps:
  1. Hide the subtitle section when the list is empty. Remove the copy at `MediaPlayer.tsx` line 1057 ("No subtitles for this file. Send a sidecar .srt to the bot…"). The design's empty copy is not used.
  2. Default selection is Off. Choosing a track loads it as a blob URL for `<track>` (the same approach as thumbnails; a `<track src>` cannot send the bearer header).
  3. Test: empty list hides the section; a list shows Off then the tracks; default Off.
- Files: `web/src/components/MediaPlayer.tsx` (subtitle menu and `<track>` only).
- Depends on: W3.3.5, W-D22.
- Acceptance: no subtitles means no section; with subtitles the list shows Off (default) and each track; choosing a track shows its cues.

#### W7.3.1 Playback error card per design (sub-scope e, W-D7)
- Steps:
  1. Find the error overlay (search "Something went wrong" in `MediaPlayer.tsx`, about line 2246). Restyle it to the design card (`hearth-mediaplayer-v2.html` error state).
  2. "Try again" restarts playback once. "Close" leaves the player. Keep the decode-error message for the decode case.
  3. The owner confirms the exact copy at review (W-D7 is approved for the card, not for the wording).
- Files: `web/src/components/MediaPlayer.tsx` (error overlay only).
- Depends on: W-D7 (approved).
- Acceptance: a playback error shows the design card; "Try again" restarts once; "Close" leaves the player.

#### W7.4.1 Stop reading `file.stream_url` (sub-scope f, C9)
- Steps:
  1. The `file.stream_url` read is at about line 1361 (`usePlaybackSession(activeId, file.stream_url, ...)`). The backend never sends `stream_url` on `FileResponse`.
  2. Change the call so the stream comes only from `POST /api/playback/start`. Keep `usePlaybackSession` behaviour identical; check its tests.
- Files: `web/src/components/MediaPlayer.tsx`.
- Depends on: W2.4.1.
- Acceptance: the stream URL comes only from `POST /api/playback/start`; no read of `file.stream_url`.

#### W7.5.1 Phone lock: click to unlock (sub-scope g, W-D18)
- Files: `web/src/components/MediaPlayer.tsx` (phone lock handle only), `web/src/lib/mobilePlayer.ts` if the hold timer lives there, `web/src/index.css` (existing `hp-lock-*` styles only).
- Depends on: W1.5.1; W-D18 (approved).
- Gate: lock tests updated only where they assert the hold; new tests added.
- Steps:
  1. Replace the one-second hold that unlocks (HANDOFF T13.8.1) with a single tap on the handle. The handle stays visible while locked.
  2. Keep the drag-to-pause and play on the handle, and the state-aware Pause or Play icon (T13.8.2). Keep the 32 px threshold and pointer safeguards.
  3. Remove the hold-progress copy only where the design text differs, and use the design's text from `v2-spec/copy-player.txt`.
- Acceptance: one tap on the handle unlocks; a hold no longer unlocks; drag-to-pause still works; TV and PC behaviour unchanged (VERIFY ON DEVICE).

#### W7.6.1 Picture-size menu: the design's four options (sub-scope h, W-D17)
- Steps:
  1. Replace the crop set in `MediaPlayer.tsx` (crop button, key `c`, `cropBtnRef` about line 1305) with four options: "Fill screen" (`cfill`), "16:9" (`r169`), "4:3" (`r43`), "Original" (`orig`). Default "Fill screen".
  2. The options are radio items with `aria-checked`, as in the design (`V2_DESIGN_SPEC.md` section 4.1).
  3. Keep key `c` cycling through the four options in the same order, unless the owner asks otherwise.
- Files: `web/src/components/MediaPlayer.tsx` (crop options and menu only).
- Depends on: W-D17 (approved).
- Acceptance: the menu lists exactly those four labels; the default is Fill screen; key `c` cycles them; the choice is stored in `hearth_player_prefs` only as an additive field (no rename).

#### W7.7.0 Gesture diff (sub-scope i, precondition)
- Steps: write, in the PR, a table that lists for each design gesture (`V2_DESIGN_SPEC.md` section 4.2) the current React behaviour and the change needed. The owner approves the table before W7.7.1 starts.
- Files: the PR description only.
- Acceptance: the table exists and the owner has approved it in writing.

#### W7.7.1 Gestures per design (sub-scope i, W-D18)
- Steps (after W7.7.0 approval):
  1. TV and laptop: each tap on forward or back adds 10 s to a visible counter (`+10`, `+20`, …); the counter restarts after about one second without a tap.
  2. Brightness and volume change in steps of 5, with a level indicator that hides after about one second.
  3. Laptop: the volume slider appears on hover.
  4. Phones: drag the left half for brightness, the right half for volume; double-tap a half to seek 10 seconds.
  5. Keep the playback state engine and the existing stream logic unchanged.
- Files: `web/src/components/MediaPlayer.tsx` (gesture handlers and their markup), `web/src/lib/mobilePlayer.ts` (if the gesture helpers live there).
- Depends on: W7.7.0 (owner approval of the diff).
- Gate: existing player tests updated only where they assert the old step sizes; new tests for +10, steps of 5, and double-tap seek.
- Acceptance: each gesture behaves as the table says; VERIFY ON DEVICE (phone) and VERIFY ON TV (Tizen).

#### W7.7.2 Colours to the canonical tokens (sub-scope j, W-D6)
- Files: `web/src/components/MediaPlayer.tsx` (class strings and colour values only).
- Depends on: W1.4.1.
- Gate: the colour-only diff check passes (no identifier, logic, import or export changed).
- Acceptance: the diff check passes; the palette matches the canonical tokens within the owner's tolerance.

#### W7.8.1 Speeds: keep ten (W-D17)
- Status: **no change.** The ten speeds (including 1.35) stay as HANDOFF T12.3 requires. Recorded so the design's nine speeds are not copied.

#### W7.9.1 Player tests for the approved behaviour
- Files: the existing player tests and new tests only.
- Acceptance: new tests cover the quality list, the audio and subtitle visibility rules, the error card, the picture-size menu, the gestures, the phone lock tap, and the exports and storage keys. Existing tests pass, except where a sub-scope changed their expectation (listed in the PR).

#### W7.9.2 Re-freeze and record
- Files: `HANDOFF.md` (one appended line).
- Acceptance: HANDOFF.md states exception #7 is closed and the file is frozen again.

### W8: Rebrand in the repo (branch `W8/rebrand`)

**Read first:** `docs/DEPLOYMENT.md`, `docs/RELEASING.md`, `deploy/README.md`, `.env.example`, `HANDOFF.md` rules 9, 13, 14 and the origin rules (around lines 139 and 160).

Goal: the user-visible identity is Hearth (name per W-D13). Nothing that is a backend identifier, storage key, environment variable name or deployed origin is renamed in this phase.

#### W8.1.1 User-visible name (W-D13)
- Files: `web/index.html` (title, meta), `web/public/manifest.webmanifest` (if present), `README.md` (heading only), `web/package.json` (`name` only if W-D13 says so).
- Depends on: W-D13 (display name).
- Acceptance: the page title and manifest use the approved name. Storage keys, environment names and backend identifiers are not renamed.

#### W8.1.2 Remaining `teleplay` references (inventory and change)
- Steps: run `grep -ri teleplay` on the branch; list each hit in the PR; change user-visible hits only (titles, docs headings, comments that users see). Origins stay (they are set in W10 and W11).
- Acceptance: the PR lists every hit and its decision (changed or kept, with the reason).

#### W8.1.3 Package name (W-D32)
- Files: `web/package.json` (`name` field), `web/package-lock.json` (the top-level `name` and the root package entry).
- Acceptance: `npm ci` succeeds; `npm ls --depth=0` reports `hearth`; no other name changes.

#### W8.2.1 Build-time API URL documented for the new origin
- Files: `docs/DEPLOYMENT.md` (section for Cloudflare Pages variables), `.env.example`.
- Acceptance: the doc names `VITE_API_URL` (backend host with `/api`) and says it is public and holds no secret.

### W9: Verification (on every branch, then the whole product)

**Read first:** section 4 (gates), `API_CONTRACT.md` section 7, `v2-spec/` copy files, section 6 below.

#### W9.1.1 Full gates on each PR head
- Acceptance: the section 4 gates pass; the results go in the PR.

#### W9.2.1 Visual suite for login, home (admin and guest) and player chrome
- Acceptance: all three viewports pass for each screen the phase touched.

#### W9.3.1 Live smoke on the production backend with a test account (VERIFY ON STAGING, W-D30)
- Depends on: a dedicated test account on the production backend, with test data kept separate from normal use (no credentials in the repo).
- Acceptance checklist, all must pass: family code sign-in; guest PIN sign-in; the library loads pages 1 to 3 with no duplicates; search finds a file on page 3; the watched, unwatched and in-progress chips show server counts; progress bars show on cards with a saved position; resume from a card; thumbnails load with the switch on and make no requests with it off; subtitles and audio options show only when the file has them; playback start, heartbeat and stop; a third device gets the device-limit 409; single delete; batch delete with one forced failure shows "failed" for that file; logout.

#### W9.4.1 Browser and device matrix (W-D12; VERIFY ON DEVICE and VERIFY ON TV)
- Targets: Chrome (desktop), Edge (desktop), Android Chrome, Samsung Internet Browser, Samsung Tizen TV browser. No Firefox.
- The Samsung TV model and Tizen version are not in the project docs. They are recorded when the first device test runs. They do not block development.
- This is also where W-D26 is decided: the oldest TV the owner has shows whether the design CSS needs a fallback or a higher floor.
- Acceptance: each target is tested by hand; results are recorded with device, browser version and, for the TV, model and Tizen version. Any failure blocks launch until fixed or W-D26 is recorded.

#### W9.5.1 Performance and bandwidth
- Acceptance: phone tap response under 150 ms with a 4x CPU slowdown; the animated background holds a steady frame rate on a mid-range phone (measured and recorded); with thumbnails off, zero thumbnail requests; the first page loads without the thumbnails blocking it.

#### W9.6.1 Boundary check on every PR
- Acceptance: `git diff --stat` for `backend` and `deploy` lists only files of approved sub-tasks; `MediaPlayer.tsx` changes only in W7 sub-scopes.

### W10: Cloudflare migration to `hearth.pages.dev` (owner steps; agent writes the runbook)

**Read first:** `docs/RELEASING.md`, `docs/DEPLOYMENT.md`, `web/_redirects` (23 bytes, current SPA redirect), `web/package.json` scripts.

Goal: the new frontend runs from a fresh Cloudflare Pages project named for Hearth at `hearth.pages.dev`, is verified, and the TelePlay Pages project and any Workers are retired as W-D13 says. The agent writes the runbook and checks; the owner runs the dashboards.

#### W10.0.1 Runbook written (agent)
- Status: **DRAFT written in revision 3** (`docs/frontend/MIGRATION_RUNBOOK.md`, parts A and D). Owner review in the PR; the file is updated after any change to the Cloudflare settings.
- Files: `docs/frontend/MIGRATION_RUNBOOK.md` (new, the Cloudflare and VPS steps, placeholders only).
- Acceptance: the runbook lists every step with the exact setting (project name, production branch, root directory `web`, build command `npm run build`, output directory `dist`, variables, `_redirects`, headers), and every check. No secret appears.

#### W10.1.1 Inventory of the account (W-D24; answered 2026-12-15)
- Answer: Pages projects: `teleplay.pages.dev` only. Workers: none. The TelePlay deployment is untouched until the migration is validated.
- Acceptance: runbook section A1 records the answer. No further action needed.

#### W10.2.1 Create the Hearth Pages project (owner)
- Steps: create the project `hearth` (`hearth.pages.dev`) connected to `EaruvaTeja/TelePlay`; production branch `main` (W-D24); build command `npm run build`; root directory `web`; output directory `dist`; environment variable `VITE_API_URL` set to the backend's `/api` URL (public value, no secret); preview branches enabled; `NODE_VERSION=20` (`package.json` requires Node `>=18`; the repository has no `.nvmrc`).
- Acceptance: the first build succeeds and the preview loads.

#### W10.2.2 Routing, caching and headers verified (VERIFY ON STAGING)
- Checks: deep links (for example `/?code=…` is not used for auth in the test; use the sign-in page path) return the SPA; `index.html` is not cached long; hashed assets are cached long; `_redirects` and any `_headers` file behave as written.
- Acceptance: each check is recorded in the runbook with the result and the date.

#### W10.2.3 Security headers file (W-D31)
- Files: `web/public/_headers` (new).
- Content (baseline):
  ```
  /*
    X-Content-Type-Options: nosniff
    Referrer-Policy: strict-origin-when-cross-origin
    X-Frame-Options: DENY
    Permissions-Policy: camera=(), microphone=(), geolocation=()
    Cross-Origin-Opener-Policy: same-origin
  /assets/*
    Cache-Control: public, max-age=31536000, immutable
  ```
  The `index.html` cache policy stays as Cloudflare Pages sets it, checked in runbook A3.
- Compatibility: older TV browsers ignore headers they do not know. `X-Frame-Options: DENY` is safe because the app is not embedded. Playback and blob loads must still work (W9.4.1).
- Acceptance: `curl -sI` shows each header on `hearth.pages.dev`; the app signs in, loads, plays and loads thumbnails on each target browser.

#### W10.2.4 Content-Security-Policy in report-only mode (W-D31)
- Files: `web/public/_headers` (one more header line).
- Policy: `default-src 'self'`; `img-src 'self' blob: data:`; `media-src 'self' blob:`; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `font-src 'self' https://fonts.gstatic.com`; `connect-src 'self' <backend origin from VITE_API_URL>`; `script-src 'self'`. Sent as `Content-Security-Policy-Report-Only`, so nothing is blocked in this release.
- Why report-only: React inline styles and the Google Fonts links need the exceptions above. The owner reviews console violations over one release cycle before enforcement; enforcement is a later sub-task.
- Acceptance: the header is present; a full run of the W9.3 checklist shows no unexpected blocked resources in the console.

#### W10.3.1 Frontend to backend communication verified (VERIFY ON STAGING)
- Checks: CORS preflight from `https://hearth.pages.dev` and the preview origin is accepted with `Access-Control-Allow-Credentials` where used; the origin is added to `CORS_ORIGINS` on the staging backend (owner); the request order in the browser shows no CORS error.
- Acceptance: the sign-in, library, playback and logout calls succeed from `hearth.pages.dev`.

#### W10.4.1 Retire the TelePlay Pages project and Workers (W-D13; owner)
- Steps: after W10.3.1 passes and the owner accepts the new site, follow W-D13 (redirect for N days or remove at once). Remove the Workers listed "retire" in W10.1.1. Keep `teleplay.pages.dev` in `CORS_ORIGINS` until the redirect period ends.
- Acceptance: the TelePlay project and listed Workers are gone (or redirecting, per W-D13); the runbook records the date.

### W11: VPS release and integration (owner steps; agent writes the runbook)

**Read first:** `deploy/README.md` (section 4 and security requirements), `deploy/hearth.service`, `deploy/Caddyfile`, `docs/DEPLOYMENT.md`, `HANDOFF.md` deploy canon (around line 126) and the rollback rules (around line 158).

Goal: the backend release that contains W3 is deployed to the VPS from a reviewed tag, its origins point at `hearth.pages.dev`, and the whole flow is verified. The owner creates the tag and runs every VPS command.

#### W11.0.1 Release runbook written (agent)
- Status: **DRAFT written in revision 3** (`docs/frontend/MIGRATION_RUNBOOK.md`, parts B and C), checked against `deploy/README.md`, `docs/RELEASING.md` and `deploy/backup-neon.sh`.
- Files: `docs/frontend/MIGRATION_RUNBOOK.md` (VPS section).
- Acceptance: lists the tag name (W-D25), the steps in order (below), and the rollback.

#### W11.1.1 Tag the merged release (owner, W-D25)
- Steps (owner): after W12's merge to `main`, `git checkout main && git pull && git rev-parse HEAD && git tag <W-D25 name> && git push origin <tag>`. The agent does not tag.
- Acceptance: the tag exists on the merged commit, and the owner records its SHA in the runbook.

#### W11.2.1 Back up the database before the schema change (owner)
- Steps: take a Neon branch or a logical export of the production database; record the time and size. Keep it until W11.6.1 passes.
- Acceptance: the backup exists and is recorded (no connection string in the repo).

#### W11.2.2 Check out the tag on the VPS (owner)
- Steps: `sudo -u hearth git -C /opt/hearth/app fetch --tags`, then `checkout --detach <tag>`, as in `docs/RELEASING.md`. Record the previous SHA before the checkout.
- Acceptance: the VPS is on the tag; the previous SHA is recorded for rollback.

#### W11.3.1 Settings and origins (owner)
- Steps: in the environment file outside the checkout (never in git), set `CORS_ORIGINS` to `https://hearth.pages.dev` (plus the preview origin pattern in the owner's list) and, while W-D13 keeps it, `https://teleplay.pages.dev`; set `WEB_BASE_URL` to the new origin; confirm `VITE_API_URL` is what W10.2.1 set. Do not print the file.
- Acceptance: the owner confirms the keys exist (names only, no values in any log).

#### W11.4.1 Restart and health (owner)
- Steps: `sudo systemctl restart hearth`; `curl -fsS http://127.0.0.1:8000/health/ready` over SSH (loopback); `sudo journalctl -u hearth -n 50 --no-pager` (check for errors and for the `init_db` ALTER messages).
- Acceptance: health ready; no error in the journal; the schema ALTERs ran once.

#### W11.5.1 CORS and API checks from the new origin (VERIFY ON STAGING)
- Checks: the preflight from `https://hearth.pages.dev` returns the origin and credentials header; from any other origin it does not.
- Acceptance: results recorded in the runbook.

#### W11.6.1 Flow regression on production data (VERIFY ON STAGING, then the live site)
- Checklist: sign-in (family and guest); library pages and search; the watched, unwatched and in-progress counts; progress bars and resume; thumbnails with the switch on and off; playback, heartbeat and stop; device limit; audio and subtitle options on a file that has them and on one that does not; single and batch delete; logout.
- Acceptance: every item passes; each result is recorded with the file name used and the date.

#### W11.7.1 Backfill of audio data (owner, optional, off-peak)
- Steps: run `backend/scripts/probe_media.py --dry-run`, then the live run in batches (W3.3.3).
- Acceptance: the count of files probed and failed is recorded.

### W12: Launch and after launch

**Read first:** `docs/RELEASING.md`, `HANDOFF.md` (rules 13 and 14; the rollback rule about the previous SHA).

#### W12.1.1 Final preview check
- Acceptance: all W phases are merged into `frontend-production`; the preview passes the W9.3 checklist; the owner signs off.

#### W12.1.2 Merge to `main` (owner only)
- Action: the owner merges `frontend-production` into `main`. Cloudflare deploys `main` to the production origin (per W-D24).
- Acceptance: the production site loads and passes the W9.3 checklist (run by the owner).

#### W12.2.1 Rollback plan written and rehearsed
- Files: `docs/frontend/MIGRATION_RUNBOOK.md` (rollback section).
- Acceptance: steps written: (1) revert the merge commit on `main`; (2) switch Cloudflare to the previous deployment; (3) on the VPS, check out the recorded previous SHA and restart; (4) because `init_db` only adds nullable columns and a table, an older backend still runs against the new schema, so do not drop columns during rollback. The steps are written before launch.

#### W12.3.1 Seven-day watch after launch
- Acceptance: for seven days the owner checks the error rate, rate-limit (429) events and device-limit events. Logs must not contain query strings on `/api/stream/*` (HANDOFF rule).

#### W12.3.2 Docs closed
- Files: `docs/frontend/FRONTEND_PROGRESS.md`, `docs/frontend/FRONTEND_UPDATE_PLAN.md` (status line), this file.
- Acceptance: every W box is ticked with its PR link; the E-plan and W-plan state "complete" with the launch date.

## 6. "Backend integration is perfect" means

The frontend and backend agree on every call, field and status code, and a test fails if they drift. Concretely:

1. Every frontend endpoint in the audit's table has a backend route with the same path, method, parameters and body (C1 to C8 fixed).
2. Every field the frontend reads is in a committed contract fixture generated from the backend's models (W3.1, W2.6).
3. Every status code the frontend handles (200, 204, 207, 404, 409, 429, 500) is tested on the backend (W3.4) and on the frontend (W2.3).
4. Paging, search, watched filter, counts and thumbnail behaviour each have a backend test and a frontend test (W3.5, W3.6, W2.1, W2.2).
5. Audio tracks and subtitles come from the backend data (W3.3) and the player shows them only when present (W7.2).
6. A live smoke run with a test account on the production backend covers the whole flow (W9.3), and the same checklist runs on the production origin after the migration (W11.6).

## 7. Risks and rollback

| Risk | Mitigation |
|---|---|
| Owner decisions change after a phase starts | Each phase lists its decisions. A changed decision reopens only the phases it lists. |
| Media probing exceeds the 512 MB VPS budget or the disk | W3.3.0 spike first, with a go or no-go. If no-go, audio and subtitle lists stay hidden and W3.3.2 to W3.3.6 are not released. |
| Downloading media from Telegram for probing is slow | Probe at upload with a time limit; a failed probe saves the row with empty lists. Backfill off-peak (W11.7.1). |
| Schema change on the live Neon database | Idempotent `ALTER ... IF NOT EXISTS` in `init_db`, tested twice; backup before deploy (W11.2.1); nullable columns only. |
| Watched counts are slow on the free database tier | One aggregate query per request, with an index (W3.6.2). Measured on the production backend with a test account before W5.2 ships. |
| Cloudflare Workers exist that the repo does not show | Inventory from the dashboard first (W10.1.1). Nothing is deleted until listed. |
| Old origin breaks when the new one is added | `teleplay.pages.dev` stays in `CORS_ORIGINS` until the owner retires it (W-D13). |
| Visual tests fail after the home design changes | Expected. They are fixed in the app. The tolerance is not loosened. |
| Old TV browsers do not support the design CSS (oklch, color-mix, :has); the project guardrail asks to preserve old-Tizen compatibility | Measured on the owner's TV in W9.4.1; fallback or floor decided then (W-D26). Not blocking development. |
| A W task reverts an earlier fix | Each phase lists the tests it must keep passing. |

Rollback for each sub-task is `git revert` of its commit on its branch before merge. After merge, revert the PR's merge commit on `frontend-production`. Deployment rollback is in W12.2.1.

## 8. Out of scope

- Transcoding and any second stream quality beyond the remux option in W-D21 (b), and only if that option is approved.
- Android, public links, QR, folders, rename and move.
- Any change to `main`, any tag, any deploy and any VPS command by the agent.
- Bot features beyond the subtitle sidecar and the probe in W3.3.
- The design's preview and demo tools (W-D20).

# End-to-end plan (W-plan): backend, frontend and designs to launch

Status: **PLAN.** No code changed by this document.
Date: 2026-12-15. Base: `frontend-production` at `c20ee65`.
Evidence: `END_TO_END_AUDIT.md` (findings C1 to C10 and design gaps are cited there).
Tracker: `FRONTEND_PROGRESS.md`, section "W-plan". Task IDs in this file and the tracker must match.
Supersedes: the E-plan (`FRONTEND_UPDATE_PLAN.md`) where it is marked in that file. The E-plan remains the record of what was built.

## 0. Rules

1. **Task IDs.** Phases are `W1` to `W10`. Sub-tasks are `W<n>.<x>.<y>`, for example `W2.1.1`. Every sub-task is one commit with the message `W<n>.<x>.<y>: <short description>`.
2. **Branches and PRs.** One branch and one PR per phase: `W<n>/<short-name>`, PR title `W<n>: <name>`, base `frontend-production`. The owner reviews and merges. The agent never merges. Nothing is pushed to `main`.
3. **Decisions first.** No phase starts until the decisions it depends on are approved (section 2). Each phase lists its decisions.
4. **Backend boundary.** `backend/` and `deploy/` change only where a task says so and its decision is approved. Tests-only changes to `backend/tests/` and `backend/scripts/` need decision W-D15. Any other backend change needs its own approval, recorded in this file.
5. **Frozen player.** `web/src/components/MediaPlayer.tsx` changes only in W7, after owner exception #7 is recorded in `HANDOFF.md`. Each change in W7 is a named sub-scope. Exports and the keys `hearth_player_prefs` and `hearth_device_id` do not change.
6. **Storage keys.** Existing keys are unchanged. New keys: `hearth_theme`, `hearth_thumbs` (already in use). No others without approval.
7. **Gates.** Every branch runs the full gate set (section 4) before its PR. A failed gate stops the phase. A gate is never skipped or weakened.
8. **Secrets.** No token, PIN, code, password or staging URL with credentials goes into the repo, a commit message, a PR or a log.
9. **Evidence labels.** Each result is marked `CONFIRMED` (run or seen), `VERIFY ON STAGING`, `VERIFY ON DEVICE` or `VERIFY ON TV`. A previous run is not evidence for a new commit.
10. **Read before coding.** Each phase lists "Read first". Start with `START_HERE.md`. Use the spec and contract files, not memory.

## 1. What must change (from the audit)

| Audit ID | Problem | Fixed by |
|---|---|---|
| C1 | Paging params don't match (`page`/`per_page` vs `offset`/`limit`); Load more never ends | W2.1 |
| C2 | Thumbnails request a route that doesn't exist; always fall back to art | W2.2 |
| C3 | Batch delete shows success on a 207 partial failure | W2.3 |
| C4 | "Prepare qualities" route missing; `renditions` read by the player | W7.1 |
| C5 | Audio tracks and subtitles have no data source | W-D3, W3.3 |
| C6 | Search and watched filter see only loaded files | W2.1.3, W-D11 |
| C7 | Bot info reads four shapes | W2.5 |
| C8 | Playback start types don't match the backend | W2.4 |
| C9 | Legacy folder and stream fields | W4, W7.4 |
| Design | Home v2 removes Continue watching, uses animated background, has loaders and one delete dialog | W5 |
| Design | Two token systems across login, home and player | W1.4, W5.1, W6.1, W7.5 |
| Scope | Search, multi-select, Quality Auto/Original, audio and subtitles conflict with HANDOFF scope lock | W1.1, W-D1 to W-D3 |

## 2. Owner decisions

Status column: `OPEN` means the owner must decide before the listed phase starts. `REC` gives the agent's recommendation. Nothing in `OPEN` is decided by the agent.

| ID | Decision | Options | REC | Blocks | Status |
|---|---|---|---|---|---|
| W-D1 | Amend the HANDOFF scope lock for home features already built and approved: server search, Manage with batch delete, Thumbnails switch, theme toggle, Add sheet | (a) amend; (b) remove those features | (a) amend, recorded in HANDOFF.md | W1.1.2, W2.1.3, W5 | OPEN |
| W-D2 | Quality "Auto" and "Original" when there is no transcoding. Both can only play the stored file. | (a) keep both labels, both play the stored file, and say so in the UI copy; (b) show only "Original" | (a) | W7.1.2 | OPEN |
| W-D3 | Audio tracks and subtitles data | (a) build detection and `.srt` sidecar support now (backend and bot change; needs ffprobe on a 512 MB VPS); (b) ship the sections hidden and build later | (b) for launch | W3.3, W7.2 | OPEN |
| W-D4 | Home background: animated as in design v2 (replaces static blobs in E3.5.2) | (a) animated; (b) static | (a), owner already said "keep the same bg" | W5.3 | OPEN (confirm) |
| W-D5 | Remove the Continue watching rail (design v2 has none; matches H-plan D10) | (a) remove; (b) keep | (a) | W5.2 | OPEN |
| W-D6 | Canonical colour tokens for login, home and player | (a) home v2 palette for all three (login must be re-matched); (b) login's oklch palette for all three (home must be re-matched); (c) keep each screen's own | (a), because the home is the main screen and is the latest final design | W1.4, W5.1, W6.1, W7.5 | OPEN |
| W-D7 | Playback error card ("Try again" / "Close") and centre loader for sign-in and session transitions | recorded from owner decision 1 | as decided | W5.4, W6.2, W7.3 | APPROVED (2026-12-15) |
| W-D8 | Mask typed PIN and code digits on the login screen (H-plan D8) | (a) mask; (b) show | (a) | W6.3 | OPEN |
| W-D9 | Footer wording (H-plan D11) | owner to supply final text | n/a | W5.6 | OPEN |
| W-D10 | One shared delete dialog for single and batch delete (H-plan D12) | (a) one dialog; (b) two | (a) | W5.5 | OPEN |
| W-D11 | Watched and unwatched filter over the whole library | (a) add a backend `completed` filter (small backend change, needs W-D15 approval); (b) load all pages client-side (cost grows with the library) | (a) | W2.1.3 | OPEN |
| W-D12 | Minimum browsers and TV firmware for launch (designs use `oklch`, `color-mix`, `:has`, `backdrop-filter`) | owner to name the Samsung Tizen version and the browsers to support | n/a, needed for W9.4 | W9.4, W5, W6, W7 | OPEN |
| W-D13 | Final name ("Hearth Play") and what happens to `teleplay.pages.dev` after the move (keep as redirect, or retire) | owner | redirect for a period, then retire | W8.1, W8.5 | OPEN |
| W-D14 | PR #60 (H-plan, docs only, based on the old head): close as superseded | (a) close; keep its branch; (b) keep open | (a). **Done:** PR #60 is closed, not merged; branch `docs/home-corrections-plan` kept. | none (docs) | APPROVED (PR #60 closed) |
| W-D15 | Backend changes allowed in W3: tests-only and scripts (`backend/tests/`, `backend/scripts/`), and the W-D11 filter | (a) approve tests-only now; feature changes need their own approval | (a) | W3.1, W3.4, W3.5 | OPEN |
| W-D16 | Login background ticker chips use real actor and film names (for example "Prabhas films", "Allu Arjun films"). E3.0.1 forbids real names in the home fixture. | (a) replace with generic labels; (b) keep as designed | (b) keep as designed. **Owner decision 2026-12-15: keep as is.** The E3.0.1 rule covers the home fixture only; this approval covers the login ticker decoration. | W6.5.1 (copy test includes the ticker labels) | APPROVED (keep as designed, 2026-12-15) |
| W-D17 | Player speeds and crop set. Design: nine speeds (no 1.35) and crop set Fill screen, 16:9, 4:3, Original. React: ten speeds including 1.35 (HANDOFF T12.3) and a crop button (key c). | (a) keep ten speeds; (b) match the design nine | (a) **Owner decision 2026-12-15: keep ten speeds.** Crop set: still OPEN, see the question list in the progress file. | W7.1.2 (crop part), W7.5.1 | PARTLY APPROVED: speeds keep 10 (2026-12-15); crop set OPEN |
| W-D18 | Phone player lock and design-only parts. The design unlocks the phone lock by tapping the handle; React (HANDOFF T13.8.1) holds for one second. The home "Preview tools" panel, palette sheet and state labels are design-only. Other design gestures (+10 seek counter, brightness and volume steps of 5, double-tap seek) are not yet decided. | (a) phone lock: click to unlock, as the design; (b) keep the one-second hold | (a) **Owner decision 2026-12-15: phone lock unlocks by click (tap the handle), as the current design.** Preview tools and the other gestures: OPEN, see the question list in the progress file. | W7.5.2 (phone lock), W5.7.1, W7.6.1 | PARTLY APPROVED: click to unlock (2026-12-15); preview tools and other gestures OPEN |

Decisions W-D16 to W-D18 were added after the design review (see `V2_DESIGN_SPEC.md` section 6). Approved decisions from the E-plan stay in force: D1 (Playwright dev dependency), D2 (player colour exception, now superseded by W-D6 and exception #7), D3 (login background animation), D4 (flame logo), D5 and D7 (Thumbnails switch for both roles), D6 (player design file).

## 3. Phases, order and PRs

```
W1 decisions and docs  -->  W2 contract (frontend)  --+-->  W4 cleanup
        |                                             |
        +--> W3 backend tests (and W3.3 if W-D3=a)  --+
        |                                             v
        +--> W1.4 tokens -----------------------> W5 home  --> W6 login
                                                      |
   owner exception #7 (W1.5) --> W7 player ---------+
                                                      v
                                    W8 rebrand and domain --> W9 verify --> W10 launch
```

- **W1** is the docs PR for this plan (this PR). It needs owner approval of the decisions before W2 starts.
- **W2** and **W3.1** can run in parallel once W-D15 is approved. W2.6 reads the fixtures made in W3.1.1.
- **W4** follows W2 (the code it removes is no longer used by W2).
- **W5** and **W6** need the token decision (W-D6) and W2.
- **W7** needs exception #7 (W1.5) and W-D2 and W-D6.
- **W8** can start after W5 and W6, because it touches the same CSS and text.
- **W9** runs on every branch and once more on the final preview.
- **W10** is owner-only at the merge to `main`.

## 4. Gates (every branch)

1. `npm run typecheck` in `web/` passes.
2. `npm run lint` passes with `--max-warnings 0`.
3. `npx vitest run` passes. The count must not go down (baseline 88 at `c20ee65`).
4. `npm run build` passes.
5. Backend `pytest` passes (baseline 230 at `c20ee65`). Count must not go down.
6. Contract drift check (from W3.1.2) passes once it exists.
7. Visual suite passes for the screens the phase touches, at tv 1920x1080, laptop 1280x800 and phone 390x844 at 2x (E-plan section 2, 0.01% tolerance). Not required before W5.
8. Boundary check: `git diff --stat origin/frontend-production...HEAD -- backend deploy` lists only the files the phase allows. `MediaPlayer.tsx` changes only inside its exception #7 sub-scopes (W7).

## 5. Tasks

Each sub-task lists its files (allow-list), its dependencies, its gate and its acceptance test. A sub-task is done only when its acceptance test passes and its box is ticked in the tracker.

### W1: Decisions and governance (branch `W1/end-to-end-plan`, this PR)

**Read first:** `END_TO_END_AUDIT.md`, this file section 2, `START_HERE.md`.

#### W1.1.1 Owner decisions recorded
- Files: `docs/frontend/END_TO_END_PLAN.md`, `docs/frontend/FRONTEND_PROGRESS.md`.
- Depends on: owner review of section 2.
- Acceptance: every decision W-D1 to W-D15 has status APPROVED or OPEN with the owner's answer copied in. No agent-made decision is marked APPROVED.

#### W1.1.2 Scope-lock amendment recorded (after W-D1)
- Files: `HANDOFF.md` (one appended line, dated, with the owner's approval text).
- Depends on: W-D1 approved.
- Acceptance: HANDOFF.md states which home features are allowed, and no other line changes.

#### W1.2.1 Baseline recorded
- Files: `docs/frontend/END_TO_END_AUDIT.md` (section 1 only).
- Acceptance: the baseline numbers (backend 230, web 88, typecheck, lint, build) match a fresh run on the PR head. Any difference is recorded before the PR is opened.

#### W1.3.1 PR #60 handled (W-D14)
- Status: **DONE.** PR #60 is closed, not merged. Branch `docs/home-corrections-plan` is kept. Its decisions map to this plan as follows: D8 (mask typed digits) to W-D8; D9 (Thumbnails inside Manage) is superseded by the approved D5 and D7 (Thumbnails switch in the header and the More sheet); D10 (remove Continue watching) to W-D5; D11 (footer wording) to W-D9; D12 (one delete dialog) to W-D10.
- Acceptance: PR #60 is closed (checked) and the branch still exists.

#### W1.4.1 Canonical token source chosen (after W-D6)
- Files: `docs/frontend/FRONTEND_DESIGN_TOKENS.md` (rewritten to the chosen source, with the values copied from that design file, and a note that the old v5 values are history).
- Acceptance: each token in the doc has a value copied from the chosen design file and the line number it came from. A test in W5.1.1 reads that file and compares.

#### W1.5.1 Owner exception #7 recorded (before W7)
- Files: `HANDOFF.md` (one appended line), `docs/frontend/END_TO_END_PLAN.md` (sub-scope list in W7).
- Depends on: owner approval of the W7 sub-scopes.
- Acceptance: HANDOFF.md lists sub-scopes a to g exactly as W7 names them, and states that the file is re-frozen when W7 merges.

### W2: Contract alignment, frontend side (branch `W2/contract-alignment`)

**Read first:** `API_CONTRACT.md` sections 0, 1, 3 and 4 (every frontend call); audit findings C1 to C3, C7, C8; `web/src/lib/api.ts`; `web/src/components/FileBrowser.tsx` lines 575 to 620 and 640 to 720.

Goal: every frontend call matches the backend as it is today. No backend change.

#### W2.1.1 Paging sends `offset` and `limit` (fixes C1)
- Steps:
  1. Change `fetchFiles` (`web/src/lib/api.ts`, about line 740) to send `offset = (page - 1) * perPage` and `limit = perPage`. Do not send `page` or `per_page`.
  2. Send `search` only when the trimmed text is non-empty, and `file_type` only when not "all".
  3. Keep `normalisePage` (about line 476) reading `files`, `total`, `page` and `per_page` from the response. `page` is returned by the server but is no longer used to decide "has more".
  4. Tests in `web/src/lib/__tests__/api.test.ts`: page 1 sends `{offset: 0, limit: 24}`; page 2 sends `{offset: 24, limit: 24}`; neither request has `page` or `per_page`.
- Files: `web/src/lib/api.ts` (`fetchFiles`, `FilesQuery`), `web/src/lib/__tests__/api.test.ts`.
- Depends on: W1.1.1.
- Gate: unit tests.
- Acceptance: a test captures the request and shows `offset` and `limit` are sent and `page` and `per_page` are not.

#### W2.1.2 Load more ends at the total (fixes C1)
- Steps:
  1. In `FileBrowser.tsx` (about lines 580 to 610) replace the `page` based "has more" with `hasMore = allFiles.length < total`, where `total` is taken from the last response.
  2. The next request uses `offset = allFiles.length`. Keep the de-duplication by id.
  3. Changing search or the file type clears `allFiles` and starts again at offset 0 (the query key includes those values).
  4. Test with 50 fixture files: three requests, 50 unique ids, and the Load more button is gone after the last page.
- Files: `web/src/components/FileBrowser.tsx` (pagination block only, around lines 580 to 610 and 850 to 865), e2e fixture.
- Depends on: W2.1.1.
- Gate: unit or e2e test.
- Acceptance: with a fixture of 50 files, three Load more steps show 50 unique files, the button disappears at the end, and no file appears twice.

#### W2.1.3 Search and type filter run on the server (fixes C6)
- Steps:
  1. Add a small debounce helper (new file `web/src/lib/useDebouncedValue.ts`, allowed in this task) with a 250 ms delay.
  2. Pass the debounced `search` to `useFiles`. The server does the filtering.
  3. Keep the watched/unwatched/in-progress chips client-side on loaded items until W-D11 is decided. Show a note only if W-D11 is still open.
  4. Test: typing "night" sends one request with `search=night` after the pause; a file that is only on page 3 appears.
- Files: `web/src/lib/api.ts` (add `search` and `file_type` to `fetchFiles`), `web/src/components/FileBrowser.tsx` (search input wiring only).
- Depends on: W2.1.1, W-D1.
- Gate: unit tests.
- Acceptance: typing sends `search` after a 250 ms pause; a file that is on page 3 is found; the watched and unwatched chips stay client-side until W-D11 is decided.

#### W2.2.1 Thumbnails use the payload's `thumbnail_url` (fixes C2)
- Steps:
  1. Use `file.thumbnail_url` from the payload (`/api/stream/{id}/thumbnail`). Pass it to the existing blob loader. The axios client already has the `/api` base, so use the same path resolution as `resolveBackendPath` (`api.ts` line 73), which keeps `/api/...` paths.
  2. Do not call `/files/{id}/thumbnail` anywhere (`api.ts` line 835 is the bug to remove).
  3. Read `hearth_thumbs` (default on). When off, no thumbnail request is made and the generated art shows.
  4. Keep the LRU cache of 128 blob URLs and revoke evicted URLs.
  5. Tests: request URL equals the payload path; switch off gives zero requests; a 404 shows art without a toast.
- Files: `web/src/lib/api.ts` (`getThumbnailUrl`, its caller type), `web/src/components/FileBrowser.tsx` (card thumbnail call only).
- Depends on: W2.1.1.
- Gate: unit tests.
- Acceptance: the request URL equals the `thumbnail_url` in the payload; no request is made to `/files/{id}/thumbnail`; with the Thumbnails switch off there are zero thumbnail requests; a 404 shows generated art without an error toast.

#### W2.2.2 Thumbnail failures are quiet
- Files: `web/src/lib/api.ts`.
- Depends on: W2.2.1.
- Gate: unit tests.
- Acceptance: a failed thumbnail is retried at most once per page load and does not show a toast.

#### W2.3.1 Batch delete reads the 207 body (fixes C3)
- Steps:
  1. Change `deleteFiles` (`api.ts` line 767) to return the response body: `{deleted, failed_telegram, failed_db, message}`. A 200 and a 207 are both results; a 4xx or 5xx is an error.
  2. In the batch handler (`FileBrowser.tsx` about line 713), remove only the `deleted` ids from the list and the selection. Keep the failed ids selected.
  3. Toast: all deleted uses the design text ("N videos deleted from your library and Telegram."); partial failure says "N deleted, M could not be deleted. Nothing was removed for those; try again." (new copy: owner to approve).
  4. Tests: 200 (all removed); 207 with two failed ids (two stay selected); 500 (nothing removed, error toast).
- Files: `web/src/lib/api.ts` (`deleteFiles` returns the result), `web/src/components/FileBrowser.tsx` (batch handler), `web/src/components/Toasts.tsx` if a message is added.
- Depends on: W2.1.1.
- Gate: unit tests.
- Acceptance: for 200, the toast says "N deleted". For 207 with failed ids, the toast says "N deleted, M failed", and the failed files stay selected. For 500, nothing is shown as deleted.

#### W2.3.2 Single delete path checked
- Files: `web/src/lib/api.ts`, its tests.
- Depends on: none.
- Gate: unit tests.
- Acceptance: `DELETE /api/files/{id}` returning 204 removes the card; a 404 or 500 shows an error and keeps the card.

#### W2.4.1 Playback start types match the backend (C8)
- Steps:
  1. Replace `PlaybackStartSuccess` (`api.ts` about line 163) with the real body: `{stream_url: string, heartbeat_seconds: number, expires_in: number}`.
  2. Keep `tokenFromStreamUrl` (the token is the `t` query value). Keep the heartbeat clamp 5 to 60 s.
  3. Test with the sample from `web/src/lib/__tests__/fixtures/contract/playback-start.json` (W3.1.1).
- Files: `web/src/lib/api.ts` (`PlaybackStartSuccess`, `startPlayback`).
- Depends on: none.
- Gate: unit tests.
- Acceptance: the type has `stream_url`, `heartbeat_seconds` and `expires_in`, matching `PlaybackStartOut`. The token is still taken from the URL. A test uses the backend's sample from W3.1.1.

#### W2.5.1 Bot info reads `username` only (C7)
- Steps:
  1. Make `fetchBotInfo` read only `username` (and `name` when present) from `{username, name, server_version}`. Build `bot_link` as `https://t.me/<username>`.
  2. Remove the `bot_username`, `bot.username` and `d.username ?? ...` fallbacks in `api.ts` (lines 514 to 522, 592) and `FileBrowser.tsx` (lines 145 to 155).
- Files: `web/src/lib/api.ts` (`fetchBotInfo`), `web/src/components/FileBrowser.tsx` (bot name lines 145 to 155).
- Depends on: W3.1.1 (sample).
- Gate: unit tests.
- Acceptance: the Add sheet shows the username from `{"username": ...}`; the other shapes are removed.

#### W2.6.1 Contract test reads the shared fixtures
- Files: `web/src/lib/__tests__/contract.test.ts` (new).
- Depends on: W3.1.1.
- Gate: unit tests.
- Acceptance: the test parses every file in `web/src/lib/__tests__/fixtures/contract/` and checks each field the frontend reads is present with the right type.

### W3: Backend integration (branch `W3/backend-contract`)

**Read first:** `API_CONTRACT.md` (all); `backend/app/schemas.py`; `backend/app/routers/files.py` (list, batch delete); `backend/tests/test_files_operations.py`; `backend/tests/conftest.py` for fixtures.

Goal: the backend and the frontend cannot drift apart without a test failing. Backend behaviour does not change unless W3.3 or W3.6 is approved.

#### W3.1.1 Export the contract fixtures from the real models (W-D15)
- Files: `backend/scripts/export_contract.py` (new), `web/src/lib/__tests__/fixtures/contract/*.json` (generated).
- Depends on: W-D15 approved.
- Gate: backend pytest; the script runs without a database.
- Acceptance: the fixtures include the files list (one page), one file, the continue-watching list, playback start, playback count, active devices, device-limit 409, bot info, batch delete 200 and 207, auth response and the error body. They are generated by Pydantic models, not typed by hand.

#### W3.1.2 Drift check in backend tests (W-D15)
- Files: `backend/tests/test_contract_fixtures.py` (new).
- Depends on: W3.1.1.
- Gate: backend pytest.
- Acceptance: the test regenerates the fixtures in memory and fails if they differ from the committed files.

#### W3.2.1 Generated TypeScript types from OpenAPI (optional, needs a new dev dependency)
- Files: `web/package.json`, `web/package-lock.json`, `web/src/lib/contract.gen.ts` (generated).
- Depends on: owner approval of a new dev dependency (new decision if chosen).
- Gate: typecheck.
- Acceptance: the generated types cover the files, playback and auth responses, and the hand-written types in `api.ts` import them.

#### W3.3.1 Audio and subtitle data design (decision only)
- Files: `docs/frontend/END_TO_END_PLAN.md` (this section, filled in).
- Depends on: W-D3.
- Acceptance: if (b) is chosen, the sub-tasks W3.3.2 and W3.3.3 are marked "not in this release". If (a) is chosen, the design states how tracks are found (ffprobe on the first bytes or at upload), the RAM use on the 512 MB VPS, how `.srt` sidecars are linked to a video, and the migration plan (no Alembic on deploy day, so the column addition needs a manual step and owner approval).

#### W3.3.2 Audio and subtitle fields on files (only if W-D3 = a)
- Files: `backend/app/schemas.py`, `backend/app/services.py`, `backend/app/models.py`, backend tests, the schema migration steps.
- Depends on: W3.3.1 and owner approval of the schema change.
- Gate: backend pytest, schema tests.
- Acceptance: `FileResponse` includes `audio_tracks` and `subtitles` as lists (empty when unknown). Existing rows are not broken.

#### W3.3.3 `.srt` sidecar via the bot (only if W-D3 = a)
- Files: `backend/app/bot.py`, its tests.
- Depends on: W3.3.2.
- Acceptance: a `.srt` sent to the bot with a video is linked to that video and shows in `subtitles`. Other files are refused as before.

#### W3.4.1 Batch delete 207 is in the contract
- Files: `backend/tests/test_files_operations.py` (new test), `backend/tests/test_contract_fixtures.py`.
- Depends on: W3.1.2.
- Gate: backend pytest.
- Acceptance: a test with one failing Telegram delete asserts status 207 and the body lists the failed id.

#### W3.5.1 Paging regression test (guards C1)
- Files: `backend/tests/test_files_operations.py` (new test).
- Depends on: W-D15.
- Gate: backend pytest.
- Acceptance: `offset`/`limit` return the right slices, `page` in the response equals `offset // limit + 1`, and the total is correct across three pages.

#### W3.6.1 Remove the legacy `FileUpdate` model (optional, needs approval)
- Files: `backend/app/schemas.py`.
- Depends on: owner approval.
- Acceptance: grep shows no reference; pytest passes unchanged.

### W4: Frontend cleanup (branch `W4/cleanup`)

**Read first:** audit section 6 (dead-code list); `web/src/lib/api.ts`; run the grep commands in each sub-task before deleting anything.

Goal: remove code the app no longer uses. Each removal is its own commit.

#### W4.1.1 Remove `LiveDevicesChip` if unused
- Files: `web/src/components/LiveDevicesChip.tsx`, `web/src/lib/__tests__/api.test.ts` (its import only).
- Depends on: W2 merged.
- Acceptance: the header still shows live devices (the existing test passes); the component is deleted; grep finds no import.

#### W4.1.2 Remove the `Folder` type and `folder_id` from non-player code
- Files: `web/src/lib/api.ts`.
- Depends on: W2 merged.
- Acceptance: typecheck passes; grep finds no `Folder` type outside `MediaPlayer.tsx`.

#### W4.1.3 Find unused code with the compiler
- Files: `web/tsconfig.json` (temporary `noUnusedLocals` run, not committed), the files found.
- Acceptance: the list of unused locals and exports is written to the PR. Each removal is its own commit, and only in files this phase allows.

#### W4.2.1 Remove unused URL helpers in `api.ts`
- Files: `web/src/lib/api.ts`.
- Depends on: W2.4.1.
- Acceptance: `resolveBackendPath` and any other helper with no caller are removed. Typecheck and tests pass.

#### W4.3.1 Unused CSS report (report only)
- Files: none changed. The report goes in the PR.
- Acceptance: a list of CSS rules in `home.css` and `login.css` with no matching class in the code. Removal is a later decision.

#### W4.4.1 Images and icons (already done by PR #55; verify only)
- Status: **DONE in PR #55** (merged). `files/` is gone; `web/public/logo.png` and `web/public/favicon.ico` are the new images. This sub-task only re-checks the hashes listed in `ms-files-update.md` M1 and confirms that `web/index.html` links `/favicon.ico` with `type="image/x-icon"`. Change nothing unless the check fails.
- Files: `files/`, `web/public/logo.png`, `web/public/favicon.ico`, `web/index.html`, `web/src/components/FileBrowser.tsx` (logo only if D4 says swap).
- Depends on: `docs/frontend/ms-files-update.md` decisions D1 to D4.
- Acceptance: the M1 to M4 acceptance tests in `ms-files-update.md` pass.

### W5: Home screen to design v2 (branch `W5/home-v2`)

**Read first:** `V2_DESIGN_SPEC.md` sections 0, 1, 3 and 5; `design/hearth-home-v2.html` lines 65 to 73 (background), 896 to 960 (delete, stream limit, activation), 1085 to 1165 (loaders); `v2-spec/inventory-home.txt`; `v2-spec/copy-home.txt`.

Goal: the home screen matches `design/hearth-home-v2.html` at three viewports for admin and guest.

Decisions needed first: W-D4, W-D5, W-D6, W-D7, W-D9, W-D10 (and W-D1 for search and Manage).

#### W5.1.1 Canonical tokens applied to the home screen
- Files: `web/src/index.css` (home tokens only), `web/src/components/home/home.css`.
- Depends on: W1.4.1.
- Gate: full gates and visual suite (home).
- Acceptance: a test reads the chosen design file's `:root` and `[data-theme="dark"]` values and compares them with the computed styles at the home root. No difference.

#### W5.2.1 Remove the Continue watching rail (W-D5)
- Steps:
  1. Delete the "Continue watching" block in `FileBrowser.tsx` (about lines 628 to 662 for its data and 908 to 955 for the rail). Keep the progress-cache patching that other parts use.
  2. Remove `useContinueWatching` (`api.ts` about line 936) only if nothing else imports it (grep first).
  3. Test: the page has no "Continue watching" text and makes no request to `/api/files/continue-watching`.
- Files: `web/src/components/FileBrowser.tsx` (rail block and `useContinueWatching`), `web/src/lib/api.ts` (`useContinueWatching` if it has no other caller), tests.
- Depends on: W-D5 approved.
- Acceptance: no "Continue watching" text on the page; no request to `/files/continue-watching` is made on the home page; typecheck and tests pass.

#### W5.3.1 Animated background as design v2 (W-D4; reverses E3.5.2)
- Steps:
  1. Port the three background fields from the design (`hearth-home-v2.html` lines 65 to 73): `bg-float-a` 34 s, `bg-float-b` 42 s, `bg-float-c` 50 s, `alternate ease-in-out infinite`; colours `--bg-a`, `--bg-b`, `--bg-c`; the dot grid and grain.
  2. Under `prefers-reduced-motion: reduce`, stop the drift.
  3. Test: animations exist on the three fields; with reduced motion they are `none`.
- Files: the home background component (`web/src/components/home/`), `web/src/components/home/home.css`.
- Depends on: W-D4 approved.
- Gate: visual suite; frame timing check.
- Acceptance: three drifting fields with the design's timings (34 s, 42 s, 50 s). With reduced motion on, nothing moves. Phone CPU check in W9.5.1.

#### W5.4.1 Corner loader (per design v2)
- Files: `web/src/components/loaders/CornerLoader.tsx` (new), `web/src/components/home/home.css`.
- Depends on: W5.1.1.
- Acceptance: visual match to the design's corner loader state at phone and laptop; no layout shift of the header.

#### W5.4.2 Centre loader for site open and PIN-to-home (W-D7)
- Steps:
  1. Create `web/src/components/loaders/CentreLoader.tsx` (new). It has a title, a sub line, an optional progress bar, `role="status"`, and `aria-busy`. Show and hide follow the design (`centerShow`, `centerHide`, about 180 ms fade on text change).
  2. Site open: show with "Opening Hearth" / "Preparing your library" while the first library page loads (`App.tsx` boot state). Hide when the first page renders.
  3. PIN to home: show on a successful sign-in until the home screen is mounted.
  4. Test: visible while loading, hidden after the first page, `aria-busy` true while visible.
- Files: `web/src/components/loaders/CentreLoader.tsx` (new), `web/src/App.tsx` (session transition only), `web/src/components/home/home.css`.
- Depends on: W-D7 (approved), W5.4.1.
- Acceptance: the centre loader shows while the library opens and during the PIN-to-home transition; it is removed when the first page renders. A test covers both.

#### W5.5.1 One delete dialog (W-D10)
- Files: `web/src/components/DeleteConfirmModal.tsx`, `web/src/components/FileBrowser.tsx`.
- Depends on: W-D10 approved, W2.3.1.
- Acceptance: single and batch delete use the same dialog. Cancel has focus first. Escape closes it.

#### W5.6.1 Footer wording (W-D9)
- Files: `web/src/components/home/HomeFooter.tsx`.
- Depends on: W-D9 (owner text).
- Acceptance: the footer text equals the owner's text exactly (copy test).

#### W5.7.1 Visual match to design v2
- Files: `web/e2e/visual/home*.ts` (paths already point at `hearth-home-v2.html`).
- Depends on: W5.1 to W5.6.
- Gate: visual suite at tv, laptop and phone, admin and guest, with the 0.01% tolerance.
- Copy test: every string in `v2-spec/copy-home.txt` that is marked real (not design-only in `V2_DESIGN_SPEC.md` section 3) appears in the rendered app. Design-only entries are listed in the test with a reason.
- Acceptance: all pass, and the copy test passes. Any failure is fixed in the app, not by loosening the tolerance.

### W6: Login page (branch `W6/login-v2`)

**Read first:** `V2_DESIGN_SPEC.md` sections 0, 1, 2 and 5; `design/hearth-login-v2.html` script (`submit`, `startCooldown`, `setMode`); `API_CONTRACT.md` section 2; `v2-spec/copy-login.txt`.

Goal: the login screen matches `design/hearth-login-v2.html` and sign-in behaviour is unchanged.

#### W6.1.1 Canonical tokens applied to login
- Files: `web/src/components/login/login.css`, `web/src/index.css` (login tokens only).
- Depends on: W1.4.1, W-D6.
- Acceptance: the visual suite for login passes at three viewports against the chosen source. The copy test includes the background ticker labels (W-D16: kept as designed).

#### W6.2.1 Centre loader on sign-in success (W-D7)
- Files: `web/src/components/login/LoginScreen.tsx`.
- Depends on: W5.4.2.
- Acceptance: the same centre loader as home shows between a successful sign-in and the home screen.

#### W6.3.1 Mask typed digits (W-D8)
- Files: `web/src/components/login/LoginScreen.tsx`, `web/src/components/login/loginText.ts`.
- Depends on: W-D8 approved.
- Acceptance: typed digits show as dots (or the approved mask); the value sent to the server is unchanged; a test checks the request body.

#### W6.4.1 Sign-in contract unchanged
- Files: tests only.
- Acceptance: the E2.2.2 tests pass with no change in their expectations (endpoints, body keys, 429 cooldown, `?code=` deep link).

#### W6.5.1 Login visual and copy match
- Acceptance: login visual suite and copy test pass at tv, laptop and phone.

### W7: Media player (branch `W7/player`, needs exception #7)

**Read first:** `V2_DESIGN_SPEC.md` sections 4 and 6; `API_CONTRACT.md` sections 4.1 to 4.3; `HANDOFF.md` exception rules (lines 19 to 60 and 258 to 265); the line references in each sub-task. Keep a diff of `MediaPlayer.tsx` against `origin/frontend-production` at all times.

Goal: the player offers only what the backend can supply, matches the design, and keeps all behaviour the owner has approved. The file is frozen except for the sub-scopes below.

Decisions needed first: W1.5.1 (exception #7), W-D2, W-D3, W-D6, W-D7.

#### W7.1.1 Remove the prepare-renditions UI and the `renditions` read (sub-scope a, C4)
- Steps:
  1. Remove `prepareRenditions` (`MediaPlayer.tsx` about lines 2030 to 2045) and its menu entry. Remove the `renditions` memo (about line 1237) if nothing else reads it (grep first).
  2. Test: no network call to `/prepare`; grep finds no `renditions` read in the player.
- Files: `web/src/components/MediaPlayer.tsx` (`prepareRenditions` and its menu item, `renditions` memo).
- Depends on: W1.5.1.
- Gate: player tests unchanged and passing.
- Acceptance: no call to `/prepare`; grep finds no `renditions` read in `MediaPlayer.tsx`.

#### W7.1.2 Quality list is Auto (default) and Original (sub-scope b, W-D2)
- Files: `web/src/components/MediaPlayer.tsx` (quality menu only).
- Depends on: W-D2.
- Acceptance: the list shows Auto (default) and Original; 1080p, 720p, 480p and 2160p are not shown; the choice does not restart a stream that is already playing the same file.

#### W7.2.1 Audio section shows only with several tracks (sub-scope c, W-D3)
- Steps:
  1. The audio section already renders only when `serverAudio.length > 1` (about line 1014). Keep that rule. Make the default the track marked `default`, else the first.
  2. Test with zero, one and two tracks.
- Files: `web/src/components/MediaPlayer.tsx` (audio menu only).
- Depends on: W-D3.
- Acceptance: with one or no audio track, no audio section is shown; with two or more, the tracks are listed and selectable, and the default is marked.

#### W7.2.2 Subtitles show only when present, default Off (sub-scope c, W-D3)
- Steps:
  1. Hide the subtitle section when the list is empty (the design copy is not used). Remove the copy at `MediaPlayer.tsx` line 1057 ("Send a sidecar .srt…").
  2. Default selection is Off. Selecting a track is the only change of state.
  3. Test: empty list hides the section; a list shows Off then the tracks; default Off.
- Files: `web/src/components/MediaPlayer.tsx` (subtitle menu only).
- Depends on: W-D3.
- Acceptance: with no subtitles, the section is hidden; with subtitles, the list shows Off (default) and each track.

#### W7.3.1 Playback error card per design (sub-scope d, W-D7)
- Steps:
  1. Find the error overlay (search "Something went wrong" in `MediaPlayer.tsx`, about line 2246). Restyle it to the design card (`hearth-mediaplayer-v2.html` error state).
  2. "Try again" restarts playback once. "Close" leaves the player. Keep the decode-error message for the decode case.
  3. Owner confirms the exact copy at review (W-D7 is approved for the card, not the wording).
- Files: `web/src/components/MediaPlayer.tsx` (error overlay only).
- Depends on: W-D7.
- Acceptance: a playback error shows the design card with "Try again" and "Close"; "Try again" restarts playback once; "Close" leaves the player.

#### W7.4.1 Stop reading `file.stream_url` (sub-scope e, C9)
- Steps:
  1. The `file.stream_url` read is at about line 1361 (`usePlaybackSession(activeId, file.stream_url, ...)`). The backend never sends `stream_url` on `FileResponse`, so the value is always undefined today.
  2. Change the call so the stream comes only from `POST /api/playback/start` (already used). Keep `usePlaybackSession` behaviour identical; check its tests.
- Files: `web/src/components/MediaPlayer.tsx` (`usePlaybackSession` call, line near 1361).
- Depends on: W2.4.1.
- Acceptance: the stream URL comes only from `POST /api/playback/start`; no read of `file.stream_url`.

#### W7.5.2 Phone lock: click to unlock (sub-scope g, W-D18)
- Files: `web/src/components/MediaPlayer.tsx` (phone lock handle only), `web/src/lib/mobilePlayer.ts` if the one-second hold timer lives there, `web/src/index.css` (`hp-lock-*` existing styles only).
- Depends on: W1.5.1 (exception #7 must list sub-scope g), W-D18 (click part approved).
- Gate: existing lock tests updated only where they assert the hold; new tests added.
- Steps:
  1. Replace the one-second hold that unlocks the phone lock (HANDOFF T13.8.1) with a single click on the handle. The handle stays visible while locked, as today.
  2. Keep the drag-to-pause/play on the handle and the state-aware Pause or Play icon from T13.8.2.
  3. Keep the 32 px threshold and pointer safeguards. Keep the playback state engine unchanged.
  4. Remove the hold-progress copy (for example "Tap the lock to unlock" if it refers to the hold) only where the design text differs. Use the design's exact text from `v2-spec/copy-player.txt`.
- Acceptance: a single tap on the handle unlocks; a hold no longer unlocks; drag-to-pause still works; no change to TV or PC behaviour (device check: VERIFY ON DEVICE).

#### W7.5.1 Colours to the canonical tokens (sub-scope f, W-D6)
- Files: `web/src/components/MediaPlayer.tsx` (class strings and colour values only).
- Depends on: W1.4.1.
- Gate: the diff check in E4.1.1 (colour strings only) passes.
- Acceptance: a diff check shows no identifier, logic, import or export changed.

#### W7.6.1 Tests for player behaviour
- Files: `web/src/components/__tests__/` or the existing player tests (new tests only; existing ones unchanged).
- Acceptance: new tests cover the quality list, the audio and subtitle visibility rules, the error card, and the exports and storage keys. Existing tests pass unchanged.

#### W7.7.1 Re-freeze and record
- Files: `HANDOFF.md` (one appended line).
- Acceptance: HANDOFF.md states exception #7 is closed and the file is frozen again.

### W8: Rebrand and domain move (branch `W8/rebrand-domain`)

**Read first:** `docs/DEPLOYMENT.md`, `docs/RELEASING.md`, `deploy/README.md`, `.env.example`; `HANDOFF.md` rules 9, 13, 14 and the origin rules (around line 139 and line 160).

Goal: the site is "Hearth Play" on `hearth.pages.dev`, with the backend accepting that origin. Backend and VPS changes are owner steps, documented here.

#### W8.1.1 User-visible name
- Files: `web/index.html` (title, meta), `web/public/manifest.webmanifest` (if present), `README.md` (heading only), `web/package.json` (`name` only if W-D13 says so).
- Depends on: W-D13.
- Acceptance: the page title and manifest say "Hearth Play". Environment names, storage keys and backend identifiers are not renamed.

#### W8.2.1 Build-time API URL for the new origin
- Files: `docs/DEPLOYMENT.md` (section for Cloudflare Pages variables), `.env.example`.
- Acceptance: the doc names `VITE_API_URL` for the backend host with `/api`, and says it is public and must not hold a secret.

#### W8.3.1 Backend origin settings (owner step, no secrets in repo)
- Files: `docs/DEPLOYMENT.md`, `deploy/README.md` (text only).
- Acceptance: the doc lists `CORS_ORIGINS` and `WEB_BASE_URL` with `https://hearth.pages.dev` (and the preview origin pattern), the order of steps, and a rollback. The env file stays outside the checkout (HANDOFF rule).

#### W8.3.2 Cloudflare Pages project and domain (owner step)
- Action: owner creates the `hearth.pages.dev` project or domain and sets the build variable.
- Acceptance: the preview build loads and calls the backend without CORS errors.

#### W8.4.1 CORS check on both origins (VERIFY ON STAGING)
- Action: preflight `OPTIONS` from `hearth.pages.dev` and the preview origin, and from `teleplay.pages.dev` while it still exists.
- Acceptance: the response has the origin in `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials: true`, and no other origin is allowed.

#### W8.5.1 Old origin (after W-D13)
- Files: `docs/RELEASING.md`, `docs/DEPLOYMENT.md`.
- Acceptance: the docs state whether `teleplay.pages.dev` redirects, and for how long. The old origin stays in `CORS_ORIGINS` until then.

### W9: Verification (on every branch, then the whole product)

**Read first:** section 4 (gates), `API_CONTRACT.md` section 7, `v2-spec/` copy files, `docs/frontend/END_TO_END_PLAN.md` section 6.

#### W9.1.1 Full gates on each PR head
- Acceptance: the section 4 gates pass; the results go in the PR.

#### W9.2.1 Visual suite for login, home (admin and guest) and player chrome
- Acceptance: all three viewports pass for each screen the phase touched.

#### W9.3.1 Live smoke on staging (VERIFY ON STAGING)
- Depends on: owner provides a staging backend and test accounts (no credentials in the repo).
- Acceptance checklist, all must pass: family code sign-in; guest PIN sign-in; the library loads pages 1 to 3 with no duplicates; search finds a file on page 3; thumbnails load with the Thumbnails switch on and make no requests with it off; playback start, heartbeat and stop; a third device gets the device-limit 409; single delete; batch delete with one forced failure shows "failed" for that file; logout.

#### W9.4.1 Device matrix (W-D12; VERIFY ON DEVICE / VERIFY ON TV)
- Acceptance: the minimum set from W-D12 is tested by hand and each result is recorded with the device and firmware. Samsung Tizen is the primary client (HANDOFF). Any failure blocks launch.

#### W9.5.1 Performance and bandwidth
- Acceptance: phone tap response under 150 ms with a 4x CPU slowdown (E2.3.3); the animated background uses no more than the design's frame budget on a mid-range phone (measured, recorded); with thumbnails off, zero thumbnail requests; the first page loads without the thumbnails blocking it.

#### W9.6.1 Boundary check on every PR
- Acceptance: the `git diff --stat` for `backend` and `deploy` lists only the files of approved tasks; `MediaPlayer.tsx` changes only in W7 sub-scopes.

### W10: Launch and after launch

**Read first:** `docs/RELEASING.md`, `HANDOFF.md` (rules 13 and 14; the rollback rule about the previous SHA).

#### W10.1.1 Final preview check
- Acceptance: all W phases are merged into `frontend-production`; the preview at `frontend-production` passes the W9.3 checklist; the owner signs off.

#### W10.1.2 Merge to `main` (owner only)
- Action: the owner merges `frontend-production` into `main`. Cloudflare deploys `main` to the production origin.
- Acceptance: the production site loads and passes the W9.3 checklist (run by the owner).

#### W10.2.1 Rollback plan written and rehearsed
- Files: `docs/RELEASING.md`.
- Acceptance: the steps are: revert the merge commit on `main`; use Cloudflare's previous deployment; if W3.3 or W3.6 changed the backend, follow the backend rollback in HANDOFF (keep the previous code SHA, never roll back across an incompatible schema). The steps are written down before launch.

#### W10.3.1 Seven-day watch after launch
- Acceptance: for seven days the owner checks the error rate, rate-limit (429) events and device-limit events. Logs must not contain query strings on `/api/stream/*` (HANDOFF rule).

#### W10.3.2 Docs closed
- Files: `docs/frontend/FRONTEND_PROGRESS.md`, `docs/frontend/FRONTEND_UPDATE_PLAN.md` (status line), this file.
- Acceptance: every W box is ticked with its PR link; the E-plan and W-plan state "complete" with the launch date.

## 6. "Backend integration is perfect" means

The frontend and backend agree on every call, field and status code, and a test fails if they drift. Concretely:

1. Every frontend endpoint in the audit's table has a backend route with the same path, method, parameters and body (C1 to C8 fixed).
2. Every field the frontend reads is in a committed contract fixture generated from the backend's models (W3.1, W2.6).
3. Every status code the frontend handles (200, 204, 207, 404, 409, 429, 500) is tested on the backend (W3.4) and on the frontend (W2.3).
4. The paging, search and thumbnail behaviour has a backend test and a frontend test (W3.5, W2.1, W2.2).
5. A live smoke run on staging covers the whole flow (W9.3).

## 7. Risks and rollback

| Risk | Mitigation |
|---|---|
| Owner decisions change after a phase starts | Each phase lists its decisions. A changed decision reopens only the phases it lists. |
| Token source changes after login is matched | W-D6 is decided before W5 and W6 start. |
| Backend media probing exceeds 512 MB RAM | W-D3 (b) by default. Any probing needs a memory test on the VPS first. |
| Visual tests fail after the home design changes | Expected. They are fixed in the app. The tolerance is not loosened. |
| Old origin breaks when the new one is added | W8.5 keeps the old origin in `CORS_ORIGINS` until the owner retires it. |
| A W task reverts an earlier fix | Each phase lists the tests it must keep passing. |

Rollback for each sub-task is `git revert` of its commit on its branch before merge. After merge, revert the PR's merge commit on `frontend-production`.

## 8. Out of scope

- Renditions, transcoding and any second stream quality (HANDOFF scope lock) unless W-D2 or a later decision says otherwise.
- Android, public links, QR, folders, rename and move.
- Any change to `main` by the agent.
- Changes to the bot beyond W3.3.3 (only if W-D3 = a).

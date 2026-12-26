# Hearth Play V2 — Owner Action Guide (chronological checklist)

Status: **Live checklist.** Owner: Earuva Teja. Synced with `PLAN.md`, `DEPLOY.md` and `PROGRESS.md`.

Only the owner performs the actions in this file: merges, tags, deployments, DNS, Cloudflare, Neon, Telegram, and VPS commands. The agent prepares these steps and checks the results it can see from the repository. Tick a box and write the date and time when you finish a step. Do not paste secret values into this file or into any chat.

Order matters. Work top to bottom. A later section assumes the earlier ones are done.

---

## A. Decisions (accepted)

All 16 decisions were accepted on 19-12-2026 at the agent's recommended option (owner: "go as you recommend"). Details are in `PLAN.md` section 4. You can still change any of them later; a change is a new decision with a new date.

| ✔ | ID | Decision | Accepted option | Date |
|---|---|---|---|---|
| [x] | O-1 | Production branch for Pages and backend release | Frontend from `frontend-production`; backend release tagged on `main` | 19-12-2026 |
| [x] | O-2 | Background as static image with CSS fallback | Yes | 19-12-2026 |
| [x] | O-3 | Sign-in transition: minimum 650 ms plus real readiness | Yes | 19-12-2026 |
| [x] | O-4 | Token lifetime (V2 keeps 7-day access; rotation in V2.1) | Keep for V2 | 19-12-2026 |
| [x] | O-5 | Stream token lifetime (2 h with renewal, confirmed by measurement) | Yes | 19-12-2026 |
| [x] | O-6 | Concurrent streams: household-wide, 2 devices | Household-wide | 19-12-2026 |
| [x] | O-7 | Python 3.13 if the VPS check passes, else 3.11 | 3.13 | 19-12-2026 |
| [x] | O-8 | Retire legacy docs after U4.9; prune branches only from an approved list | Yes | 19-12-2026 |
| [x] | O-9 | Retire legacy design-comparison and visual specs when replaced; keep backend pytest until replaced | Yes | 19-12-2026 |
| [x] | O-10 | Byte cache budget decided from the load test | Yes | 19-12-2026 |
| [x] | O-11 | Single worker, in-memory playback and rate limits | Yes | 19-12-2026 |
| [x] | O-12 | Dark theme always by default | Yes | 19-12-2026 |
| [x] | O-13 | Self-host fonts | Yes | 19-12-2026 |
| [x] | O-14 | Brand assets: current files until final files are supplied | Yes (send final files when ready) | 19-12-2026 |
| [x] | O-15 | Legacy redirect from `teleplay.pages.dev` through a reviewed PR | Yes | 19-12-2026 |
| [x] | O-16 | Daily Neon backup schedule with 30-day retention | Yes | 19-12-2026 |
| [x] | O-17 | Sign-in background: keep the static gradient; restore the reduced `#%@` field and the event rail; blur or cut them under the headline, instruction, TV hint, PIN card and footer | Yes (option A, reduced; text positions unchanged) | 20-12-2026 |

## A2. Open decision (U2.3.4)

- [x] **O-40.** Login follows the saved theme: decided 22-12-2026 as option (b), a dark sign-in variant; dark on every visit, login and logout (rules in `PLAN.md` O-40). Built in the follow-up PR (`u2-3-themes-followup`). Design sign-off `G-U1` for the dark sign-in screen: ☐ owner to check the preview and sign off. Date: ________
- [ ] **G-U1 (dark sign-in screen, O-42 and O-43).** Check the preview on phone, TV and laptop: light by default, the top-bar theme button, dark mode card text and the sign-in button in both themes. Sign off: ☐ Date: ________

---

## B. Review and merge the documentation branch

- [ ] **B1.** Read `AGENT.md`, `docs/v2/PLAN.md`, `docs/v2/DESIGN.md`. Mark anything you disagree with in the table in section A.
- [ ] **B2.** Confirm the design values in `DESIGN.md` sections 3 and 4 match your intent. Send any corrections to the agent.
- [ ] **B3.** Pull request #83 (`v2-docs` into `frontend-production`) is already open. Confirm its base is the branch you intend under `O-1`. Review the diff and confirm no secret values appear anywhere. Date: ________
- [ ] **B4.** Merge the pull request yourself. Do not tag. Date: ________
- [x] **B5 (done 22-12-2026: uploaded, used as O-23).** Provide the approved full-resolution light and dark background source images (for `U2.1.1` and `U2.1.2`). They are not stored in the repository; keep them in your own storage and share them when the agent starts `U2.1`. Date: ________

## C. Accounts and credentials (review; rotate only if needed)

- [ ] **C1.** Telegram: confirm the bot token and helper bot tokens are only in `/etc/hearth/hearth.env` on the VPS and your password manager. If a token was ever pasted into a chat, log, or screenshot, rotate it in BotFather and update `hearth.env`. Date: ________
- [ ] **C2.** Confirm `JWT_SECRET` is at least 32 characters and was never shared. If it was shared, change it. Note: changing it signs out all users. Date: ________
- [ ] **C3.** Neon: confirm the app uses the pooled host with `sslmode=require`, and the backup script uses the direct host. Date: ________
- [ ] **C4.** DuckDNS: confirm the token is only in `/etc/hearth/duckdns.env` with restricted permissions. Date: ________
- [ ] **C5.** GitHub: confirm `frontend-production` and `main` are protected (pull request required; no force push). Date: ________
- [ ] **C7.** Backups: decide on the daily schedule (`O-16`). The runbook installs none. Record the decision and the date of the last verified backup. Date: ________
- [ ] **C6.** Free-tier check: note current usage on Cloudflare Pages (builds this month), Neon (compute hours, storage) and the VPS (monthly bandwidth). Record the figures in `PROGRESS.md`. Date: ________

## D. Device checks for each freeze

Scripts are in `TEST_PLAN.md` section 8. Record the device, browser version, date, commit, and result for each step.

- [ ] **D1. Login freeze (`G-U1`):** scripts M-1 and M-5 on phone and laptop; M-6 on TV. Also check the sign-in screen on a real phone and a laptop from the PR #107 preview before merging PR #107 (K-29): the rail matches the reference (desktop labels sharp and cut at the headline, PIN card, header and footer; phone strips softly blurred, no centre line); the TV hint wraps at the headline width; header and footer cards are wider than the content column; the blue background and the `#%@` field are unchanged. Result: ________
- [ ] **D1b. Login gate `G-U1` sign-off (prepared 21-12-2026 by U1.4.6; not signed):** merge PRs #109, #110, #111, #112, #113 in that order, each with a merge commit (they are stacked). Owner changes in PR #109 to check on the preview before merging: `O-19` (four desktop tracks: top lane, green track above the headline, middle lane, lower track; red track removed), `O-20` (phone: labels in front of the ASCII field; strip blur 1.386 px), `O-21` (desktop text cards blurred 2.5 % of the chip height). Then confirm: (a) D1 is done (real phone and laptop check, K-29); (b) the phone keypad-ready time of about 3.9 s is accepted (O-18, K-23 closed); (c) K-25 (the laptop footer's first words do not show) is accepted for now or fixed in a later part, since a fix changes visible text on the frozen screen; your decision; (d) K-11 (no attempt feedback) is closed: the countdown exists and is tested (T-U1.2.1-01); (e) K-8 (3 lint warnings in `MediaPlayer.tsx`, outside login) blocks `npm run verify` until `U3.5`; accept or fix now. Signed by: ________ Date: ________
- [ ] **D2. Home freeze (`G-U2`):** scripts M-2 and M-3 on phone, laptop and TV. Result: ________
- [ ] **D3. Player freeze (`G-U3`):** scripts M-4, M-5 and M-6. Record time to first frame on your network. Result: ________

## E. Freeze sign-offs

- [ ] **E1.** Login (`U1`) frozen. Sign-off line in `PROGRESS.md` section 6 filled by you. Date: ________
- [ ] **E2.** Home (`U2`) frozen. Date: ________
- [ ] **E3.** Player (`U3`) frozen. Date: ________

## F. Staging and production cutover (`DEPLOY.md` section 8)

### F1. Preparation

- [ ] **F1.1** Confirm the freezes and `U4.1`–`U4.7` items are complete in `PROGRESS.md`. Date: ________
- [ ] **F1.2** Neon: create a backup and note its name and time. Date: ________
- [ ] **F1.3** Confirm decisions `O-1`, `O-7` and `O-10` in section A.

### F2. Cloudflare Pages: new `hearth` project (staging)

- [ ] **F2.1** In the Cloudflare dashboard, create a Pages project named `hearth`. Connect the repository `EaruvaTeja/TelePlay`.
- [ ] **F2.2** Build settings: root directory `web`; build command `npm ci && npm run build`; output directory `dist`; Node version as pinned in `web/.nvmrc` (after `U5.1`).
- [ ] **F2.3** Production branch: the branch you chose under `O-1`.
- [ ] **F2.4** Environment variable `VITE_API_URL` = `https://<your-duckdns-domain>/api`, set for production and preview. Date: ________
- [ ] **F2.5** Trigger a preview build from the staging branch. Confirm it builds. Date: ________

### F3. VPS: backend release (staging)

Run these on the VPS as the owner, from the directory the service uses. Adjust the paths only if your install differs from `deploy/README.md`.

- [ ] **F3.1** Check the current state:
  ```bash
  sudo systemctl status hearth --no-pager
  sudo journalctl -u hearth -n 100 --no-pager
  ```
- [ ] **F3.2** Update the CORS origins in `/etc/hearth/hearth.env` (edit with your editor; do not print the file in a shared terminal):
  - `CORS_ORIGINS` includes `https://hearth.pages.dev` (keep the legacy `https://teleplay.pages.dev` until decommission).
  - `WEB_BASE_URL` remains a bare origin.
  - `CORS_ORIGIN_REGEX` set only if you approved preview origins.
  Date: ________
- [ ] **F3.3** Fetch and check out the frozen release commit (the one recorded in `PROGRESS.md`) in the app directory (the directory in `hearth.service`). Rebuild the virtualenv from `backend/requirements.txt` if dependencies changed.
- [ ] **F3.4** Restart the service:
  ```bash
  sudo systemctl restart hearth
  sudo systemctl status hearth --no-pager
  ```
- [ ] **F3.5** Check readiness from the VPS (not from the public internet):
  ```bash
  curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8000/health/ready
  ```
  Expect `200`. Date: ________
- [ ] **F3.6** DNS: from your computer, check the DuckDNS name resolves to the VPS address (`nslookup <your-duckdns-domain>`). Check again from a second network, for example mobile data. Date: ________

### F4. Staging smoke test (owner)

Use a test library item, never a real family item, for the delete step.

- [ ] **F4.1** Open the staging Pages URL. Dark theme appears on a clean browser profile.
- [ ] **F4.2** Sign in with a family code. Reach the library.
- [ ] **F4.3** Sign out. Sign in as guest. Confirm no manage controls.
- [ ] **F4.4** Play one item for at least 60 seconds. Seek. Pause and resume. Record time to first frame. Result: ________
- [ ] **F4.5** Toggle the theme. Reload. Confirm it persists.
- [ ] **F4.6** Delete one test item as admin. Confirm it disappears and the channel message is removed.
- [ ] **F4.7** Check the service log for errors during the test: `sudo journalctl -u hearth --since "15 min ago" --no-pager | grep -i error`. Expect none that are unexpected. Result: ________

### F5. Production cutover

- [ ] **F5.1** In Cloudflare Pages, set the production deployment to the release commit. Confirm `hearth.pages.dev` serves the new build. Date: ________
- [ ] **F5.2** Repeat F4.1 to F4.5 on `https://hearth.pages.dev`. Result: ________
- [ ] **F5.2a** Legacy redirect (`U4.12`): run `curl -sI https://teleplay.pages.dev` and confirm the response redirects to `https://hearth.pages.dev`. Date: ________
- [ ] **F5.3** Record the results in `PROGRESS.md` under the release entry.

## G. Watch and decommission

- [ ] **G1.** Watch for 7 days. Check the service log once a day for errors and the uptime check you set up under `U4.8`. Days checked: ____ / 7
- [ ] **G2.** Remove `https://teleplay.pages.dev` from `CORS_ORIGINS` in `hearth.env` and restart the service (as F3.4). Date: ________
- [ ] **G3.** Delete the legacy `teleplay` Pages project in Cloudflare. This cannot be undone easily; confirm the watch period passed first. Date: ________
- [ ] **G4.** Confirm the legacy URL no longer serves the app. Date: ________

## H. Release tag

- [ ] **H1.** Confirm `PROGRESS.md` has the release entry with commit hash, test counts, and benchmark results.
- [ ] **H2.** Create the tag on the release commit (replace the placeholder with the real hash):
  ```bash
  git fetch origin
  git tag -a v2.0.0 <release-commit-hash> -m "Hearth Play V2"
  git push origin v2.0.0
  ```
  Date: ________
- [ ] **H3.** Create a GitHub release from the tag if you want release notes there. Date: ________

## I. Ongoing owner tasks

- [ ] **I1.** Monthly: run the backup script (or confirm the daily schedule from `O-16` ran) and check the dump's integrity. Date of last restore test: ________
- [ ] **I2.** Monthly: check the VPS memory use under normal load (`systemctl status hearth`, look at memory) against the 400 MB cap.
- [ ] **I3.** When the Telegram storage or bot changes, update `TELEGRAM_*` in `hearth.env` and restart.
- [ ] **I4.** Before any new release: review `HANDOVER.md` section 6 (known issues) and decide what to accept.
- [ ] **I5.** Monthly free-tier check: repeat the C6 items and compare with the previous month in `PROGRESS.md`.

## K. U2.4 Library release (after this PR is merged)

- [ ] **K1. Run the search and sort indexes on Neon (O-46).** Open the Neon SQL editor and run `backend/scripts/migrations/u2_4_library.sql` one statement at a time. `CREATE INDEX CONCURRENTLY` cannot run inside a transaction, so do not run the file as one transaction. Then run the four `EXPLAIN ANALYZE` lines at the bottom of the file and check that each uses an index scan; note the result here.
- [ ] **K2. Deploy backend and web together (O-44).** Backend first: redeploy the VPS backend from the merged `frontend-production`. Check `GET /api/files?sort=title&limit=2` returns `"sort":"title"` and a `next_cursor` when there is a second page. Then let Cloudflare build the web app. Until the backend is deployed, the sort control stays hidden, as designed.
- [x] **K3. Decide K-32 (boot test).** Approved 23-12-2026; fixed on `u2-4-sort-fallback`. The web test `W5.9 the first paint is dark` fails on `frontend-production` and in this PR because it checks a colour that U2.3 moved to a token. Approve the fix (assert the boot tokens) or tell the agent to keep it failing until a later task.

## L. U3.1 device checks (owner)

Run these on your own devices after the U3.1 PR is merged. Record the results in `TEST_PLAN.md` (U3.1 audit results). Nothing here blocks U3.1 itself.

1. On a computer with ffmpeg: run `bash web/e2e/media/make-samples.sh` from the repo. It writes 7 short generated clips to `web/e2e/media/samples/`. Upload them to the Telegram bot (test clips only, not films).
2. On Edge (desktop), Android Chrome (phone) and the TV browser, play each sample card. For each one note: the first frame, whether there is sound, any error card and its text, and any stall.
3. Measure the production baseline (U3.1.2) on the real VPS path, in your normal browser: time to first frame and seek to 12 s for `h264_aac.mp4` and `h264_ac3.mkv`, three runs each.
4. Send the results to the agent. Nothing needs deploying for this step.

## M. HAR audit owner checks (24-12-2026)

Each check below is for you to run. Record the results in `PLAN.md` (the sub-task named) and tell the agent. Nothing here deploys anything.

1. Open `https://<your-api-host>/openapi.json` (or the `/docs` page). Confirm `/api/files/counts` is listed. If it is not, the live VPS backend is older than the frontend; this is HB-1 (U4.13). Do not redeploy until you approve it.
2. Run `curl -I https://hearth.pages.dev/` and note the security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`). This is for U4.14 (FP-11).
3. Run `tools/playback-check/index.html` (on branch `u3-1-laptop-playback`, not yet merged) on your laptop with a stream URL from your library and send the verdict. This is for B-2 and B-30.
4. After the backend is deployed (U3.4.9.1), read the `stream start … first_byte=` log line on the VPS for three playbacks and send the numbers. This is for HB-4.
5. Decide O-49 (audio track selection) and O-50 (embedded subtitles). The agent recommendations are in the decision register in `PLAN.md`. U3.2.1 and U3.2.3 wait for these.
6. Decide O-51 (unsupported formats) before U3.3. Decide O-52 (quality control) before U3.5.4.1.
7. Decide O-53 (thumbnail preflights) and review O-54 (token storage) before U4.14 and U3.4.9.2.
8. Run a Neon query to count `files` rows with `audio_tracks IS NULL` (U3.3.2.1). Send the count, not the rows.

## N. U3.2.1 multi-audio owner checks (24-12-2026)

The audio track branch (`u3-2-multi-audio`) is not merged and nothing here deploys it. Record results in `TEST_PLAN.md` (U3.2.1) and tell the agent.

1. Open a multi-track file on your Android phone and on your Samsung TV. Check that the audio menu shows Original / Default and the Telugu, Hindi and English tracks only. Check that switching continues from the same position, with sync kept, and that seek and resume work. Send the result for each device.
2. Check a file with an AC-3 track on each device. Chrome on desktop cannot play AC-3 through MSE, so the remux path re-encodes it to AAC. Report whether the audio plays.
3. Confirm the desktop Chrome result on your laptop: switch tracks on a real file from the library.
4. On the VPS, after the backend is deployed (not before your go-ahead), measure one remux of a real 2-hour file: peak RSS, CPU, first-frame time and the bytes read for a seek. Send the numbers. They decide the value of `REMUX_MAX_CONCURRENT` (the default is 1 until measured, as O-55 proposed; range 1 to 4). Admission now happens before any probe or measure, so the limit covers every ffmpeg run.
5. Note for your review: the remux URL carries the stream token `t`, and FFmpeg receives the source URL in its argument list, so the token is visible to other local processes on the VPS. HLS and hls.js are not used.
6. Decide (no code change until you answer): the remux source URL, with the stream token, is in FFmpeg's argument list. Local users who can list processes on the VPS can read it for the life of that session. The token is limited to one file and one device, and each new request is still checked. Options: (a) accept this under your VPS process-visibility policy; (b) replace it with a short-lived internal token bound to the file and session, which changes the auth gate and needs its own review first.
7. Decide (no code change until you answer): when a file's default audio is not its first track and remux is unavailable (browser without MSE, unsupported video, or a failed remux), playback falls back to the first track. Options: (a) keep that fallback with a notice; (b) show an error card instead of playing a different track than the default.

## O. U3.2.3 embedded subtitles: decisions taken and owner checks (25-12-2026)

The branch `u3-2-embedded-subs` (PR #160) is not merged and nothing here deploys it. The owner asked the agent to decide these points from the O-50 answer; the decisions and their reversal paths are below.

Decisions taken (change any of them by telling the agent):
1. Cost: extraction stays on. Each new upload of a Matroska file with English text subtitle tracks is read once in full from Telegram. Switch it off with `EMBEDDED_SUBTITLES_ENABLED=false` in the VPS environment.
2. Contention: a viewer's audio-track request does not wait behind extraction. It stops the running extraction, takes the FFmpeg slot, and the extraction retries from the start (up to 3 attempts, and it gives up after waiting 10 minutes for a free slot). The one-process cap is kept. A viewer's request gets `REMUX_BUSY` only when another viewer's session holds the slot.
3. Backfill: not done. A backfill would read every existing Matroska file once, which is a bulk job the owner has not asked for. Upload-time extraction only covers uploads made after deploy. A backfill can be a separate task, started only with your go-ahead.

Owner checks after deploy (not before your go-ahead):
1. Upload one 2-hour Matroska file with an English subtitle track. Send the time from upload to the new subtitle row appearing, and the peak RSS and CPU of the ffmpeg process during it (the backend logs failures only; use `ps` or `top`).
2. Start an audio-track switch while that upload is extracting. Confirm the viewer gets the track and the extraction still completes afterwards.
3. In the player, check that the embedded English track is listed (its title or "English"), Off by default, and shows cues.

## P. U3.2.4.2 and U3.2.5 owner checks (27-12-2026)

Decisions taken by the agent, reversible:
1. Caption line: the browser keeps the subtitle track hidden and the player draws the caption at 1.1 × the device font token, above the measured bottom bar. Subtitles stay on while the phone is locked (before, the browser's own subtitle stayed visible during a lock). Reverse by restoring the lock check in `MediaPlayer.tsx`.
2. Subtitle that fails to load: it turns Off and shows "Subtitles couldn't load. Playing without them." Playback continues.
3. Silent audio: after 3 s of picture with no decoded audio, the note "Audio can't play in this browser for this file." shows under the top bar. It is never an error card. Only files with an audio track are checked.

Owner checks:
1. Approve the three caption screenshots at 390×844 (phone), 1280×800 (laptop) and 1920×1080 (TV). U3.2.4.2 acceptance. The screenshots were sent with the work.
2. On a phone and a TV browser, check the silent-audio note's position under the top bar, and that it does not cover the title or the top-right buttons.
3. On a phone, lock the controls during a captioned video and confirm the caption stays on screen.
4. Check a file whose audio Chrome cannot decode on your own device (for example an AC-3 file on a browser without AC-3). Confirm the note appears and no error card does.

## Q. U3.3 owner checks and exception record (26-12-2026)

Decision taken by the agent under the owner's instruction, reversible:
1. O-51: unsupported formats show one clear message ("This device can't decode this file's format."). No server remux, no transcoding on the VPS. Reverse by a new decision if the device results show a bad case.

Owner checks:
1. U3.3.1.3: play the HEVC MP4 and HEVC MKV samples (and an AC-3 file) on Edge, Android Chrome and the TV browser. Record for each: picture plays, or the message shows, or neither. Update B-2 and B-30 in the register with the result.
2. U3.3.2.1: run on Neon and record the counts:
   `SELECT COUNT(*) FROM files WHERE file_type IN ('video','audio') AND audio_tracks IS NULL;`
   `SELECT COUNT(*) FROM files WHERE file_type IN ('video','audio') AND audio_tracks IS NOT NULL AND video_string IS NULL;`
   The first count is files never probed. The second is files probed before U3.3.2, which switch audio through the live probe. A backfill of the second group needs your go-ahead. It is not run.
3. The new column `files.video_string` is added automatically on backend startup (the same reconcile as `audio_tracks`). No manual SQL is needed.

Exception record for U3.3.2.2 ("no probe in the playback path"):
- `measure_start` still runs one short ffmpeg run and one ffprobe per audio switch. It finds the true start time after a seek. Replacing it needs a design decision (for example, storing keyframe times at upload). Not done.
- Files probed before U3.3.2 still get one live ffprobe, cached for the usual TTL. This goes away after the backfill in item 2.

## R. VPS audit, 26-12-2026 (owner actions)

Findings come from the production journal (7 days) and the VPS config. Nothing here has been changed on the VPS.

| # | Action | Why | Status |
|---|---|---|---|
| R1 | Deploy this branch by tag, after merge | Fixes the pool exhaustion, the producer close error and the delete loop (see PROGRESS, U4.2) | Open |
| R2 | After deploy, re-run the counts: `QueuePool` lines, `GeneratorExit` lines, `MESSAGE_DELETE_FORBIDDEN` lines | Confirms the fixes on production | Open |
| R3 | Give the bot the "Delete messages" admin right in the storage channel, or accept that deletes of those messages keep failing | 13 refusals on message IDs 16, 23, 25 and 29 (`403 MESSAGE_DELETE_FORBIDDEN`). Retries are now stopped, but the messages stay | Open |
| R4 | Play one Telegram video from `teleplay.pages.dev` | Two `AUTH_KEY_UNREGISTERED` errors on Dec 19 (one event, no recurrence since). Session file is still being written. Confirms the session is healthy | Open |
| R5 | Before cutover, change `/etc/hearth/hearth.env`: `WEB_BASE_URL` and `CORS_ORIGINS` still point to `teleplay.pages.dev`; add `hearth.pages.dev`; add a preview regex for `hearth` (`CORS_ORIGIN_REGEX` covers `teleplay` only) | U4 cutover | Open |
| R6 | Decide whether to turn on Caddy access logs with `?t=` redacted. Today `skip_log` in the Caddyfile does nothing, because there is no `log` directive, so Caddy logs no requests | Needed to attribute errors to routes | Open (config change) |
| R7 | Decide on FFmpeg: not installed on the VPS (`ffmpeg` and `ffprobe` missing) | Remux and probes need it. Needs a go-ahead and a memory measurement against the 400 MB budget | Open |
| R8 | Keep the connection pool at 3 + 2 for now. Revisit only if pool timeouts return after R1, and measure memory first | Pool size costs memory and Neon connections | Open |
| R9 | Confirm whether the restarts on Dec 24 at 00:06 and 08:38 UTC were manual | Restart history; errors continued after 00:06 and stopped after 08:38 | Open |

## J. Sign-off record

| Milestone | Owner name | Date | Notes |
|---|---|---|---|
| Documentation approved (B4) | | | |
| Login frozen (E1) | | | |
| Home frozen (E2) | | | |
| Player frozen (E3) | | | |
| Staging smoke (F4) | | | |
| Production cutover (F5) | | | |
| Decommission (G3) | | | |
| Tag v2.0.0 (H2) | | | |

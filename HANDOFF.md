# Session Handoff — Hearth Deploy Run (v2)

You are continuing the **Hearth** production build toward a **2026-11-19 launch**.
This v2 handoff supersedes the T12-era handoff for ALL remaining work.

* **Repository:** `EaruvaTeja/TelePlay`
* **Audited code baseline:** `84926670051242bbbcd5afae378aa6f319ded062` (main, T1–T12 merged via PR #16; full static audit performed 2026-11-19)
* **Work branches:** `hearth/<task-id>` cut from latest `main` (e.g. `hearth/t12.1`, `hearth/t13`, `hearth/t14`)
* **Current production release:** tag `deploy-T13.11-rc` at commit `e7f60d7141f1db0e0a0e306c6619314228d64326` (owner-deployed). The earlier **T14** `v1.0-rc` note is historical and is not the current VPS tag; deploy only the pinned release tag confirmed in the owner handoff below.
* **Docs-only owner commits** may land on main after the baseline; they do not invalidate the code audit. T14 re-runs every gate at the final SHA.
* **Fallback if launch day runs out:** owner-only soft launch (no family invites, no irreplaceable media). NEVER skip a P0 gate to hit the date.

---

## Mandatory Operating Rules (read before doing anything)

1. **Read State First:** Read `PLAN.md` and `PROGRESS.md` immediately. Execute **ONLY** the next unchecked task (`T-number`) in `PROGRESS.md`.
2. **Trust the Verified Baseline:** Do NOT re-audit from scratch, re-plan, or renumber tasks. The 2026-11-19 static audit at the baseline SHA is recorded in `AUDIT_REPORT.md` (created by T12.1). The "Verified Baseline Facts" below are CONFIRMED — do not "fix" them again.
3. **Frozen File Mandate:** `web/src/components/MediaPlayer.tsx` is **FROZEN** — byte-identical, `git diff --stat -- web/src/components/MediaPlayer.tsx` must be empty except for a currently active, explicitly authorized task sub-scope recorded below. Preserve every export it imports: from `web/src/lib/api.ts` → `TelegramFile`, `formatDuration`, `useUpdateProgress`, `useFile`, `api`; from `web/src/lib/store.ts` → `useAppStore`. Preserve localStorage keys `hearth_player_prefs` and `hearth_device_id` (`DEVICE_ID_KEY`).

   **2026-11-19 — OWNER-AUTHORIZED one-time exception for T12.3:** `MediaPlayer.tsx` SPEEDS constant (+ minimal speed-chip layout if required) to provide 10 playback speeds. Freeze resumes for all subsequent tasks; all other `MediaPlayer.tsx` content remains untouched.

   **2026-11-20 — OWNER-AUTHORIZED one-time mobile exceptions for T12.86/T12.87/T12.90.2:** three scoped changes are authorized.
   * **Exception #2 (T12.86):** mobile-only auto-landscape. TV/PC behavior must remain byte-identical in behavior, exports and `localStorage` keys remain unchanged.
   * **Exception #3 (T12.87):** mobile-only tap on the player = controls, while a center control button toggles play/pause. TV/PC behavior must remain byte-identical in behavior, exports and `localStorage` keys remain unchanged.
   * **Exception #4 (T12.90.2, owner-authorized 2026-11-20):** fix Scrubber and VolumeBar pointer-to-ratio mapping during the phone-only iOS CSS pseudo-landscape transform. Use the visual vertical pointer coordinate against the element height; preserve local-coordinate paint behavior and all other player behavior.

   **2026-11-20 — OWNER AUTHORIZATION, Exception #5 (T13 phase):** `MediaPlayer.tsx` may be changed only within the listed sub-scope of its matching task, and is re-frozen when that task ends:
   * **#5.1 T13.2:** remove bottom-bar volume cluster (all devices).
   * **#5.2 T13.3:** controls auto-hide 4s → 3s (one constant + comments).
   * **#5.3 T13.4:** phone portrait-first, compact bar, remove auto/pseudo-landscape, iOS fullscreen fallback (phone only).
   * **#5.4 T13.5:** glass center play/pause button (class strings only).
   * **#5.5 T13.6:** phone drag gestures for brightness/volume + indicator.
   * **#5.6 T13.7:** TV/PC/tablet side buttons + D-pad navigation extension.
   * **#5.7 T13.8:** phone control lock with drag-to-pause/play.
   * **#5.7.1 T13.8.1:** phone lock UX only: 1-second hold-to-unlock progress, clearer lock instructions, and right-drag feedback.
   * **#5.7.2 T13.8.2 (owner-authorized 2026-11-20):** phone lock UX only: state-aware Pause/Play indicator, right-drag progress dot, removal of visible drag instructions, and compact lock notices.
   * **#5.8 T13.10:** DeviceLimitDialog title/body text only (no logic).
   TV/PC behavior may change only for #5.1 (volume removal), #5.2 (hide time), #5.4 (glass button), #5.6 (side buttons + bar-end navigation), and #5.8 (text). Everything else on TV/PC stays byte-identical.

   Each mobile exception must freeze independently after its task. No exception may remove or rename exports, or add/remove/rename `hearth_player_prefs` or `hearth_device_id` (`DEVICE_ID_KEY`); any preference-field addition must be additive and limited to the authorized task.

   **T12.86 completion:** exception #2 is implemented and frozen. **T12.87 completion:** exception #3 is implemented and frozen; phone surface taps only toggle controls, while center and bottom-bar controls own play/pause. TV/PC surface actions and the remote/keyboard map retain their prior behavior. **T12.88 FINAL FREEZE:** no further `MediaPlayer.tsx` changes are allowed without a new, explicit owner authorization. **T12.90.2 completion:** exception #4 is implemented and frozen immediately afterward. The parity matrix and source checks are recorded in `AUDIT_REPORT.md`; Android/iPhone, Tizen, and PC runtime checks remain **VERIFY ON DEVICE**. **T13.1 status:** Exception #5 was recorded but not exercised by that docs-only task. **T13.2 status:** sub-scope #5.1 was used only to remove the bottom-bar volume cluster and its slider-only mechanics; it is re-frozen. **T13.3 status:** sub-scope #5.2 was used only to change the shared controls auto-hide interval to 3 seconds and update its duration wording; it is re-frozen. The T13.3 audit records an existing special media-key path that does not re-arm through `revealControls`; it was left unchanged under the one-constant/comments scope. **T13.4 status:** sub-scope #5.3 was used only for the phone portrait-first controls, removal of auto/pseudo-landscape, and phone-only WebKit fullscreen fallback; it is re-frozen. Phone/iOS/Android, TV, and PC runtime checks remain **VERIFY ON DEVICE**. **T13.5 status:** sub-scope #5.4 was used only to apply the glass appearance to the two center Play/Pause buttons; it is re-frozen. Dark/bright-frame and TV focus-ring checks remain **VERIFY ON DEVICE / VERIFY ON TV**. **T13.6 status:** sub-scope #5.5 was used for phone-only brightness/volume drag gestures, additive brightness preference, and reusable transient indicator; it is re-frozen. Portrait/landscape/fullscreen gesture behavior and iOS volume fallback remain **VERIFY ON DEVICE**; Samsung TV parity remains **VERIFY ON TV**. The current task pointer is T13.7.

**T13.7 completion:** Exception #5 sub-scope #5.6 was used only for TV/computer/tablet brightness and volume side buttons, shared-indicator feedback, and additive D-pad navigation; it is re-frozen. Samsung TV focus/navigation and held-OK behavior remain **VERIFY ON TV**; PC/tablet physical behavior remains **VERIFY ON DEVICE**. Current task pointer: T13.8.

**T13.8 completion:** Exception #5 sub-scope #5.7 was used only for phone control lock, the locked handle, and drag-to-pause/play; it is re-frozen. The pre-existing Back key handler routes Escape, Backspace, BrowserBack, GoBack, and keyCodes 461/10009 to `handleBack`; that handler closes settings first, closes the player for an open dialog, hides visible controls while playing/not buffering, and otherwise closes the player. No player or app `popstate` handler exists; `App.tsx` only uses `history.replaceState` to remove the one-time `code` query parameter. While locked on phones, the first Back shows the handle with “Tap the lock to unlock”; a second Back within 2 seconds closes the player. Phone gesture and lock behavior remain **VERIFY ON DEVICE**; Samsung TV parity remains **VERIFY ON TV**. Current task pointer: T13.9.

**T13.9 completion:** No MediaPlayer exception was used; this task was limited to the backend count endpoint, its tests, and an API contract comment. Exception #5 remains re-frozen. After deployment, endpoint behavior for family and guest callers remains **VERIFY ON VPS**. Current task pointer: T13.10.

**T13.8.1 completion:** Owner-authorized sub-scope #5.7.1 was used only for the phone lock's hold-to-unlock guidance/progress, discoverable right-drag hint, and drag feedback; it is re-frozen. TV/PC/tablet and playback/session logic remain unchanged. Physical touch behavior is **VERIFY ON DEVICE**. Current regular task pointer remains T13.10.

**T13.8.2 authorization:** Owner-authorized sub-scope #5.7.2 is limited to the phone lock UI: keep the closed Lock icon, show Pause while synchronized playback state is playing and Play while paused, replace the idle cues with a threshold-progress dot only during a rightward drag, remove visible drag instructions, and simplify/compact lock notices. Preserve the one-second hold, 32px toggle threshold, pointer safeguards, playback state engine, and all non-phone behavior. Allowed files are `MediaPlayer.tsx`, `mobilePlayer.ts`, its tests, `index.css` existing `hp-lock-*` styles only, and the four task docs. Re-freeze the sub-scope after completion; physical phone behavior remains **VERIFY ON DEVICE**. Current regular task pointer remains T13.10.

**T13.8.2 completion:** Exception #5.7.2 was used only for the phone lock's state-aware action icon, right-drag progress dot, lock notice copy/sizing, and screen-reader reference cleanup; it is re-frozen. TV/PC/tablet behavior and playback/session logic remain unchanged. Physical phone behavior remains **VERIFY ON DEVICE**. Current regular task pointer remains T13.10.

**T13.10 completion:** Exception #5.8 was used only for the DeviceLimitDialog title/body copy and is re-frozen. The home live-devices chip is mounted with FileBrowser, is non-focusable, and uses the server-provided limit; no backend, limiter, playback, or auth behavior changed. Source and unit-test review confirms the existing limit/stop/TTL flow; actual client/server behavior remains **VERIFY ON DEVICE / VERIFY ON TV / VERIFY ON VPS** as listed in `AUDIT_REPORT.md`. Current task pointer: T13.11.

**T13.11 completion:** No MediaPlayer exception was used. Exception #5 is closed: sub-scopes #5.1–#5.8, including #5.7.1 and #5.7.2, are complete and re-frozen; `MediaPlayer.tsx` is frozen again. The tested code candidate is `c7d82f53f28fb823c79fb047aec4794fd63a84ba` (tree `ca77f9ac70da58a4fa152e8a27d24268be3005f6`). T13.11 changes documentation only. Current task pointer: **OWNER deploy step**.
4. **Strict Scope Lock (locked product):** Web-only, flat shared library (no folders/search/multi-select/rename/move/QR/public links/transcoding/Redis/Android). Family = 8-digit one-time code (5 min TTL). Guest = 6-digit PIN, 24 h, play-only, no refresh token. **Max 2 concurrent streams HOUSEHOLD-WIDE** (1 guest + 1 family = full; 3rd device → 409 popup, zero bytes). 5 login attempts/device/hour (+20/IP/hour). Telegram-first delete with DB compensation. Samsung Tizen TV browser is the PRIMARY client.
5. **Preserve Known-Good Code:** auth-before-cache in `routers/streaming.py`; atomic one-time login-code consumption (`DELETE … RETURNING`); fail-closed config validators; HMAC-peppered guest PIN + constant-time compare; family `ver`/membership + guest `gv` revocation on the media path; Telegram-first delete & upload compensation; filename sanitizer and `escape_like` (already correct — never run "repair" scripts on them).
6. **Gate Verification Required:** Run the task's Gate from `PLAN.md` yourself before committing. Never weaken or delete an existing security test to make a suite pass. Cross-platform note: `caddy validate` / `systemd-analyze verify` may not exist on the dev machine — run them if available, otherwise do a documented static review; live validation is MANDATORY on the VPS in T15 before reload.
7. **Atomic Commit & Progress Update:** On green gates: tick the task box in `PROGRESS.md`, set `Current Task` to the next task, append ONE log line. Stage only the task's exact files + `PROGRESS.md` (+ `AUDIT_REPORT.md` where the task says so).
8. **Scope Boundary Check:** If you must touch any file outside the task's explicit file list in `PLAN.md`, STOP and report why before changing anything.
9. **Deployment Resource Constraints:** The owner’s actual NeoHeberg server is a Debian 13 (trixie) LXC container on a Proxmox host, with 512 MB RAM, 512 MB swap, and approximately 3.1 GB free disk. Python 3.13 is the explicit production choice because it is native on trixie; pinned dependencies support Python 3.11–3.14. A uv-managed Python 3.11 venv is the fallback only if Python 3.13 gates fail. Run `uvicorn --workers 1` (playback slots, rate limits, caches, and Telegram clients are process-local). Neon PostgreSQL only (no SQLite). No Docker, no Redis, no helper bots, and no Alembic on deploy day. Pinned `requirements.txt`; `npm ci` (never `npm install`); Node 20 LTS. No broad dependency upgrades.
10. **Publish Before Session End:** Push the task branch to origin. Never leave commits only local.
11. **Log Format:** `PROGRESS.md` log lines contain NO commit SHA: `YYYY-MM-DD | T<n> | gate result`. `git log` is the authoritative SHA record.
12. **Single Final Commit:** The task's code, tests, docs and `PROGRESS.md` land in ONE final commit using the exact message given in `PLAN.md`.
13. **Git Flow (owner-merged PRs):** Work on `hearth/<task-id>` from latest main. NEVER commit or push to `main` directly. NEVER create, approve, or merge a pull request. The owner reads your report, creates the PR, and merges it personally.
14. **Secrets & Evidence:** Never put real tokens/keys/PINs/codes/URLs-with-secrets in code, chat, logs, tests, or reports. Label every claim: `CONFIRMED` (you ran/saw it), `VERIFY ON VPS/ACCOUNT`, or `NOT VERIFIED`. A committed "gate passed" note from a past session is NOT a fresh run.

---

## Verified Baseline Facts (static audit 2026-11-19 @ 8492667 — do NOT re-fix)

* All 8 T12 deletions done; no broken imports; `deploy/` does not exist yet; 120 backend test functions; `compileall` PASS; no hardcoded secrets; `.gitignore` excludes sessions/env/SQLite.
* **Playback cap is already GLOBAL/household-wide** (single slot dict in `playback.py`, `MAX_PLAYBACK_DEVICES=2`). The Master Review MD's "per user" wording was wrong. Do not change the limiter.
* **Context/actions sheet already exits** via Close button, Esc/Backspace/BrowserBack, keyCode 461/10009, and backdrop click, with focus restore. The owner's "can't exit delete menu" report predates this SHA — verify live in T15 before touching anything.
* Manage mode already has Done + Esc + Tizen Back (10009) exit; TV delete = long-press OK → actions sheet, or Manage → OK on card → Delete → confirm (Cancel default focus).
* Guest header shows **Logout only** (no Add/Manage/Delete); Add sheet is info-only ("Forward a video to @bot"), no QR. Sections = Continue watching + All videos only, **newest-first**.
* Rate limit: 429 + `Retry-After` + structured detail; keypad cooldown UI; success resets bucket. Family/guest codes fully separate (8 vs 6 digit schema patterns, different stores/endpoints — cross-entry rejected).
* `/logout` = this device only; `/logout-all` = `auth_version++` + `stop_owner`. Guest revocation (`/guest off`, rotation, 24 h expiry) enforced server-side on the media path.
* Known OPEN items → fixed by **T12.1** only: `SYNC_ON_STARTUP` ignored in `main.py`; `sync_with_channel()` lacks a mass-deletion safety guard; `/help` omits TTLs and wrongly lists photos; `gate4_check.py` help says 6 digits; `scripts/smoke_db.py` duplicate imports.
* Deferred (P2, post-launch, NOT deploy blockers): `app/__init__.py` eager import of `main`; Folder-era schema remnants (do NOT drop columns/tables now); `test_schema_migration.py` teardown fragility (leave unless it breaks).

## F-01/F-02 closure status — after T12.81/T12.82

* **F-01 — CLOSED IN CODE (T12.81), CONFIRMED by source and regression tests:** family stream tokens carry `ver`, bind `uid` to `User.id`, and require current version plus active membership before cache access. **VERIFY ON VPS:** live logout-all/user_remove invalidation of already-issued URLs.
* **F-02 — CLOSED IN CODE (T12.82), CONFIRMED by source and regression tests:** `family_members.active` governs bot/API access, including existing-user verify-code; `AUTH_USERS` remains only the bootstrap fallback on DB-connectivity errors. **VERIFY ON VPS:** live member add/remove and verify-code behavior, including DB-wake recovery.
* The 2026-11-20 owner authorization superseded the prior do-not-refix instruction for F-01/F-02 only; both code remediations are complete. T12.89/T12.90/T12.91/T12.92 cover the remaining schema, reliability, provenance, VPS-resource, and live-evidence work, not reassignment of these completed fixes.

## 2026-11-20 post-incident state

* **CONFIRMED — incident outcome:** the VPS origin was repointed to GitHub; the live deployment SHA is `c0aa30f28408add60574de9f9385912131b5524a`, deployed under tag `deploy-T12.7`; the silent-bot condition was fixed by unconditional bot-module import in lifespan.
* **CONFIRMED — egress state:** WARP SOCKS5 `127.0.0.1:40000` is present for GitHub IPv4 egress.
* **CONFIRMED — stale artifact:** stale bundle `/opt/hearth/hearth-v1.0-rc.bundle` remains at SHA `7629f0a`.
* **CONFIRMED — VPS resources:** disk is 75% used (3.0 GB of 4.0 GB); RAM is 210 MB used of 512 MB.
* **VERIFY ON VPS:** actual origin HEAD, service liveness, WARP routing, bundle removal/archive, and live memory/disk measurements must be rechecked before T15.

## T12.90 release-freeze candidate

* **CONFIRMED by source/tests:** lifespan fails closed if no bot handlers register; playback device IDs cannot be taken over across owners; runtime stream auth-key failures mark the affected Telegram client unhealthy, stop its retries, and expose an operator recovery reason; startup sync and the `sync_with_channel()` default are dry-run only, with explicit `/sync confirm` protected by the existing safety guard.
* **CONFIRMED by configuration:** the refresh-token default is 30 days and remains environment-overridable. Accepted household residual risk: a refresh token stolen from a household device may remain usable until expiry or revocation; the full token-rotation matrix is deferred to P2.
* **CONFIRMED by file verification:** `files/app_banner.png` is replaced with the owner-supplied image. Exact hash, Git tracking, and commit evidence are recorded in the T12.90 final gate section of `AUDIT_REPORT.md`.
* **VERIFY ON VPS:** Telegram unhealthy-client reporting and the operator recovery workflow; cross-account device-ID conflict behavior; `/sync confirm` safety-abort response; and banner rendering after deployment. No live VPS behavior is claimed by this local task.
* The T12.90 clean-checkout gate evidence and freeze-candidate tree/SHA are recorded in `AUDIT_REPORT.md` and `PROGRESS.md`. T12.91, T0-R, T12.92, T15-R, and T16-R remain **ON HOLD**. The owner tags `deploy-T12.90-rc` only after merging the reviewed branch; this task does not deploy or create a tag.
* **T12.90.2 refresh — CONFIRMED:** the clean-checkout candidate snapshot `81c41f02c40b60620a9f5c84484f53177af99c72` (tree `fbfe33b3f77f0a2a7980b65e7c0c8eb3d530f5ba`) supersedes freeze candidate `e9f1704`. Exception #4 is frozen again after T12.90.2; pseudo-landscape seek/volume and device-orientation behavior remain **VERIFY ON DEVICE**.

---

## Agent Report Format (end of every task)

```
TASK: <T-id> — <name>
BRANCH: hearth/<task-id>   COMMIT: <sha>   (pushed; PR NOT created — owner merges)
FILES CHANGED: <exact list>
GATES RUN: <command → result, one per line; include test counts>
MEDIAPLAYER CHECK: git diff --stat -- web/src/components/MediaPlayer.tsx → empty
PROGRESS.md: ticked <T-id>, Current Task → <next>, log line appended
RISKS / VERIFY-ON-VPS ITEMS: <list or "none">
NEXT TASK: <T-id>
```

---

## Deployment Canon (T13 builds it, T15 runs it)

```
/opt/hearth/app/                  # git checkout at RELEASE_SHA (hearth-owned)
/opt/hearth/app/backend/.venv/    # pinned requirements.txt only (no dev deps)
/etc/hearth/hearth.env            # 0640 root:hearth  (service reads via group)
/etc/hearth/duckdns.env           # 0600 root:root
/var/lib/hearth/session/          # 0700 hearth:hearth  (TELEGRAM_SESSION_DIR)
/var/backups/hearth/              # 0700 hearth:hearth
```
* One Uvicorn worker on `127.0.0.1:8000`; Caddy is the only public entry (80/443 + restricted SSH; 8000 never public).
* journald logs; Caddy must NOT log query strings on `/api/stream/*` (signed `?t=` tokens); `/health*` blocked at Caddy (check via SSH loopback only).
* `Cache-Control: private, no-store` on media must survive the proxy; no CDN caching of API/media.
* Exact Pages origin in `CORS_ORIGINS`/`WEB_BASE_URL`; `VITE_API_URL` is build-time public — never secrets in any `VITE_*`.
* Bot-token MTProto sessions re-auth automatically if lost, but still persist + back up the session dir; never run two instances on the same session files.
* In an LXC, systemd `Memory*` limits may be enforced by the host: verify `systemctl show hearth -p MemoryMax,MemoryHigh`. Treat host-enforced limits separately from service-local measurements.
* `ufw` or `nftables` may be unavailable on the server. Bind Uvicorn to `127.0.0.1:8000` and use the provider firewall as the primary isolation; an external `:8000 refused` test is the real firewall gate.

## Phase R — NeoHeberg Reachability Gate (OWNER, run ASAP, before T15 deploy)

NeoHeberg VPS offers include public IPv6; dedicated inbound IPv4 may be a paid option. On the VPS:
`curl -4 -fsS https://api.ipify.org` and `curl -6 -fsS https://api64.ipify.org`.
1. Dedicated public IPv4 inbound → DuckDNS **A** record + Caddy. Proceed.
2. IPv6-only inbound → open `https://test-ipv6.com` in the **Samsung TV browser**. If TV has working IPv6 → DuckDNS **AAAA** (duckdns script `ipv6=` param) + Caddy (LE validates over IPv6). Proceed.
3. IPv6-only AND TV lacks IPv6 → STOP. Owner chooses: paid IPv4 option / different host / Cloudflare Tunnel (needs a domain; evaluate video performance/ToS). **No silent architecture switch.**
Also verify in the NeoHeberg panel: free-VPS renewal policy, firewall (22/80/443), egress fair-use. Record the result in `PROGRESS.md` → Deployment Readiness.
* 2026-11-19: CLIENT side CONFIRMED — Samsung TV + laptop show working IPv6 (neoheberg.fr/en/ipv6-detector and test-ipv6.com). SERVER side pending: curl -4/-6 on VPS + inbound AAAA test at T15. Expected path: DuckDNS AAAA + Caddy IPv6.

## Security Invariants (never regress)

Auth before any cache/byte on every GET/HEAD/Range · stream tokens bound to file+device+owner · family ver/membership + guest gv checks · one-time codes · fail-closed roles (`unknown` in store, `guest` in DB) · Telegram-first delete (DB retained + reported on Telegram failure) · no secrets/PINs/JWTs/signed URLs in any log · sessions 0700/0600, env 0640, nothing secret in Git/Pages/chat.

## Rollback (summary)

Keep previous SHA available; stop service before switching code; never roll back across incompatible schema; env + sessions live OUTSIDE the checkout so code rollback can't delete them; never drop tables to "fix" schema — restore the verified Neon dump instead (record time/cause; post-backup uploads may be lost); restore sessions only to the single instance with correct ownership/modes.

## T13.11 OWNER Deploy Handoff — COMPLETE

**CONFIRMED — owner executed:** T13 phase merged as PRs #40–#52. Production
release is annotated tag `deploy-T13.11-rc`, tag object
`38e970d1e983d992db041551dd1711b340671116`, peels to commit
`e7f60d7141f1db0e0a0e306c6619314228d64326` (merge PR #52). Deployment completed
2026-11-20 at `17:03:06Z`; the service restart began at `16:51:05Z`. Previous
release/rollback anchor is annotated tag `deploy-T12.90.2-rc`, tag object
`3d104a39a2109b78ea91fc920a4c07b813a5f7ee`, peels to
`a910a72cb29e975b93febc7eb7d2783c952305d`.

**CONFIRMED — owner executed:** Exception #5 remains CLOSED and
`MediaPlayer.tsx` remains frozen. T13.12 opens no new exception. The T13.11
device/TV/VPS acceptance matrix is **DEFERRED** to production observation.

### VPS checkout transport

**CONFIRMED — owner executed:** `git remote -v` on `/opt/hearth/app` is empty.
Do not use `git fetch --tags` without a URL, and do not add a remote. The host
has NAT64 GitHub access at this deployment; if GitHub is reachable, fetch the
tag by explicit URL:

```bash
sudo -u hearth git -C /opt/hearth/app fetch --no-tags https://github.com/EaruvaTeja/TelePlay.git refs/tags/deploy-T13.11-rc:refs/tags/deploy-T13.11-rc
```

If GitHub is unreachable, transfer a verified incremental bundle to the VPS.
The prepared `hearth-t13.11-rc.bundle` was 654 KB, passed `git bundle verify`,
and required the existing `a910a72` prerequisite; it was not needed for this
deployment. Verify and fetch the tag directly from the bundle path (never add
the bundle as a remote):

```bash
sudo -u hearth git -C /opt/hearth/app bundle verify /path/to/hearth-t13.11-rc.bundle
sudo -u hearth git -C /opt/hearth/app fetch --no-tags /path/to/hearth-t13.11-rc.bundle refs/tags/deploy-T13.11-rc:refs/tags/deploy-T13.11-rc
```

Then verify the tag peels to the approved commit and check it out:

```bash
sudo -u hearth git -C /opt/hearth/app rev-parse 'deploy-T13.11-rc^{commit}'
sudo -u hearth git -C /opt/hearth/app checkout --detach deploy-T13.11-rc
```

The prior `/opt/hearth/hearth-t12.90.2.bundle` remains an offline rollback
source. Do not remove or use it as a Git remote.

### Deployment result — CONFIRMED — owner executed

- The VPS pre-deploy count probe returned **405** on the old server because its
  `DELETE /playback/{device_id}` route pattern matches the path with a
  disallowed method. After deployment, an unauthenticated count request
  returned **401**, as expected for the new authenticated route. The home chip
  treats both 404 and 405 as unavailable on the old server. An authenticated
  guest/family count smoke remains deferred below.
- Preflight: `/` disk 4.9G total, 2.1G used, 2.6G available (44%); RAM 512 MB
  total, 389 MB available; swap 51/512 MB. Unit runs one worker on loopback
  `127.0.0.1:8000`, with `MemoryHigh=350M`, `MemoryMax=400M`,
  `ProtectSystem=strict`, and the session directory as the writable path.
- Before checkout, VPS HEAD was `a910a72` (`deploy-T12.90.2-rc`), service was
  active, and `/health/ready` returned 200. After checkout, HEAD was
  `e7f60d7` (`deploy-T13.11-rc`) and the worktree was clean.
- Requirements and database models were unchanged between release tags; no
  pip install, migration, or web build was performed on the VPS. `pip check`
  reported “No broken requirements found.”
- After the restart, readiness was `000` for about 28 seconds while lifespan
  startup ran, then returned 200 at about 32 seconds; the count probe returned
  401. Health body was
  `{"status":"ready","checks":{"database":true,"telegram":true}}`.
- Journal reported a clean shutdown, new PID 61197, 17 bot handlers
  registered, database initialized, Telegram main_bot started, startup sync
  disabled, application startup complete, and Uvicorn listening on loopback.
  The only post-restart warning was the owner's unauthenticated count probe
  (“Missing authentication token”); no traceback appeared under the new PID.
- Post-deploy `MemoryCurrent` was 120426496 bytes (~115 MiB), with 372 MB
  available. `/var/log/hearth-deploys.log` recorded ATTEMPT
  `2026-11-20T16:50:02Z` and SUCCESS `2026-11-20T17:03:06Z`.
- **CONFIRMED — owner executed:** `teleplay.pages.dev` was published from
  `main`; production acceptance UI smoke is not claimed complete.

### Rollback and phase state

Rollback anchor is `deploy-T12.90.2-rc` at `a910a72`. The T13 release introduced
no dependency or database-schema changes; the previous web deployment can
also be restored from Cloudflare Pages. The complete device/TV/VPS smoke
matrix is **DEFERRED** until owner production observation; every item in the
T13.11 consolidated verification list remains untested and is not marked
CONFIRMED or PASS.

`PROGRESS.md` Current Task: **T13 phase closed — production observation (owner)**.

---

## Immediate Startup Instruction

Report the current unchecked task from `PROGRESS.md`, confirm the exact files you will modify, and begin executing that task now.
## Frontend update: pending owner authorization (added 2026-12-11)

* **Pending exception #6 (NOT YET AUTHORIZED):** `web/src/components/MediaPlayer.tsx` may receive a colour-only change (class strings and colour values; no identifiers, logic, imports or exports) under task E4 of `docs/frontend/FRONTEND_UPDATE_PLAN.md`. This becomes authorized only when the owner records approval here. Until then the file stays frozen.
* Frontend update branches follow `E<n>/<name>` from `frontend-production`. The owner reviews and merges each PR; `main` is not touched by this work.

## Frontend update: exception #6 AUTHORIZED (added 2026-12-11)

* **Exception #6 (AUTHORIZED 2026-12-11 by the owner):** this line supersedes the pending entry above. `web/src/components/MediaPlayer.tsx` may receive a colour-only change under task E4 of `docs/frontend/FRONTEND_UPDATE_PLAN.md`: class strings and colour values only, teal theme moved to the Cobalt blue family. No identifiers, logic, imports, exports or storage keys change. The file is re-frozen when E4 is merged. Start only after E3 is merged.

## Frontend update: scope-lock amendment for home features (W-D1, approved 2026-12-15)

* **Amendment (W1.1.2, approved by the owner 2026-12-15):** the home screen may use server-side search, the Manage mode with batch delete, the Thumbnails switch (both roles), the theme toggle, the More sheet and the Add videos sheet, as specified in `docs/frontend/V2_DESIGN_SPEC.md` section 3. No other scope-lock item changes. Folders, rename, move, QR, public links, transcoding (except as W-D21 may approve), Android and Redis stay out of scope.

## Frontend update: exception #7 (AUTHORIZED 2026-12-15 by the owner, in principle)

* **Exception #7:** `web/src/components/MediaPlayer.tsx` may change in task W7 of `docs/frontend/END_TO_END_PLAN.md`, in these sub-scopes only: (a) remove the prepare-renditions call and menu; (b) quality list Auto and Original only; (c) audio section only with two or more tracks; (d) subtitles section only when present, default Off; (e) playback error card per design; (f) stream URL only from `POST /api/playback/start`; (g) phone lock unlocks by one tap on the handle; (h) picture-size menu with the four design options; (i) gestures per design, after the written diff is approved (W7.7.0); (j) colour values only, to the canonical tokens (W-D6).
* Exports and the storage keys `hearth_player_prefs` and `hearth_device_id` do not change. The file is frozen again when W7 merges (W7.9.2).

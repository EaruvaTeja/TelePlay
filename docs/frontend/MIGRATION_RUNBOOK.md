# Hearth migration and release runbook

Status: **PLAN, written 2026-12-15 (W-plan revision 3).** Nothing in this file has been run. Each step is marked with who runs it and the evidence to record.
Owner: Earuva Teja. The owner runs every Cloudflare dashboard step and every VPS command, and creates every tag. The coding agent does not.
Decisions in force: W-D13 (name "Hearth"; `teleplay.pages.dev` kept for about 7 days, then retired), W-D24 (production deploys from `main`; new site `hearth.pages.dev`), W-D25 (release candidate tag `deploy-hearth-v2-rc`; final production tag later), W-D21 to W-D23 (audio and subtitles, see `BACKEND_V2_SPEC.md`).

## 0. Rules for this runbook

1. **No secrets in this file, in git, in PR text or in logs.** Values are shown as names only, for example `CORS_ORIGINS`. Real values go into the Cloudflare dashboard, or `/etc/hearth/hearth.env` on the VPS (mode `0640 root:hearth`, edited with `sudoedit`). Never paste them into chat.
2. **Record evidence.** Each step ends with a line in the release log: date, step ID, result, and any value that is not secret (for example a commit SHA or a row count).
3. **Stop rules.** If a step fails, stop and do not continue to the next step. Use the rollback section (part C) if the service is already changed.
4. **Verify before boot.** The VPS service does not start until the Neon backup is verified and copied off the VPS (`deploy/README.md` section 6), and the schema pre-boot check passes.
5. **Placeholders.** `<pages-origin>` means `https://hearth.pages.dev`. `<RC_SHA>` is the commit the tag points to.

## Part A. Cloudflare Pages (`hearth.pages.dev`)

### A1. Inventory the account (W10.1.1; answered 2026-12-15)

Answer on record: Pages projects: `teleplay.pages.dev` only. Workers: none. The TelePlay deployment stays untouched. Hearth becomes the new target at `hearth.pages.dev`.

1. In the Cloudflare dashboard, list every Pages project and every Worker in the account. Record names only, and the custom domains attached to each.
2. Mark each item `keep` or `retire`. TelePlay Pages (`teleplay`) is `retire` after the transition period (A6). Workers are unknown until listed: the repository has no Workers configuration (checked 2026-12-15).
3. Nothing is deleted until the list is written in the release log.

Evidence: the list of names and the keep or retire mark for each.

### A2. Create the Hearth Pages project (W10.2.1; owner)
1. Pages, Create a project, connect to Git, select the repository `EaruvaTeja/TelePlay`.
2. Project name: `hearth` (the default address becomes `hearth.pages.dev`).
3. Production branch: `main` (W-D24).
4. Build settings:
   - Framework preset: None (Vite is configured in `web/`).
   - Root directory: `web`
   - Build command: `npm run build`
   - Build output directory: `dist` (relative to `web/`; this is the Vite default, confirm in `web/vite.config.*` before saving)
5. Environment variables (Production and Preview):
   - `VITE_API_URL`: the public backend API base, `https://<duckdns-host>/api`. It is public and is compiled into the build, so it is not a secret. It must be set before the first build, because Vite reads it at build time.
   - `NODE_VERSION`: `20`. `package.json` requires Node `>=18` and the repository has no `.nvmrc`; 20 is an LTS release that satisfies it. The owner may change this before saving.
6. Save and deploy. Wait for the build to finish.

Evidence: the build log's last line, the deployment URL, and the output of `npm run build` from the repository head that was deployed.

### A3. Routing and caching (W10.2.2; owner runs the checks)
The repository has `web/public/_redirects` containing `/*    /index.html   200`, which gives single-page-app routing. It has no `_headers` file.

Checks (use the owner's browser or a terminal on the owner's PC; no secrets involved; the test account is on the production backend, W-D30):
1. Open `https://hearth.pages.dev/` and a deep path such as `https://hearth.pages.dev/some/path`. The second must render the app, not a 404.
2. `curl -sI https://hearth.pages.dev/` must show a `cache-control` header that does not allow long caching of `index.html`. Record the value.
3. `curl -sI` on one hashed JavaScript file under `/assets/` must show a long-lived cache. Record the value.
4. Security headers: `web/public/_headers` is added in the W10 PR (W10.2.3, approved W-D31). The Content-Security-Policy starts in report-only mode (W10.2.4). Re-check after deployment with `curl -sI`.

Evidence: the two header values and the result of each check.

### A4. Frontend to backend communication (W10.3.1; owner; production backend with a dedicated test account, W-D30)
1. On the VPS, `CORS_ORIGINS` must include `https://hearth.pages.dev` (step B5). Preview deployments use their own origins and are added only if the owner wants them tested.
2. Open `https://hearth.pages.dev`, open the browser developer tools, and sign in with a test account. The sign-in, library, playback start, heartbeat and logout calls must succeed. No request may show a CORS error.
3. Record the backend base URL used (not the token) and the result of each call.

Evidence: the list of calls and their status codes. No cookie, token or PIN is written down.

### A5. Final check of the new site (W12.1.2; owner)
Run the W9.3 smoke checklist on `https://hearth.pages.dev` after `main` is deployed. Record the date, the commit SHA the site was built from (shown in the build log), and the result of each item.

### A6. Retire TelePlay (W10.4.1; owner; W-D13)
1. The transition period is about 7 days after A5 passes, counted from the date in the release log.
2. During the period, `teleplay.pages.dev` stays in `CORS_ORIGINS` (step B5), so rollback to the old site stays possible.
3. After the period: remove the `teleplay` Pages project, and each Worker marked `retire` in A1. Remove `https://teleplay.pages.dev` from `CORS_ORIGINS` and restart (step B7).
4. Record the removal date.

Evidence: the date of removal and a check that `https://teleplay.pages.dev` no longer serves the app.

## Part B. VPS release (`deploy-hearth-v2-rc`)

The VPS layout is taken from `deploy/README.md` and must not change: checkout `/opt/hearth/app` (owned by `hearth`), environment file `/etc/hearth/hearth.env`, session directory `/var/lib/hearth/session`, backup directory `/var/backups/hearth`, service `hearth`, port 8000 on loopback behind Caddy.

### B1. Tag the merged commit (W11.1.1; owner; W-D25)
Only after the V2 PR is merged to `main` (W12.1.2):
```
git checkout main
git pull
git rev-parse HEAD            # must be the merged V2 commit; record it as <RC_SHA>
git tag deploy-hearth-v2-rc
git push origin deploy-hearth-v2-rc
```
The tag is created on `main`, not on a feature branch. The final production tag is created later, after A5 and B9 pass (W-D25).

Evidence: `<RC_SHA>` and the tag name.

### B2. Verified Neon backup, off the VPS (W11.2.1; owner)
Follow `deploy/README.md` section 6 exactly:
```
cd /opt/hearth/app
deploy/backup-neon.sh
gzip -t /var/backups/hearth/hearth_*.sql.gz
gunzip -c /var/backups/hearth/hearth_*.sql.gz | tail -n 5
scp -r hearth-vps:/var/backups/hearth/ <pc-backup-directory>/
```
Record the Neon project, branch, region, and row counts for `users`, `family_members`, `files`, `login_codes`, `guest_credentials` and `watch_progress`. If a Telegram session directory exists, back it up with mode `0600`.

Do not continue until the backup is verified and copied off the VPS.

Evidence: backup file name, size, the `gzip -t` result, and the row counts.

### B3. Check out the release on the VPS (W11.2.2; owner)
```
sudo -u hearth git -C /opt/hearth/app fetch --tags
sudo -u hearth git -C /opt/hearth/app rev-parse HEAD       # record as <PREVIOUS_SHA> for rollback
sudo -u hearth git -C /opt/hearth/app checkout --detach deploy-hearth-v2-rc
test "$(sudo -u hearth git -C /opt/hearth/app rev-parse HEAD)" = "<RC_SHA>"
```
The `test` line must succeed. If it fails, check out `<PREVIOUS_SHA>` and stop.

If `backend/requirements.txt` changed in this release, update the runtime environment, otherwise skip:
```
cd /opt/hearth/app/backend
sudo -u hearth .venv/bin/pip install -r requirements.txt
sudo -u hearth .venv/bin/pip check
```

Evidence: `<PREVIOUS_SHA>` and `<RC_SHA>`.

### B4. Schema step (W3.3.2; owner)
The V2 schema change is additive: the `files.audio_tracks` column and the `file_subtitles` table (`BACKEND_V2_SPEC.md` section 4). The open question on how the column is applied (explicit script, or at boot in `init_db`) is listed in the PR for the owner. The default in this runbook is the explicit script, because it keeps the boot path unchanged and the owner can see the change. The script is `backend/scripts/migrate_v2.py` (new, W3.3.2), and it only runs the idempotent statements.

```
cd /opt/hearth/app/backend
sudo -u hearth bash -c 'set -a; . /etc/hearth/hearth.env; set +a; exec .venv/bin/python scripts/migrate_v2.py --dry-run'
sudo -u hearth bash -c 'set -a; . /etc/hearth/hearth.env; set +a; exec .venv/bin/python scripts/migrate_v2.py'
```

Evidence: the dry-run output, the apply output, and the row count for `files` before and after (must be equal).

### B5. Environment (owner; names only are recorded)
Edit `/etc/hearth/hearth.env` with `sudoedit`. Do not print the file. Set or confirm these names:
- `WEB_BASE_URL`: `https://hearth.pages.dev`
- `CORS_ORIGINS`: `https://hearth.pages.dev`, plus `https://teleplay.pages.dev` while the A6 transition period runs. No wildcard.
- Keep every other name as it is. Do not add or change any Telegram, Neon, or DuckDNS secret in this step.

Then check file mode and owner: `sudo ls -l /etc/hearth/hearth.env` must show `root hearth` and `0640`.

Evidence: the names set and the file mode. No values.

### B6. Pre-boot schema check (owner; mandatory)
`deploy/README.md` section 6 requires `verify_schema.py` as a read-only check before boot. After B4 it must report the V2 columns and table as present:
```
cd /opt/hearth/app/backend
sudo -u hearth bash -c 'set -a; . /etc/hearth/hearth.env; set +a; exec .venv/bin/python scripts/verify_schema.py'
```
Do not start the service if this fails.

Evidence: the pass line.

### B7. Restart and health (W11.4.1; owner)
```
sudo systemctl restart hearth
curl -fsS http://127.0.0.1:8000/health/ready
sudo journalctl -u hearth -n 50 --no-pager
```
Run the `curl` over SSH on the VPS (loopback). `/health` and `/health/ready` are blocked through Caddy by design (`deploy/Caddyfile`). The journal must show registered bot handlers and no errors. Then:
```
sudo -u hearth bash -c 'set -a; . /etc/hearth/hearth.env; set +a; exec .venv/bin/python scripts/smoke_db.py'
```

Evidence: the readiness output, the journal tail (no secrets), and the smoke result.

### B8. API check from the new origin (W11.5.1; owner)
From `https://hearth.pages.dev`, the W10 checks (A4) run again against the live release. Confirm `GET /api/playback/count` returns only `{"active":N,"limit":2}` (`docs/RELEASING.md`).

Evidence: the list of calls and status codes.

### B9. Flow regression (W11.6.1; owner)
Run the checklist in `END_TO_END_PLAN.md` W9.3 against production data, with a test account:
family sign-in; guest PIN sign-in; library pages and search; the watched, unwatched and in-progress counts; progress bars and resume; thumbnails with the switch on and off; playback, heartbeat and stop; the device limit; audio and subtitle options on a file that has them and one that does not; single and batch delete (one forced failure); logout.

Evidence: each item with the file name used (not a secret) and the date.

### B10. Audio and subtitle backfill (W11.7.1; owner; optional, off-peak)
`backend/scripts/probe_media.py --dry-run`, then the live run in batches of 5. Record the count of files probed and failed. Rows that could not be probed keep `audio_tracks = NULL` and show no audio section.

## Part C. Rollback

Rollback has three independent parts. Use only the parts that were changed.

1. **Frontend (Cloudflare).** Pages keeps earlier deployments. In the `hearth` project, promote the previous deployment (the last one that passed A5), or, if that is not possible, revert the merge commit on `main` and let the build redeploy. `teleplay.pages.dev` is still available during the transition period (A6) and serves as the fallback origin for users.
2. **Backend (VPS).** Check out the recorded `<PREVIOUS_SHA>` (B3), restart (B7), and repeat the readiness check.
3. **Database.** The V2 change is additive. An older backend still runs against the new schema, because it ignores the new column and table. **Do not drop the column or the table during rollback.** If data must be restored, use the verified backup from B2 and record the decision first.

Rollback is an owner decision. Record the reason and the time in the release log.

## Part D. Release log (template)

| Date | Step | Who | Result | Non-secret evidence |
|---|---|---|---|---|
| | A1 inventory | owner | | |
| | A2 project created | owner | | build log line |
| | A3 routing and caching | owner | | header values |
| | A4 CORS and calls | owner | | status codes |
| | A5 final smoke on hearth.pages.dev | owner | | commit SHA |
| | B1 tag `deploy-hearth-v2-rc` | owner | | `<RC_SHA>` |
| | B2 backup verified | owner | | file name, row counts |
| | B3 checkout | owner | | `<PREVIOUS_SHA>`, `<RC_SHA>` |
| | B4 schema step | owner | | dry-run and apply output |
| | B5 environment names | owner | | file mode |
| | B6 pre-boot check | owner | | pass line |
| | B7 restart and health | owner | | readiness output |
| | B8 API check | owner | | status codes |
| | B9 flow regression | owner | | checklist |
| | A6 TelePlay retired | owner | | removal date |

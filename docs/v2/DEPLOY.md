# Hearth Play V2 — Deployment and Cutover Plan

Status: **Plan for approval.** Owner: Earuva Teja. The owner performs every deployment, DNS, Cloudflare, Neon and VPS action. The agent prepares exact steps and checks, never executes them.

Step-level commands for the VPS live in `deploy/README.md` (the canonical runbook). This document is the V2 plan around it. When the two disagree, fix the disagreement in the same commit (`AGENT.md` section 5).

---

## 1. Target architecture

```
Browser (phone, laptop, TV)
   │  HTTPS
   ├── hearth.pages.dev ───────────── Cloudflare Pages (static React build, SPA fallback)
   │                                     │ fetch /api/… with Bearer token
   └── <duckdns-domain> ───────────── DuckDNS record → Netcup/Neoberg VPS
                                         │ Caddy (TLS, reverse proxy, headers, logs)
                                         ▼
                                    uvicorn app.main:app  (1 worker, systemd: hearth.service)
                                         │                       │
                                         │ asyncpg, TLS          │ Pyrogram (MTProto)
                                         ▼                       ▼
                                    Neon PostgreSQL          Telegram storage channel
                                                             (private, bot and helper bots)
```

Key properties:
- Frontend and backend are on different origins. CORS must allow the frontend origin exactly.
- Media never leaves Telegram except through the backend stream route. There is no media CDN.
- The backend runs one worker. Playback sessions and rate limits are in memory (decision `O-11`).

## 2. Hosts and services

| Service | Name | Purpose | Owner action |
|---|---|---|---|
| Cloudflare Pages (new) | `hearth` project → `hearth.pages.dev` | V2 frontend | Create project; set build and env (section 4) |
| Cloudflare Pages (legacy) | `teleplay` project → `teleplay.pages.dev` | Current live site | Keep until cutover; delete after watch (`U4.10`) |
| VPS | Netcup/Neoberg node (network path as described in `deploy/README.md`) | Backend, Caddy | Operate; apply updates |
| DuckDNS | `<duckdns-domain>` | Backend hostname | Keep record current; token in `/etc/hearth/duckdns.env` |
| Neon | Project for Hearth, pooled and direct hosts | PostgreSQL | Backups; branch copies for staging |
| Telegram | Bot, helper bots, private storage channel | Media storage and bot login | Keep bot tokens; never share them |
| GitHub | `EaruvaTeja/TelePlay` | Source | Merge, tag, protect branches |

Hostnames in this document are placeholders where the real value is a secret or owner-specific. The real values live only in the owner's password manager and in `/etc/hearth/hearth.env` on the VPS.

## 3. Environment variables

Source of truth: `backend/app/config.py`, with the template `.env.example`. Names only here; values never in the repository.

### 3.1 Required (backend refuses to start without them)

| Name | Purpose | Rules |
|---|---|---|
| `TELEGRAM_API_ID` | Telegram app id | From my.telegram.org |
| `TELEGRAM_API_HASH` | Telegram app hash | Secret |
| `TELEGRAM_BOT_TOKEN` | Main bot token | Secret |
| `TELEGRAM_STORAGE_CHANNEL_ID` | Private channel, `-100…` form | Not public |
| `DATABASE_URL` | Neon, `postgresql+asyncpg://…?sslmode=require` | Secret; pooled host for app, direct host for backups |
| `JWT_SECRET` | Signing key | At least 32 characters; secret |
| `AUTH_USERS` | Comma-separated Telegram ids; first is owner | Empty denies everyone |

### 3.2 Telegram and proxy (optional)

`TELEGRAM_HELPER_BOT_TOKENS`, `TELEGRAM_PROXY_SCHEME` (default `socks5`), `TELEGRAM_PROXY_HOST`, `TELEGRAM_PROXY_PORT`, `TELEGRAM_PROXY_USERNAME`, `TELEGRAM_PROXY_PASSWORD`, `TELEGRAM_SESSION_DIR` (default `backend/session/`), `TELEGRAM_CLIENT_CONCURRENCY` (default `2`), `SYNC_ON_STARTUP` (default `true`), `SYNC_BATCH_SIZE` (default `100`).

### 3.3 Auth and limits (optional, defaults shown)

| Name | Default | Note |
|---|---|---|
| `JWT_EXPIRY_MINUTES` | `10080` (7 days) | See decision `O-4` |
| `REFRESH_TOKEN_DAYS` | `30` | `.env.example` says `90` today; fix under `U4.1` (B-11) |
| `STREAM_TOKEN_HOURS` | `12` | Decision `O-5`: keep 12 hours. Set `STREAM_TOKEN_HOURS=12` in the VPS environment (or leave it unset, which gives the same 12). |
| `GUEST_PIN_HOURS` | `24` | |
| `GUEST_STATE_CACHE_SECONDS` | `3` | Not in `.env.example` today |
| `AUTH_REQUEST_TIMEOUT_SECONDS` | `10` | Overall budget per `/api/auth/*` request, 1–30 (U1.1.6). Expiry returns 503 `SERVICE_UNAVAILABLE` |
| `LOGIN_ATTEMPT_LIMIT` | `5` | Per device per window |
| `LOGIN_ATTEMPT_WINDOW_SECONDS` | `3600` | |
| `LOGIN_CODE_TTL_MINUTES` | `5` | Family `/login` code lifetime; read by the bot (U1.1.4, B-12) |
| `WEB_LINK_CODE_TTL_MINUTES` | `2` | Web-link code lifetime; read by the bot (U1.1.4, B-12) |
| `MAX_PLAYBACK_DEVICES` | `2` | Household-wide (decision `O-6`) |
| `PLAYBACK_HEARTBEAT_SECONDS` | `20` | |
| `PLAYBACK_SESSION_TTL_SECONDS` | `75` | |

### 3.4 Web, CORS and server

| Name | Default | Rules |
|---|---|---|
| `WEB_BASE_URL` | `http://localhost:3000` | Bare origin, no path |
| `CORS_ORIGINS` | `http://localhost:3000,http://localhost:5173` | Exact origins, comma-separated. Production: `https://hearth.pages.dev`. No `*`. |
| `CORS_ORIGIN_REGEX` | empty | Optional; anchored `https` pattern for Pages preview deployments only |
| `SERVER_HOST` | `127.0.0.1` | Caddy proxies to it |
| `SERVER_PORT` | `8000` | |
| `LOG_LEVEL` | `INFO` | |

### 3.5 Test-only

`HEARTH_ALLOW_SQLITE` (set to `1` only in backend tests; the backend refuses non-PostgreSQL URLs otherwise).

### 3.6 Frontend build variable (Cloudflare Pages)

| Name | Value | Note |
|---|---|---|
| `VITE_API_URL` | `https://<duckdns-domain>/api` | Required in production. Without it the build falls back to `/api`, which does not exist on Pages. |

Rule from `deploy/README.md`: never place credentials in `VITE_*` variables. Anything prefixed `VITE_` is written into the public build.

## 4. Cloudflare Pages

| Setting | Value | Status |
|---|---|---|
| Project name | `hearth` | Owner creates |
| Root directory | `web` | Confirmed by `deploy/README.md` |
| Build command | `npm ci && npm run build` | Confirmed |
| Build output | `dist` | Confirmed (Vite default) |
| Node version | Pinned with `.nvmrc` (`U5.1`) | Pin to the version the build is tested on |
| Production branch | `frontend-production` (recommended, `O-1`) | Repo docs currently say `main`; owner decides |
| Environment variable | `VITE_API_URL` (section 3.6) | Set for production and preview |
| SPA fallback | `web/public/_redirects`: `/* /index.html 200` | Present |
| Headers | `web/public/_headers` for cache and security headers | To add under `U2.7.3` |

Preview deployments from other branches are used for staging. Their origins are added to `CORS_ORIGIN_REGEX` only if the owner wants them to reach the production backend.

**Legacy redirect (`U4.12`, decision `O-15`).** Cloudflare redirect rules apply only to zones you own, not to `pages.dev`. Under option (a), a `/* https://hearth.pages.dev/:splat 301` line is added to the legacy build's `web/public/_redirects` through a reviewed pull request to `frontend-production`, merged and deployed by the owner before cutover.

## 5. VPS: Caddy, systemd, memory, network

- **Caddy** (`deploy/Caddyfile`): reverse proxies to `127.0.0.1:8000`, disables response buffering for streams, sets HSTS and nosniff, removes the `Server` header, keeps JSON logs with rotation, skips logging for `/api/stream/*`, and returns 404 for `/health` and `/health/ready` publicly (health checks run locally). The placeholder domain is replaced on the VPS only (B-24).
- **systemd** (`deploy/hearth.service`): runs as user `hearth` from `/opt/hearth/app/backend`, with `EnvironmentFile=/etc/hearth/hearth.env`, one worker, `Restart=always`, `MemoryHigh=350M`, `MemoryMax=400M`, and the hardening options in the unit file.
- **Memory budget:** the service cap is 400 MB. The byte cache can reach 80 MiB (B-21). The budget and the decision (`O-10`) are settled under `U3.4.2` by a load test on the VPS. Target: RSS at or below 300 MB with two concurrent streams.
- **Network path:** the VPS reaches Telegram and Neon through the documented path in `deploy/README.md` (IPv6 with a NAT64 prefix and WARP for IPv4 egress where needed). The WARP installer is fetched from a third-party URL today (B-25); under `U4.4` it is pinned by version and checksum, or replaced by an owner-approved method.
- **Python:** `O-7` decides 3.13 or 3.11. The virtualenv lives under the app directory and is rebuilt from `backend/requirements.txt` on each release.
- **Firewall (target):** only 80 and 443 open publicly; SSH restricted to the owner's addresses. The current state is checked on the VPS under `U4.4`.

## 6. Database (Neon)

- Application uses the pooled host with TLS. Backups use the direct host and verify its TLS certificate and hostname (`deploy/backup-neon.sh`).
- Boot-time schema changes are removed from normal startup under `U4.6` (B-8). Schema changes run only through an explicit migration script with a dry run on a copy and a documented rollback.
- Indexes for the library queries are added in `U4.6` after the query review in `U2.4.1`.
- Backup schedule: the runbook (`deploy/README.md`) runs `deploy/backup-neon.sh` by hand and does not install a cron schedule. A daily schedule is decision `O-16` and owner action `OWNER_ACTIONS.md` C7. Restore is tested once before cutover (`T-U4.7-01`).

## 7. Release process

1. Feature branches (`U1-login`, `U2-home`, `U3-player`, `U4-deploy`) each reach their freeze gate.
2. The owner reviews the pull request into the chosen production branch (`O-1`).
3. The owner creates the release tag `v2.0.0` after the cutover smoke test passes.
4. The release notes are written from `PROGRESS.md` and recorded there.
5. The owner deploys the backend release on the VPS (section 8) and confirms Pages has built the same commit. Deploy only the frozen release commit (`deploy/README.md` uses the `RELEASE_SHA` rule).

No automatic deployment is used. There is no CI deployment step today (B-27).

## 8. Cutover runbook (owner executes; agent provides the checklist)

Each step has an entry in `OWNER_ACTIONS.md` with a checkbox and a timestamp field.

**Phase A — Preparation**
1. Confirm all freezes (`G-U1`, `G-U2`, `G-U3`) and the `U4.1`–`U4.7` items.
2. Take a Neon backup and record its name and time.
3. Confirm `O-1`, `O-7` and `O-10` decisions.

**Phase B — Staging**
4. Create the `hearth` Pages project and connect it to the repository. Production branch per `O-1`.
5. Set `VITE_API_URL` for production and preview.
6. On the VPS, add `https://hearth.pages.dev` and the preview pattern (if approved) to `CORS_ORIGINS` / `CORS_ORIGIN_REGEX` in `/etc/hearth/hearth.env`. Keep the legacy origin until decommission.
7. Deploy the V2 backend release to the VPS (`git` checkout of the release, virtualenv, dependencies). Restart `hearth.service`.
8. Check local health: `curl` the health-ready endpoint on `127.0.0.1:8000` from the VPS; check `journalctl -u hearth` for errors.
9. Run the owner smoke test on the staging Pages URL: sign in, library, one playback, one test delete (test item only), theme toggle.

**Phase C — Production cutover**
10. Point the production Pages deployment to the release commit. Confirm `hearth.pages.dev` serves the build, and that `teleplay.pages.dev` redirects to it (`U4.12`).
11. Run the same smoke test on `hearth.pages.dev` (`T-U4.9-01`).
12. Record results in `OWNER_ACTIONS.md`.

**Phase D — Watch and decommission**
13. Watch logs and uptime for 7 days.
14. Delete the legacy `teleplay` Pages project and remove `teleplay.pages.dev` from `CORS_ORIGINS` (`U4.10`).
15. Tag `v2.0.0` (`U4.11`).

## 9. Rollback

- **Frontend:** redeploy the previous successful Pages build from the Cloudflare dashboard (owner action). Do not delete the legacy project until the watch period is over.
- **Backend:** check out the previous release tag in the VPS app directory, rebuild the virtualenv if dependencies changed, restore the previous `hearth.env` copy if CORS or settings changed, and restart `hearth.service`.
- **Database:** no destructive migration runs without a tested rollback. If a migration was applied, restore from the Neon backup taken in Phase A, only after the owner confirms.
- **DNS:** the DuckDNS record is not changed by V2 cutover. If it is changed, the previous value is recorded first.

## 10. Monitoring and checks

- Health: `/health` (liveness) and `/health/ready` (database and Telegram). Caddy returns 404 for both publicly, so an external uptime monitor cannot use them. Two checks are planned under `U4.8`: an external check on `https://hearth.pages.dev` (the frontend), and a check run on the VPS against `http://127.0.0.1:8000/health/ready`. Any public backend health route is a decision for the owner.
- Logs: `journalctl -u hearth` and Caddy JSON logs at `/var/log/caddy/hearth.log`. Logs must not contain tokens, codes, PINs or Telegram session data (`T-U1.1.7-01`).
- Alerts: the owner sets an uptime check (`U4.8`). Thresholds are in `TEST_PLAN.md` section 7.
- **Start-speed check (`U3.4.1`, owner, after deploy):** open a video in the browser, open developer tools, Network tab, select the request to `/api/stream/…` (the first one, with a Range header). The response headers include `Server-Timing` with `auth` and `resolve` durations in milliseconds. Those numbers are server time only; the total time to the first frame includes your network. On the VPS, `journalctl -u hearth | grep "stream start"` shows one line per start: `auth=`, `resolve=`, `first_byte=`. Send these lines (no tokens) with your measured time to the first frame. Target from `TEST_PLAN.md`: p50 ≤ 2 s, p95 ≤ 4 s.

## 11. Security checklist for release

- [ ] No secret committed; `git grep` for token shapes is clean (`U5`).
- [ ] `.env.example` complete and correct (`U4.1`).
- [ ] `CORS_ORIGINS` exact, no wildcard.
- [ ] `JWT_SECRET` rotated if it was ever shared outside the owner's password manager (owner decision).
- [ ] Telegram bot token rotated if it was ever pasted into a chat or log (owner decision).
- [ ] HSTS, nosniff and no `Server` header confirmed on production responses.
- [ ] Stream tokens and access tokens follow the lifetimes in `O-4` and `O-5`.
- [ ] WARP installer pinned or replaced (`U4.4`).

## 12. Free-tier and bandwidth notes

- Cloudflare Pages: static assets only; build quota checked monthly (`OWNER_ACTIONS.md` C6, I5).
- Neon: the pooled host keeps connections small; compute and storage usage recorded at each freeze.
- VPS: every stream uses the VPS's outbound bandwidth. Measure egress per hour of playback in `U3.4` and record it in `TEST_PLAN.md` benchmarks (risk R-12).
- No paid service is added without an owner decision.


## Backend freeze 28-12-2026: new settings and limits (owner notes)

- `HEARTH_EXPOSE_API_DOCS`: default off. `/docs`, `/redoc` and `/openapi.json` return 404 in production. Set `1` only for a short debugging session, then remove it.
- Request body limit: 1 MiB for every request (`BODY_TOO_LARGE`, HTTP 413). The API takes no uploads, so a normal client never sees it.
- Stream tokens in `?t=` are redacted in the `uvicorn.access` log by the app. Check the production unit file as well: `--no-access-log` is an acceptable alternative (the unit file is not in the repo).
- No schema change, no new package, no change to `MemoryMax`/`MemoryHigh`. The restart still needs the owner's approval.

## Audio-switch fix (branch fix/audio-switch-stream-auth, 28-12-2026)

- Family stream requests reuse a passed account check for 30 s (`app/family_auth_cache.py`). Logout-all and membership removal in the server clear it at once. A change made straight in the database takes effect within 30 s.
- The seek-point probe for an audio switch waits up to 60 s (`START_PROBE_TIMEOUT_S`). Other ffprobe calls keep 20 s.
- Subtitle extraction is stopped by a viewer only when all ffmpeg slots are busy. With one slot (the default, O-55), a switch still stops the extraction. To let them run together, measure the ffmpeg memory first, then set `REMUX_MAX_CONCURRENT=2` in `/etc/hearth/hearth.env` (owner decision; not set by this change).

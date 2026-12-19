# Hearth Play V2 — Developer Manual

Status: **Current for the V2 documentation branch.** Owner: Earuva Teja. Audience: developers and AI agents working in the repository.

For rules that bind agents (branches, owner-only actions, commit format), read `AGENT.md` first. For what is planned, read `PLAN.md`. For what is done, read `PROGRESS.md`.

---

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Git | recent | |
| Node.js | 20 LTS recommended; `engines` in `web/package.json` says `>=18` | A `.nvmrc` pin is added under `U5.1`. Until then, use Node 20. |
| npm | 9 or later | |
| Python | 3.13 (runbook) or 3.11 (decision `O-7`) | Use a virtual environment. |
| PostgreSQL | not required locally | Backend tests use SQLite. Staging uses a Neon branch. |
| Playwright browsers | Chromium | `npx playwright install chromium` on a developer machine |
| ffprobe | optional | Needed to exercise media probing locally (`backend/app/media_probe.py`) |

## 2. Repository layout

```
AGENT.md                    Rules for agents (read first)
PLAN.md, PROGRESS.md, HANDOFF.md   Root pointers to docs/v2 (content is in docs/v2)
docs/v2/                    All V2 planning documents (this manual is here)
docs/reviews/               Review reports kept with history
deploy/                     Caddy, systemd, DuckDNS and backup scripts; deploy/README.md is the runbook
backend/
  app/                      FastAPI app: main.py, config.py, auth.py, models.py, database.py,
                            routers/ (auth, files, playback, streaming), telegram.py, bot.py,
                            streaming.py, byte_cache.py, playback.py, subtitles.py, media_probe.py,
                            ratelimit.py, schemas.py, services.py, filenames.py
  tests/                    pytest suites (conftest.py sets SQLite and dummy Telegram values)
  scripts/                  verify_schema.py, smoke_db.py, gate4_check.py, migrate_v2.py,
                            export_contract.py, probe_media.py
  requirements.txt          production dependencies
  requirements-dev.txt      adds pytest, ruff, mypy, aiosqlite
web/
  src/
    App.tsx                 Boot state machine: loading, login, transition, ready, error
    components/login/       Login screen and copy
    components/home/        Home header, footer, background, menus, navigation
    components/             FileBrowser, MediaPlayer, DeleteConfirmModal, loaders
    lib/                    api.ts (HTTP client and error mapping), store.ts (zustand),
                            homePrefs.ts (theme and thumbnails), paging.ts, device.ts
    lib/__tests__/          Vitest suites and contract fixtures
  e2e/                      Playwright specs and fixtures
  public/                   _redirects and static assets
  vite.config.ts, playwright.config.ts, vitest.config.ts, tailwind.config.js
```

## 3. First-time setup

### 3.1 Clone and branch

```bash
git clone https://github.com/EaruvaTeja/TelePlay.git
cd TelePlay
git fetch origin
git checkout -b U1-login origin/frontend-production   # or the branch named in PROGRESS.md
git remote set-url origin https://github.com/EaruvaTeja/TelePlay.git
```

Never commit to `frontend-production` or `main`. Branch names follow `AGENT.md` section 2.

### 3.2 Backend

```bash
cd backend
python3.13 -m venv .venv                       # or python3.11, per O-7
.venv/bin/pip install -r requirements-dev.txt
cp ../.env.example .env                         # the backend reads .env from its working directory
# edit .env: set the required keys (names in DEPLOY.md section 3.1)
# for tests only: HEARTH_ALLOW_SQLITE=1 is set by tests/conftest.py
.venv/bin/python -m pytest -q
.venv/bin/uvicorn app.main:app --reload --port 8000
```

Notes:
- The backend refuses non-PostgreSQL database URLs unless `HEARTH_ALLOW_SQLITE=1`, which only tests set.
- Keep `.env` out of git. It is already ignored. Never paste real values into a chat or an issue.
- Real Telegram calls need real credentials. Local development can use the fake client in tests (`U5.3`).

### 3.3 Frontend

```bash
cd web
npm ci
npm run dev                                     # http://localhost:3000, /api proxied to localhost:8000
```

Set `VITE_API_URL` only when the frontend must call a backend other than the dev proxy. Without it, the app calls `/api`.

## 4. Daily commands

| Task | Command (directory) |
|---|---|
| Typecheck | `npm run typecheck` (`web`) |
| Lint, zero warnings | `npm run lint` (`web`) |
| Build | `npm run build` (`web`) |
| Unit tests | `npm run test` (`web`) |
| End-to-end tests | `npm run e2e` (`web`); starts the Vite preview and the fake API (`web/e2e/fake-api/`) itself |
| Backend tests | `.venv/bin/python -m pytest -q` (`backend`) |
| Backend lint | `.venv/bin/ruff check .` (`backend`) |
| Web verify | `npm run verify` (`web`): typecheck, lint, unit tests, E2E; stops at the first failure |
| Backend verify | `PYTHON=.venv/bin/python scripts/verify.sh` (`backend`): pytest, ruff, mypy; runs all and reports each |

Before every commit: typecheck, lint, the unit tests for what you touched, and the backend tests if backend code changed.

## 5. Working on a task

1. Read the task in `PLAN.md` and its row in `PROGRESS.md`. Mark it `In progress`.
2. Write the test cases from `TEST_PLAN.md` for that task first. Confirm they fail for the right reason.
3. Make the smallest change that passes them.
4. Run the commands in section 4.
5. Check the three viewports (phone 390×844, laptop 1280×800, TV 1920×1080) and both themes for any visual change.
6. Update the documents named in `AGENT.md` section 5, including `PROGRESS.md` with the commit hash.
7. Commit with the message format in `AGENT.md` section 7. Keep the commit small.

## 6. How the code is organised (where to change what)

| Change | Look here |
|---|---|
| Sign-in request and error mapping | `web/src/lib/api.ts`, `web/src/components/login/LoginScreen.tsx`, `loginText.ts` |
| Boot, session check, transition timing | `web/src/App.tsx` (`SIGN_IN_TRANSITION_MS`, `BOOT_TIMEOUT_MS`, `checkSession`) |
| Theme and thumbnail preferences | `web/src/lib/homePrefs.ts`, `web/src/components/home/HomeHeader.tsx` |
| Library listing and paging | `web/src/components/FileBrowser.tsx`, `web/src/lib/paging.ts`, `api.ts` (`useFiles`, `qk.files`) |
| Delete flows | `FileBrowser.tsx`, `DeleteConfirmModal.tsx`, backend `routers/files.py` |
| Player | `web/src/components/MediaPlayer.tsx` (large file; split under `U3.5`) |
| Auth endpoints and tokens | `backend/app/routers/auth.py`, `backend/app/auth.py`, `backend/app/ratelimit.py` |
| Stream endpoint and caching | `backend/app/routers/streaming.py`, `byte_cache.py`, `streaming.py` |
| Playback device limit | `backend/app/playback.py`, `routers/playback.py` |
| Database models and startup | `backend/app/models.py`, `database.py` |
| Telegram clients | `backend/app/telegram.py`, `bot.py` |
| Settings and validation | `backend/app/config.py`, `.env.example` |

## 7. Conventions

- **TypeScript:** strict mode with `noUnusedLocals` and `noUnusedParameters`. No `any` in new code. Types for API responses live next to `api.ts` and must match the contract fixtures.
- **React:** function components. StrictMode is currently off on purpose (`web/src/main.tsx`); changing it is a decision for the owner.
- **Styling:** Tailwind utilities for layout; colour through the shared tokens (`DESIGN.md` section 15). No hard-coded hex colours in components.
- **Accessibility:** every control has an accessible name; focus is visible; no colour-only meaning.
- **Python:** type hints on public functions. `ruff` clean. Errors use the documented error codes (`U1.1.5`).
- **Logging:** never log codes, PINs, tokens, or Telegram session data.
- **Comments:** explain why, not what. Do not reference removed files or old task labels.
- **Feature flags:** none. Do not add one without an owner decision.

## 8. Testing rules

- Tests never call the live VPS, the live Telegram channel, or external hosts.
- Tests never read design HTML or any reference file from the repository.
- Probe specs are named `zz-probe*.spec.ts`, are deleted before commit, and never merged.
- Playwright uses the browser from `PLAYWRIGHT_CHROMIUM_EXECUTABLE` when it is set; otherwise the installed Chromium.
- If the sandbox blocks a host (for example fonts), the test must not need that host. Do not work around the block by changing proxy settings.

Full rules and case IDs: `TEST_PLAN.md`.

## 9. Common problems

| Symptom | Likely cause | Fix |
|---|---|---|
| Backend exits at start with a settings error | A required key is missing or `JWT_SECRET` is shorter than 32 characters | Check `.env` against `DEPLOY.md` section 3.1 |
| Backend refuses `DATABASE_URL` | Not a PostgreSQL URL | Use `postgresql+asyncpg://…`; SQLite only in tests |
| Frontend calls fail with CORS errors | Origin not in `CORS_ORIGINS` | Add the exact origin (dev: `http://localhost:3000`) |
| Login always says the service is unavailable | Backend not running, or the bot is not connected | Check `/health/ready`; check the bot token |
| Playwright cannot start a browser | Browser not installed | `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` |
| Playwright fails on fonts or external requests | A test depends on an external host | Remove the dependency; fonts must be self-hosted (`O-13`) |
| Theme flashes on load | Inline theme script missing or after React | `U2.3.3` |

## 10. Documentation hygiene

- Every change updates the matching document (`AGENT.md` section 5).
- Do not create a new planning document. Add rows to `PLAN.md` or `PROGRESS.md`.
- Old files named in `PLAN.md` decision `O-8` are retired only with the owner's go-ahead.

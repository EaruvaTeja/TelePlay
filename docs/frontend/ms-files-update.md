# ms-files-update: plan for the files/ folder and the site's images

Branch: `ms-files-update`, based on `frontend-production`.
Target for the PR: `frontend-production` (never `main`).
Status: **PLAN ONLY.** This branch changes no code and deletes nothing.
Linked tasks: `END_TO_END_PLAN.md` W4.4.1 (images cleanup) and W8.1.1 (name). The decisions D1 to D4 below are the same owner decisions the W-plan depends on.
Every destructive step below waits for owner approval, listed in "Decisions".

## 1. What was checked (evidence, not assumptions)

| Item | Finding |
|---|---|
| `files/app_banner.png` | 1,087,582 bytes, SHA-256 `b93fc3c4…`. **No code loads it.** Only AUDIT_REPORT.md and HANDOFF.md mention it. |
| Image the site really uses | `web/public/logo.png`: 512×512, SHA-256 `c1b90b0f…` (same file as `files/hearth_1.png`). Served by Vite. Linked as the icon in `web/index.html`. It is **not** `app_banner.png`. (Corrected 2026-12-16; the old hash `79637609…` was the TelePlay logo.) |
| `files/hearth_1.png` (uploaded) | 512×512 RGBA, 19,603 bytes, SHA-256 `c1b90b0f…`. The new app icon. |
| `files/favicon_1.ico` (uploaded) | 3,879 bytes, SHA-256 `0a427fb5…`. The new favicon. |
| `files/*_screen.png`, `web_app_*.png`, `tv_*.png` (8 files) | Not referenced by any code or doc. Total about 7.4 MB. |
| Does Vite serve `files/`? | **No.** Only `web/public/` is served. A file in `files/` is storage only. |
| In-app logo (`FileBrowser.tsx`, lines 254–287) | An inline SVG with teal and ember gradients. It is not an image file. |

## 2. Goal

- `files/` holds exactly two images: `hearth_1.png` and `favicon_1.ico`.
- `app_banner.png` and the eight unused screenshots are removed (git history keeps them).
- The site's logo and favicon come from the new images.
- Nothing else changes: no backend, no login or home design, no player behaviour.

## 3. Inventory and action

| File | Used by | Action | Needs approval |
|---|---|---|---|
| `files/hearth_1.png` | none yet | keep | no |
| `files/favicon_1.ico` | none yet | keep | no |
| `files/app_banner.png` | nothing in code | delete | **yes (D1)** |
| 8 screenshot PNGs in `files/` | nothing | delete | **yes (D1)** |
| `web/public/logo.png` | `web/index.html` favicon link | replace with `hearth_1.png` content | **yes (D2)** |
| (new) `web/public/favicon.ico` | — | add a copy of `favicon_1.ico` | **yes (D3)** |
| `web/index.html` line 5 | favicon link | point to `/favicon.ico` (ICO) | **yes (D3)** |
| `FileBrowser.tsx` inline logo | the in-app brand mark | keep, or swap for the new icon | **yes (D4)** |

## 4. Tasks

Each task has an acceptance test. A task is done only when its test passes.

**M1. Verify the new images.**
- Confirm the SHA-256 hashes of `hearth_1.png` and `favicon_1.ico` match section 1.
- Acceptance: both hashes match. The ICO contains a 32×32 or 16×16 entry (checked by a tool).

**M2. Remove unused images from `files/` (after D1).**
- `git rm` the nine files listed in section 3.
- Acceptance: `ls files/` shows exactly `favicon_1.ico` and `hearth_1.png`. `git grep` finds no reference to any removed name.

**M3. Serve the logo from `web/public` (after D2).**
- Copy `files/hearth_1.png` to `web/public/logo.png`, replacing the old file.
- Acceptance: `web/public/logo.png` hash equals the hash of `files/hearth_1.png`.

**M4. Serve the favicon (after D3).**
- Copy `files/favicon_1.ico` to `web/public/favicon.ico`. Change `web/index.html` so the icon link is `type="image/x-icon"` and `href="/favicon.ico"`.
- Acceptance: `vite build` output contains `favicon.ico`. In a browser tab, the new icon shows.

**M5. In-app brand mark (after D4 only).**
- Only if D4 is "swap": replace the inline gradient SVG with `logo.png`. Otherwise skip.
- Acceptance: the logo renders at the current size, with no layout shift.

**M6. Checks on the branch.**
- Frontend: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
- Backend: not touched, so no backend run is required. Run it anyway if the branch changes anything under `backend/`, which it must not.
- Acceptance: all green.

## 5. Decisions the owner must make

- **D1. Delete the 9 files?** `app_banner.png` and the 8 unused screenshots. Git keeps them.
- **D2. Replace `web/public/logo.png` with the new icon?** Note: the current logo is not `app_banner.png`. The website's logo changes only if you approve this.
- **D3. Add the new favicon to the site?** This needs `web/public/favicon.ico` and a change to `web/index.html`.
- **D4. In-app logo.** Keep the existing teal and ember SVG, or replace it with the new icon?

## 6. Risks and rollback

- A deleted file is recoverable from `frontend-production`'s history.
- Cloudflare deploys from `main` only, so nothing on the live site changes until the final merge.
- Rollback for each task is a `git revert` of that task's commit.

## 7. Out of scope

- Any change to `main`.
- Any backend change.
- Any change to the login or home design, or to the player.

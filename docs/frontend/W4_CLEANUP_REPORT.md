# W4 cleanup report

Date: 2026-12-16. Phase: W4 (plan section 5, W4.1.1 to W4.4.1). Branch: `W4/cleanup`.

## Results per sub-task

| Sub-task | Result | Evidence |
|---|---|---|
| W4.1.1 `LiveDevicesChip` | **Not removed.** Kept on purpose. | `design/hearth-home-v2.html` and `docs/frontend/V2_DESIGN_SPEC.md` line 81 put a live-streams status (`#streams`, "1 / 2 streams") in the header. The component is not rendered anywhere today, so the header is **missing a designed element**. Wiring it into the header belongs to W5 (header). The plan's "remove if unused" rule does not apply, because the design uses it. |
| W4.1.2 `Folder` type and `folder_id` | **Done.** Commit `5304f04`. | No non-player code reads them. `MediaPlayer.tsx` does not use them either. The backend still sends `folder_id`; the fixtures keep it as received. |
| W4.1.3 unused locals and exports | **Done.** Commit `5443649`. | `tsc --noUnusedLocals --noUnusedParameters`: **0 errors**. Export reference search (api.ts included): removed `Me`, `isDeviceLimit`, `useBotInfo`. Kept, with no caller today, for later sub-scopes: `guestLogin` (W6 guest flow), `usePlaybackStart`, `useActiveDevices`, `useHeartbeat`, `useStopPlayback`, `useKickDevice` (W7 player and devices). |
| W4.2.1 unused URL helpers | **Nothing to remove.** | `API_BASE`, `API_ORIGIN` and `apiUrl` are all used inside `api.ts` (the first version of this check wrongly excluded that file). |
| W4.3.1 unused CSS (report only) | **Report only.** No CSS changed. | See below. |
| W4.4.1 images and icons | **Verified, no change.** | `web/public/logo.png` SHA-256 starts `c1b90b0f`, equal to `files/hearth_1.png` (the new icon). `favicon.ico` starts `0a427fb5`, equal to `favicon_1.ico`. `favicon.ico` has 16×16 and 32×32 entries. `index.html` links `/favicon.ico` and `/logo.png`. The doc `ms-files-update.md` line 14 still describes the **old** logo (`79637609`); that line is stale and should be corrected in the docs pass. |

## W4.3.1 unused CSS (report)

Method: each class selector in the stylesheet was searched for, as a whole word, in every `.ts` and `.tsx` file (tests excluded). A class built at run time (for example `hearth-chip-${tone}`) would appear here wrongly, so each entry needs a manual check before removal.

- `src/components/home/home.css`: 81 class selectors, 9 not found: `card-del`, `ext`, `fallback-note`, `full-note`, `icon-btn--round`, `is-managing`, `is-multi`, `scrim--center`, `skip`.
- `src/components/login/login.css`: 33 class selectors, 1 not found: `is-shake`.
- `src/index.css`: 106 class selectors, 88 not found. Most are `hearth-*` utility classes (buttons, chips, notices, safe-area helpers, animations). Some may be used at run time. Review them as a group before any removal. **No removal in W4.**

## Remaining gaps in W4

- The `LiveDevicesChip` header wiring is missing (see W4.1.1). It is a W5 item.
- The CSS list needs a manual review before anything is removed (owner or a later sub-task).

# E4: Media player colours (branch `E4/media-player`)

Status: **IMPLEMENTATION COMPLETE, PENDING OWNER/AGENT REVIEW.** Visual browser check not performed (see section 7).

## 1. Approvals and exceptions

- **Timing exception (owner-approved).** `FRONTEND_UPDATE_PLAN.md` and `FRONTEND_PROGRESS.md` say E4 starts only after E3 is merged. The owner approved starting E4 now, in parallel with E3. This is an intentional exception and is recorded here so the original E4 agent knows why E4 started before E3 was merged.
- **Isolation.** E4 is developed only on `E4/media-player`, cut from `fd06ec20660650d6bcb30d97bba05611c13c8133` (the head of `frontend-production` when work started). Not touched: `main`, `frontend-production`, `E3/home-page`, PR #59.
- **Scope.** Colour and visual consistency of the player. Layout, animations, playback logic, identifiers, exports, storage keys (`hearth_player_prefs`, `hearth_device_id`) and API calls are unchanged.
- **Design reference.** `design/hearth-player.html` did not exist in the repo. It is created on this branch as the colour reference, from the Cobalt tokens and the current player (see section 5).

## 2. Analysis of the current player

- `web/src/components/MediaPlayer.tsx`: about 3,480 lines, single file. It has a `<style>` block (`hp-*` classes, keyframes) and the Tailwind class strings.
- Colour sources, counted by kind:
  - Teal family (`#2dd4bf`, `#5eead4`, `#0d9488`, `#14b8a6`, `#115e59`, `#04110f`, `#d9fdf6`, `#99f6e4` glass, `rgba(45,212,191,…)`, `rgba(94,234,212,…)`, `rgba(20,184,166,…)`): the old brand accent. About 100 uses.
  - Teal-tinted neutrals (`#0e1514`, `#141d1c`, `#1a2524`, `#22302e`, `#2b3a38`, `#101918`, `#3f524f`): the old dark surfaces.
  - Text (`#e8f1ef`, `#c3d6d2`, `#9db6b1`, `#758f8a`).
  - Ember / warning (`#fbbf24`): warnings and risky-format hints.
  - Rose (`#f43f5e`, `#fda4af`): errors and device removal.
  - Sky (`#38bdf8`, `#7dd3fc`, `#bae6fd`): guest device, info toast, pairing icon. The Cobalt designs have no sky colour.
  - Video overlays: `black/*`, `white/*`, `rgba(0,0,0,…)`, `rgba(255,255,255,…)`. These sit on video and are not part of the theme. They are kept.
- Inconsistency noted: the README-level plan says "28 references". The real count is higher; the plan's number is a lower bound.

## 3. Key decision: the player chrome is always dark

The player is a video surface. Its controls sit over video and in a dark sheet, so the chrome uses the **dark Cobalt palette in both site themes**. It does not switch to the light palette. Reason: white text and the video overlays would be unreadable on a light chrome. This is a deliberate deviation from plan item E4.1.2 ("follows the site's dark theme"). It is documented so the owner can reject it.

Because the values are fixed, no CSS variable lookups are added to `MediaPlayer.tsx`. The mapping uses literal `oklch()` values copied from the dark block of `FRONTEND_DESIGN_TOKENS.md`.

## 4. Colour mapping (old value to dark Cobalt token)

| Old value | New value | Token | Use |
|---|---|---|---|
| `#2dd4bf` (solid bg) | `oklch(82% 0.11 256)` | accent-deep | primary button, progress end |
| `#2dd4bf` (icon, text, tint, ring) | `oklch(60% 0.19 258)` | accent | icons, outlines, glow |
| `#5eead4` (text) | `oklch(82% 0.11 256)` | accent-deep | labels on dark |
| `#5eead4` (hover bg) | `oklch(90% 0.07 256)` | lighter accent | primary button hover |
| `#0d9488`, `#14b8a6` | `oklch(42% 0.16 260)` | accent-edge | gradient end, scroll hover |
| `#04110f` (text on accent) | `oklch(17% 0.02 262)` | paper | text on bright accent |
| `#0e1514` | `oklch(17% 0.02 262)` | paper | sheet and bar surfaces |
| `#141d1c` | `oklch(21% 0.024 262)` | paper-2 | cards in the sheet |
| `#1a2524` | `oklch(26% 0.026 262)` | paper-3 | borders, rows |
| `#2b3a38`, `#115e59` | `oklch(38% 0.03 260)` | rule-2 | control borders, scrollbar |
| `#22302e` | `oklch(30% 0.026 262)` | between paper-3 and rule-2 | hover surface |
| `#101918` | `oklch(17% 0.02 262)` | paper | disabled surface |
| `#e8f1ef` | `oklch(96% 0.01 255)` | ink | primary text |
| `#c3d6d2` | `oklch(84% 0.015 256)` | ink-2 | secondary text |
| `#9db6b1` | `oklch(70% 0.02 258)` | muted | labels, meta |
| `#758f8a` | `oklch(62% 0.02 258)` | muted, darker | hints |
| `#3f524f` | `oklch(42% 0.02 258)` | disabled text | disabled controls |
| `#d9fdf6` | `oklch(96% 0.01 255)` | ink | glass button icon |
| `#fbbf24` | `oklch(82% 0.12 75)` | warn | warnings, risky format |
| `#f43f5e` | `oklch(72% 0.17 27)` | error | errors, remove device |
| `#fda4af` | `oklch(84% 0.08 27)` | error text | error text |
| `#38bdf8` | `oklch(60% 0.19 258)` | accent | info icons |
| `#7dd3fc`, `#bae6fd` | `oklch(82% 0.11 256)` | accent-deep | info text |
| guest pill `bg-#38bdf8/15 text-#7dd3fc` | ink wash on ink-2 text | neutral | guest device role, so it differs from admin |
| `rgba(45,212,191,a)` | accent at alpha `a` | color-mix | glows, washes |
| `rgba(94,234,212,a)` | accent-deep at alpha `a` | color-mix | strokes, glass ring |
| `rgba(153,246,228,a)` | accent-deep at alpha `a` | color-mix | glass fill |
| `rgba(20,184,166,a)`, `rgba(56,189,248,a)` | accent at alpha `a` | color-mix | background radial blobs |

Alpha forms use `color-mix(in oklab, <token> a%, transparent)`, which keeps the original transparency values.

Video overlays (`black/*`, `white/*`, `rgba(0,0,0,…)`, `rgba(255,255,255,…)`) are unchanged.

## 5. Design reference: `design/hearth-player.html`

A standalone HTML file that shows the player chrome in the dark Cobalt palette. It has the token block (the same values as section 4), the control bar, the progress track, the settings sheet, the device-limit dialog, and the toast states. It is a static colour reference; it has no playback code.

## 6. Verification plan (no preview server)

- Static gates: `npm run typecheck`, `npm run lint -- --max-warnings 0`, `npm test`, `npm run build`. Baseline on the unmodified branch: all pass, 88 tests.
- Diff gate (E4.1.1): after normalising every colour expression, the new `MediaPlayer.tsx` must equal the base file. A script checks this, so only colour strings change.
- Contrast: WCAG contrast of key text and surface pairs is computed from the oklch values.
- Visual: the design file is rendered locally for review. Pixel comparison against the live player is not done, because the preview server is not connected to the backend. This is stated as a limitation.

## 7. Limitations

- The player was not run in a browser with a real backend or real media. Validation is static, plus the mapping checks above.
- The `hp-*` glow keyframe colours are mapped to the accent, not re-tuned.
- Because the player is dark-only, dark-theme switching does not change it (see section 3).

## 8. Results and evidence

Commits on `E4/media-player` (base `fd06ec2`):
- `27aad5b` docs(player): E4 analysis, owner timing exception and colour mapping plan
- `5502cd7` E4.1.1: map player teal and ember colours to dark Cobalt tokens (colour strings only)
- `ee7f738` E4.2.1: add design/hearth-player.html as the dark Cobalt player colour reference

Mapping applied by a scripted, auditable transform (not hand edits): 118 hex values, 16 `rgba()` values, 35 alpha classes and 5 solid fills converted. 11 video-overlay `rgba()` values (`0,0,0` and `255,255,255`) kept on purpose. No raw teal or rose hex remains in `MediaPlayer.tsx`.

Gates (run on the E4 branch after the change):
- Diff gate (E4.1.1): PASS. After normalising every colour expression, the file is identical to `fd06ec2` (3,480 lines both). Only colour strings changed: no identifiers, logic, imports or exports.
- `npm run typecheck`: PASS.
- `npm run lint -- --max-warnings 0`: PASS.
- `npm test`: PASS, 88 of 88 (unchanged count; no test removed).
- `npm run build`: PASS.
- Tailwind output: the colour-mix and oklch classes were emitted to the correct properties (`background-color`, `border-color`, `color`).

Contrast (WCAG, computed from the oklch values in the dark Cobalt palette):

| Pair | Ratio | Result |
|---|---|---|
| paper text on accent-deep (primary button) | 10.82 | pass (4.5) |
| paper text on accent-hi (primary hover) | 14.05 | pass |
| ink on paper-2 (body text on card) | 15.79 | pass |
| ink-2 on paper-2 (secondary) | 10.86 | pass |
| muted on paper-2 (labels) | 6.64 | pass |
| muted-dark on paper (hints) | 5.26 | pass |
| accent-deep on paper (accent text) | 10.82 | pass |
| accent on paper (accent icon) | 4.74 | pass (3:1 non-text) |
| warn on paper | 10.80 | pass |
| error-text on paper | 11.37 | pass |
| error on paper (icon) | 7.17 | pass (3:1) |
| disabled on surf | 1.61 | exempt (WCAG disabled controls); known low contrast |

## 9. Deviations and decisions for the reviewing agent

1. **Timing exception** (owner-approved, section 1).
2. **Player chrome is always dark** (section 3). Deviates from E4.1.2 wording. Not reversed without owner approval.
3. **Guest device pill** no longer uses sky. It uses a neutral wash so admin and guest differ. This is a visual change beyond pure swap, made for consistency with the Cobalt palette.
4. **Solid primary fills use accent-deep**, not accent, because accent (oklch 60%) with dark text fails 4.5:1 on a bright fill. This keeps readable text.
5. **Design reference** `design/hearth-player.html` is created by this branch because it was missing (owner direction). It is a static colour reference.

## 10. Limitations (not verified)

- **No browser visual check.** The preview server is not connected to the backend, and no local browser run was done against the real player. The colour changes are verified by the diff gate, the tests, the build and the contrast numbers. The control bar in both themes (E4.1.2) and the rendered `design/hearth-player.html` were not compared pixel by pixel.
- The player was not exercised with real media or a real backend.
- Disabled control text is low contrast (1.61:1), as before. WCAG exempts disabled controls.
- Hover glow keyframe colours were mapped to the accent, not re-tuned.

## 11. Progress

- [x] Branch `E4/media-player` created from `fd06ec2`
- [x] Baseline gates recorded (88 tests, typecheck, lint, build all pass)
- [x] Analysis and plan (this file)
- [x] Colour mapping in `MediaPlayer.tsx` (E4.1.1)
- [x] Diff gate passes (E4.1.1)
- [x] Gates pass after the change
- [x] `design/hearth-player.html` (E4.2.1)
- [ ] Visual browser check (E4.1.2) — not performed, see section 10
- [x] `FRONTEND_PROGRESS.md` E4 entry updated

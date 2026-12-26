# Hearth Play V2 — Design System and Visual Specification

Status: **Plan, not yet implemented.** Owner: Earuva Teja. Tasks: `U2.1` (design), `U2.3` (themes), `U2.4` (cards), `U1` (login uses the same tokens).

This document is the single source for colours, backgrounds, navbar, footer, cards, typography, spacing, breakpoints and motion. Where the code disagrees with this document, this document wins and the code is changed under the matching task.

Reference images supplied by the owner (one light, one dark) are **not** stored in the repository. Their look is captured here as values and rules, and the production background assets are produced from the owner's approved source in `U2.1.1` and `U2.1.2`.

---

## 1. Design principles

1. **Calm, premium, minimal.** Large negative space, soft light, few elements per screen.
2. **Light and dark are equal citizens.** Both themes are designed, tested and frozen. Home: dark is the default on every visit and after sign-in or sign-out (O-40). Sign-in screen: light by default, with a theme button in the top bar (O-42); its dark variant uses the dark sign-in tokens, with the button colours in O-43.
3. **Sign-in design lock (owner, 21-12-2026).** The sign-in screen design is frozen as of U1.3.8 revision 4 (PR #107), and re-frozen on 21-12-2026 after the owner's last changes to PR #109 (`O-19` revised: four desktop tracks, the red track removed and a track added above the headline; `O-20`: phone labels in front of the field, phone strip blur 1.386 px; `O-21`: desktop text cards blurred 2.5 % of the chip height). Gate `G-U1` sign-off is pending (`OWNER_ACTIONS.md` D1b). Only tests, bug fixes and unnoticeable minor fixes may change it; any visible design change needs a new owner decision first. Frozen: the blue background and gradient, the `#%@` field, the rail (desktop chips sharp and cut at the blocks; phone strips and rows blurred as the reference), the hero text and its wrap, the header and footer cards and their widths, the PIN card, and the footer text.
4. **Static atmosphere.** The background is a still image or still gradient. No canvas, no drifting shapes, no looping motion. **Sign-in exception (owner decision `O-17`, `U1.3.8`):** the sign-in screen may draw one sparse ASCII field made only of `#`, `%` and `@`, and a rail of event labels. The rail is the owner's reference (`hearth-login-v2.html`), ported rule for rule: desktop lanes of cut-cornered chips with a trailing accent line, clipped 10 px around the header, headline, PIN card and footer, and their text cards blurred by 2.5 % of the chip height (`O-21`: 0.70 px at 1280 x 800, 0.93 px at 1920; the track itself is not blurred); phone two ticker strips (blur 1.386 px, which is the reference's 1.4 px less 1 % as the owner asked on 21-12-2026; opacity 0.38, on a solid paper backing so the field never shows through the labels) and faint ticker rows (blur 1.6 px, opacity 0.12). The reference is not committed to the repo. Each moving piece is an element with a background image, drawn once per size with its blur baked in; a frame only moves it (transform), capped at 40 ms desktop and 100 ms phone, as in the reference. **Owner decision `O-19` (21-12-2026, revised 21-12-2026 after the PR #109 review):** the desktop rail has four tracks, not two: the top reference lane; a track above the headline, two steps below it; the middle reference lane; and the track two steps below the middle lane. The one-step track below the middle lane is not used. At wide screens where the panel leaves no room below, fallback tracks fill the gap, above the headline or one step below the middle lane. One step is a chip height plus 24 px. Chips in one track never overlap on screen (they may overlap at the start and the end, off screen), and no track runs behind the headline (`aria-labelledby="title"`) card. Text is never disturbed: the field is cut out of the header, the headline, the instruction, the TV hint, the PIN card and the footer, and replaced there by a blurred copy. The desktop rail is not blurred (as in the reference) and is cut at the blocks. The header and footer cards extend 28 px beyond the content column on desktop and 12 px on phone, with the same inner padding, so the text keeps its column line. Reduced motion draws one still frame. Nothing else in the app may move in the background.
4. **Content first.** Posters and titles carry the colour. Chrome (navbar, footer) stays quiet.
5. **Readable before beautiful.** Every text pair meets WCAG 2.2 AA (4.5:1 for body text, 3:1 for large text and UI boundaries).
6. **One token source.** Colours live in one file (`U2.1.6` consolidates the current `index.css` and `home.css` token sets).

## 2. Theme behaviour

- Default theme on first visit: **dark**.
- The toggle lives in the navbar. A change applies immediately, with no page reload, and is stored in `localStorage` key `hearth_theme` (values `dark` or `light`).
- The theme is set on `<html data-theme="…">` by a tiny inline script in `index.html` before React mounts, so there is no flash of the wrong theme.
- Login screen follows the same theme as the home screen once the user has chosen one.
- `prefers-color-scheme` is not used to override the saved choice. It is used only when no choice has ever been saved, and only if the owner approves (decision `O-12`). Default remains dark.

## 3. Background — light theme

Source: owner's light-theme specification (summarised, values kept).

### 3.1 Palette

| Token | Hex | Role |
|---|---|---|
| `--bg-white` | `#FEFEFE` | Primary base, brightest areas |
| `--bg-paper` | `#F5F9FE` | Secondary base |
| `--bg-pale` | `#E3F0FD` | Pale blue atmosphere |
| `--bg-central` | `#D5E9FD` | Central blue-white |
| `--bg-sky` | `#A7D6FC` | Accent sky blue |
| `--bg-blue` | `#87C0FD` | Stronger blue (glow cores) |
| `--bg-lower-right` | `#92CDFD` | Lower-right glow |

### 3.2 Spatial composition (X from left, Y from top)

| Region | Position | Intent |
|---|---|---|
| Upper-left glow | centre ≈ X 10%, Y 18% | Light sky-blue core fading to pale blue. One of the two most visible blue areas. |
| Upper-middle | broad; the owner's spec gives no exact range (set in `U2.1.1`) | Soft pale-blue atmosphere. Never pure white, never saturated. Blends into the upper-left glow. |
| Upper-right | top and right edges | Subtle blue. Weaker than the upper-left glow. |
| Centre | centre of the composition; exact range set in `U2.1.1` | Bright, icy, calm. **No blue hotspot.** |
| Lower-left | broad | Near-white. The brightest part of the composition. No added blue or grey. |
| Lower-right glow | centre ≈ X 90%, Y 90% | Second major glow. Same sky-blue family as the upper-left. |

Balance: the two glows counter each other diagonally. White stays dominant. The result must read as a white website with blue atmospheric light, not a blue website.

### 3.3 Gradient rules (light)

- Large overlapping radial gradients, never small isolated circles.
- No hard boundaries, sharp rings, visible banding, dark shadows, black or navy areas, strong cyan or turquoise, decorative shapes, texture overlays or grain.
- No heavy blur, dark overlay, or extra gradient layered over the source image.

## 4. Background — dark theme

Source: owner's dark-theme specification (summarised, values kept).

### 4.1 Palette

| Token | Hex | Role |
|---|---|---|
| `--bg-black` | `#000000` | Main background |
| `--bg-near-black` | `#020408` | Dark transitions |
| `--bg-deep` | `#030B14` | Shadow transitions |
| `--bg-navy` | `#071A30` | Blue haze |
| `--bg-muted-navy` | `#0B3158` | Atmospheric light |
| `--bg-soft-blue` | `#0D4482` | Upper-left brightest (sampled) |
| `--bg-muted-blue` | `#114E94` | Lower-right brightest (sampled) |

The brighter colours are localised highlights. Black must dominate: about 75–85% of the image is pure black or near-black, about 10–18% subtle transitions, about 3–7% localised blue.

### 4.2 Spatial composition

| Region | Position | Intent |
|---|---|---|
| Upper-left illumination | centre ≈ X 25%, Y 24%; region X 0–48%, Y 0–47% | Broad, soft, irregular cloud. Brightest here, muted cobalt, not electric. Extends toward the top edge. |
| Upper-middle | X 35–75%, Y 0–35% | Almost black with faint navy undertones. Connects the upper-left light to the dark centre. |
| Centre (most important) | X 35–75%, Y 30–75% | Almost pure black. No gradients, no shapes. Keeps the content readable. |
| Right-middle haze | X 82–100%, Y 35–75% | Subtle, weaker than the two main glows. Adds depth, does not attract attention. |
| Lower-right glow | main X 58–100%, Y 65–100%; brightest ≈ X 80%, Y 95% | Broad cloud-like glow. Fades toward centre and left. Brightest sample `#114E94`. |
| Lower-left | X 0–60%, Y 50–100% | Pure black. Minimal blue. No hotspots. |

### 4.3 Texture and rules (dark)

- A fine, rough, organic grain is part of the look. It must be **integrated into the light**, not an overlay. Tiny irregular variations, no large pixels, no checkerboard or mosaic, no strong film grain.
- Grain is more visible in the illuminated blue areas.
- No neon or electric blue, no purple, violet or green, no bright cyan, no glowing outlines, no beams, no stars, particles, lines, grids, or vignette borders.

## 5. Background implementation (both themes)

Decision: **static raster image with a CSS fallback** (recommended; owner decision `O-2`, default accepted unless changed).

- `U2.1.1` (light) and `U2.1.2` (dark): produce optimised images from the owner-approved source.
  - Formats: AVIF first, WebP second, with a JPEG or the CSS fallback for old TV browsers (the frontend targets Chrome 53+ and Safari 11+ through the legacy plugin, so WebP support must be checked on the oldest TV target).
  - Sizes: 1280, 1920 and 2560 px wide for landscape; one portrait-cropped set (1080 px wide) for phones held upright.
  - Target weight: under 150 KB per image for the landscape 1920 variant. Measured and recorded in `TEST_PLAN.md` benchmarks.
- Layout: `position: fixed; inset: 0; z-index: -1; background-size: cover;` on a single element behind all content. Never stretch. Never apply `background-size: 100% 100%`.
- Focus preservation: use `background-position` per breakpoint so the upper-left and lower-right glows stay in place. Portrait phones use a focal point near `X 30%, Y 50%` (proposed, to be checked in `U2.1.1`) so both glows remain visible.
- CSS fallback: layered `radial-gradient` declarations using the same tokens, shown before the image loads and on any browser that cannot decode the image. The fallback must pass the same contrast rules.
- No `<canvas>`, no `requestAnimationFrame`, no CSS animation on the background. The current `HomeBackground.tsx` canvas is removed in `U2.7.1`.
- The login screen background is handled under `U1` and uses the same asset set, so both screens match.

## 6. Navbar (top bar)

The navbar is the only fixed chrome on the home screen. It stays visible while scrolling.

### 6.1 Contents, left to right (laptop and TV)

1. **Brand:** "Hearth Play" wordmark with the logo mark. Clicking it returns to the top of the library.
2. **Search:** a single search field, placeholder "Search your library". Debounced (80 ms, current value kept). Clear button. Visible on all sizes; on phone it collapses to an icon that opens a full-width field.
3. **Filter and sort:** filter chips (All, In progress, Unwatched, Watched) on wide screens; a single "Filter" button on phone that opens a sheet.
4. **Right cluster:** Theme toggle (sun/moon icon, accessible name "Switch to light theme" or "Switch to dark theme"), Manage (admin only, hidden for guests rather than disabled), More (contains Display options: thumbnails on/off, and sign out).

Guest users never see Manage or Add videos. The backend enforces this too.

### 6.2 Heights and spacing (proposed)

| Viewport | Navbar height | Horizontal padding |
|---|---|---|
| Phone 390 px | 56 px | 16 px |
| Tablet 768 px | 64 px | 24 px |
| Laptop 1280 px | 64 px | 32 px |
| TV 1920 px | 80 px | 48 px |

Touch targets: at least 44×44 px on phone and tablet. On TV, focus rings are at least 3 px and the focused element scales no more than 1.04×, with no animation longer than 200 ms.

### 6.3 Navbar colours

| Token | Light | Dark |
|---|---|---|
| `--nav-bg` | `rgba(254,254,254,0.78)` | `rgba(2,4,8,0.80)` |
| `--nav-border` | `#D5E9FD` (1 px bottom) | `#0D4482` at 35% alpha (1 px bottom) |
| `--nav-text` | `#0B2545` (14.55:1 on `#F5F9FE`) | `#E6EEF8` (17.95:1 on `#000000`) |
| `--nav-muted` | `#3D5A7A` (6.75:1) | `#9FB3C8` (9.19:1 on `#030B14`) |
| `--nav-accent` (active, focus) | `#1F6FB8` (5.17:1 on white) | `#5AA9F0` (8.37:1 on black) |
| `--nav-focus-ring` | `#1F6FB8` 2 px + 2 px offset | `#5AA9F0` 2 px + 2 px offset |

Rules: the navbar uses a translucent surface and a subtle bottom border only. No drop shadow in dark theme. A light shadow `0 1px 0 rgba(20,70,130,0.06)` in light theme. Backdrop blur is limited to 8 px and used only if it does not reduce contrast (verified in `U2.1.3`).

**Contrast warning:** `#1F6FB8` on the central blue `#D5E9FD` measures 4.20:1, which fails AA for body text. Accent text is used only on white or pale surfaces, never on the central blue. On the central blue, accent is used for icons and large elements only.

## 7. Footer (bottom bar)

- Shown at the end of the library, not fixed. It does not cover content on any viewport.
- Contents: brand line ("Hearth Play · your private library"), version string (from the build), a "Back to top" link, theme toggle repeated for phone users, and the sign-out link.
- No marketing copy, no tracking scripts, no third-party embeds.
- Colours: footer surface is the page surface at 60% alpha; text uses `--nav-muted`; links use `--nav-text` with underline on hover and focus.
- Height: auto, minimum 96 px, padding 24 px vertical. Safe-area inset respected on phones.
- TV: the footer contains no focusable element other than the "Back to top" link and the theme toggle, so D-pad traversal stays short.

## 8. Cards (movie and video tiles)

Cards are where the colour of the posters shows. The chrome around them stays neutral.

| Part | Light | Dark |
|---|---|---|
| Card surface | `rgba(255,255,255,0.72)` | `rgba(7,26,48,0.60)` |
| Card border | `1 px #D5E9FD` | `1 px rgba(13,68,130,0.45)` |
| Card shadow | `0 8px 24px rgba(20,70,130,0.10)` | none (border carries the edge) |
| Title | `--text` `#0B2545` | `#E6EEF8` |
| Meta (year, duration, type) | `#3D5A7A` | `#9FB3C8` |
| Progress bar track | `#D5E9FD` | `#071A30` |
| Progress bar fill | `#1F6FB8` | `#5AA9F0` |
| Hover and focus ring | `#1F6FB8` 2 px | `#5AA9F0` 2 px |
| Selected (Manage mode) | 3 px `#1F6FB8` plus check badge | 3 px `#5AA9F0` plus check badge |

Behaviour (proposed where the owner's specs are silent):
- Hover and focus show the ring and the title in full. Hover never changes layout.
- Poster image: `loading="lazy"`, `decoding="async"`, fixed aspect ratio (16:9 for TV and laptop cards, 2:3 for poster rows), placeholder skeleton until loaded. Thumbnails can be turned off by the user (current `hearth_thumbs` preference), in which case the generated art from `cardArt.ts` is shown.
- Card count per row (proposed): phone 2, tablet 3, laptop 4–5, TV 6.
- Keyboard: arrow keys move focus between cards, Enter plays, the delete control is reachable by Tab only in Manage mode.

## 9. Typography

- Current state: web fonts are loaded from an external host (`fonts.googleapis.com`). This blocks rendering in some networks and fails in the sandbox. Owner decision `O-13`: self-host the chosen families in `web/public/fonts/` with `font-display: swap` (recommended, adopted unless changed).
- Scale (proposed; rem with a 16 px root): caption 0.75, body 0.9375, body-large 1.0625, card title 1.0, section title 1.25, screen title 1.5, hero 2.25 (laptop), 3.0 (TV).
- Line height: body 1.5, titles 1.2.
- TV scale (proposed): all sizes multiplied by 1.25 at `min-width: 1600px` and `min-height: 900px`.
- Never below 14 px on any screen.

## 10. Spacing, radius, elevation

- Spacing scale (proposed, px): 4, 8, 12, 16, 24, 32, 48, 64.
- Radius (proposed): chips 999, buttons 12, cards 14, sheets 20, inputs 12.
- Elevation: only light theme uses shadows, and only the soft blue-tinted shadow above. Dark theme uses borders and tonal surfaces.

## 11. Breakpoints and viewports

Breakpoints are proposed by this plan; the owner's background specs do not define them.

| Name | Width | Notes |
|---|---|---|
| Phone | up to 639 px | Portrait and landscape. Landscape phone uses the phone layout with the navbar at 56 px. |
| Tablet | 640–1023 px | Portrait and landscape tablets. |
| Laptop | 1024–1439 px | Includes 1280×800. |
| TV | 1440 px and up | Includes 1920×1080. Also checked at 3840×2160 for large TVs. |

Test viewports (Playwright projects): `phone` 390×844 at device scale factor 2, `laptop` 1280×800, `tv` 1920×1080. Tablet 768×1024 and landscape phone 844×390 are added in `U5`.

## 12. Motion

- Transitions (proposed): 150–200 ms, ease-out. Only on hover, focus, theme change and sheet open or close.
- No looping animation on any page. Exceptions: loading indicators (section 13) and the sign-in background scene (owner decision `O-17`, `U1.3.8`).
- `prefers-reduced-motion: reduce` turns transitions into instant changes.

## 13. Loading states (design rules)

These are the visual rules. The behaviour rules are in `PLAN.md` under `U2.2`.

- **Skeletons** for the library grid: the same card shape and count as the expected content, shown with a soft pulse of 1.2 s (the only looping motion, disabled under reduced motion).
- **Spinner** only for actions (sign-in, delete, playback start). Never on the whole page after the first paint.
- **Progress bar** at the top of the navbar for background fetches, 2 px high, indeterminate.
- **Fallback states:** empty library, search with no results, network error, server error. Each has a title, one sentence, and one action.

## 14. Accessibility checklist (design side)

- Every text and UI pair meets the contrast values in sections 6 and 8.
- Focus is always visible and never removed.
- Colour is never the only signal: selected state has a check badge, progress has a number, errors have an icon and text.
- Icons have accessible names. Decorative icons are hidden from assistive tech.
- Targets at least 44 px on touch devices.

## 15. Token consolidation (U2.1.6)

Today there are two parallel token sets: `web/src/index.css` (global, with `[data-theme="dark"]`) and `web/src/components/home/home.css` (scoped `.hb-home`, with its own light and dark values). The plan:

1. Define the tokens in this document's names in one file, `web/src/styles/tokens.css`.
2. Map the old names to the new ones in one place, so components keep working during the change.
3. Delete the duplicate values once every component reads the new names.
4. Add a unit test that fails if a token is defined twice (`U5`).

The login screen's `login.css` is also moved to the shared tokens in `U1.3`.

## 16. Design gates

- **G-D1:** every token in sections 3–8 exists once in the token file.
- **G-D2:** light and dark screenshots at phone, laptop and TV for the home screen and login screen match the approved review images within the pixel tolerance set in `TEST_PLAN.md` (by a comparison, not by eye alone).
- **G-D3:** all contrast pairs in this document are re-measured with a script in `U5` and recorded.
- **G-D4:** background performance budget met (section 5 weight targets; no main-thread work from the background after first paint).
- **G-D5:** owner sign-off on both themes, recorded in `OWNER_ACTIONS.md` and `PROGRESS.md`.

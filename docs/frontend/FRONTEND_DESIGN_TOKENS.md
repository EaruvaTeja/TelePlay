
> **Status update, 2026-12-15.** The values below come from the **v5** home design and the login design. The final home design (`design/hearth-home-v2.html`) uses a different palette and token names (`--paper`, `--ink`, `--accent`, hex values). The final player design (`design/hearth-mediaplayer-v2.html`) is dark only and uses the home's names. See `END_TO_END_AUDIT.md` section 3.1. E1 (PR #57, merged) already applied the light and dark values from this file to `web/src/index.css`. The canonical source is decided by **W-D6**; W1.4.1 rewrites this file from that source.

# Design tokens: current app to Cobalt designs

Source values are copied exactly from the two design files. Light values are from the `:root` block; dark values from the home design's `[data-theme="dark"]` block.

## Current React app (what is being replaced)

- `web/src/index.css` defines `--hearth-teal-100` to `--hearth-teal-950`, `--hearth-ember`, `--hearth-ember-light`, `--hearth-ember-pale`, `--hearth-rose*`, `--hearth-sky*`, plus success, warning, danger and their deep variants.
- `web/tailwind.config.js` defines a `primary` purple scale (for example `#a855f7`, `#7c3aed`) and a `dark` slate scale (for example `#0f172a`, `#1e293b`).
- The font is Inter, with system fallback. No Google Font is loaded.
- The in-app logo is an inline SVG with teal and ember gradients (`FileBrowser.tsx` lines 254 to 287).

## Light tokens (design: login and home)

| Token | Value | Meaning |
|---|---|---|
| `--color-paper` | `oklch(98.6% 0.005 250)` | page background |
| `--color-paper-2` | `oklch(96.2% 0.008 252)` | sunken surfaces, skeletons |
| `--color-paper-3` | `oklch(93% 0.011 252)` | tray, fallback art |
| `--color-ink` | `oklch(21% 0.028 262)` | primary text |
| `--color-ink-2` | `oklch(36% 0.022 260)` | secondary text |
| `--color-muted` | `oklch(50% 0.018 258)` | hints, meta |
| `--color-rule` | `oklch(90% 0.009 252)` | hairlines |
| `--color-rule-2` | `oklch(83% 0.012 252)` | control borders |
| `--color-accent` | `oklch(52% 0.19 258)` | primary accent (matches icon `#0462d3`) |
| `--color-accent-wash` | `oklch(95% 0.028 256)` | selected tint |
| `--color-accent-ink` | `oklch(98.6% 0.005 250)` | text on accent |
| `--color-accent-deep` | `oklch(43% 0.2 262)` | selected text |
| `--color-accent-edge` | `oklch(39% 0.16 260)` | accent key edge |
| `--color-focus` | `oklch(52% 0.19 258)` | focus ring |
| `--color-key-face` | `oklch(99.4% 0.003 250)` | keycap face |
| `--color-key-edge` | `oklch(80% 0.016 254)` | keycap edge |
| `--color-error` | `oklch(52% 0.19 27)` | errors |
| `--color-warn` | `oklch(46% 0.12 62)` | risky-format warning (home only) |
| `--color-warn-wash` | `oklch(96% 0.04 85)` | warning background (home only) |
| `--color-glyph-1..4` | `oklch(89% 0.025 254)` ... `oklch(60% 0.13 257)` | background field tints |

## Dark tokens (design: home only)

| Token | Value |
|---|---|
| `--color-paper` | `oklch(17% 0.02 262)` |
| `--color-paper-2` | `oklch(21% 0.024 262)` |
| `--color-paper-3` | `oklch(26% 0.026 262)` |
| `--color-ink` | `oklch(96% 0.01 255)` |
| `--color-ink-2` | `oklch(84% 0.015 256)` |
| `--color-muted` | `oklch(70% 0.02 258)` |
| `--color-rule` | `oklch(29% 0.025 262)` |
| `--color-rule-2` | `oklch(38% 0.03 260)` |
| `--color-accent` | `oklch(60% 0.19 258)` |
| `--color-accent-wash` | `oklch(27% 0.07 260)` |
| `--color-accent-ink` | `oklch(99% 0.004 250)` |
| `--color-focus` | `oklch(74% 0.16 258)` |
| `--color-accent-deep` | `oklch(82% 0.11 256)` |
| `--color-accent-edge` | `oklch(42% 0.16 260)` |
| `--color-key-face` | `oklch(24% 0.025 262)` |
| `--color-key-edge` | `oklch(11% 0.02 262)` |
| `--color-error` | `oklch(72% 0.17 27)` |
| `--color-warn` | `oklch(82% 0.12 75)` |
| `--color-warn-wash` | `oklch(28% 0.05 70)` |

## Mapping from old names to new tokens

| Old (React app) | New token | Reason |
|---|---|---|
| `--hearth-teal-400` / `-500` (primary highlight) | `--color-accent` | the one accent |
| `--hearth-teal-600` / `-700` (pressed, deep) | `--color-accent-edge` | keycap edge |
| `--hearth-teal-100` / `-50` (tint) | `--color-accent-wash` | selected tint |
| `--hearth-teal-950` / `-900` (text on dark) | `--color-accent-deep` (light) / `--color-accent-ink` (dark) | legible text |
| `--hearth-ember`, `--hearth-ember-light` | `--color-warn` | the design's warning colour |
| `--hearth-ember-pale` | `--color-warn-wash` | warning background |
| `--hearth-rose`, `--hearth-danger` | `--color-error` | one error colour |
| `--hearth-sky*` | removed | not used by the designs |
| purple `primary-*` (Tailwind) | accent family | the designs have no purple |
| slate `dark-*` (Tailwind) | paper and ink family | the designs use paper and ink |

## Fonts

| Role | Family | Used for |
|---|---|---|
| display | Bricolage Grotesque, 500 to 700 | headings, brand, big keys |
| body | IBM Plex Sans, 400 and 500 | copy, buttons, labels |
| mono | JetBrains Mono, 400 and 500 | durations, sizes, quality, counts, machine values only |

## Shadows and motion

- Keycap shadow: `0 3px 0 0 var(--color-key-edge), 0 6px 8px -4px oklch(21% 0.028 262 / 0.28), inset 0 1px 0 oklch(100% 0 0 / 0.9)` (light). The dark value is in the design file.
- Press: `translateY(3px)` with the press shadow `inset 0 1px 2px oklch(21% 0.028 262 / 0.14)`.
- No hover effects. Motion is limited to loops and one-time entrances, and reduced motion turns them off.

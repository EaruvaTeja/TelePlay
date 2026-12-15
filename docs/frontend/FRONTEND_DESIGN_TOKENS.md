# Design tokens: canonical palette (W1.4.1, W-D6)

Status: **canonical source chosen 2026-12-15** (W-D6, owner: "use the final Home palette as the canonical palette across all three screens; minor adjustments on Login and Player are allowed where not noticeable").
Source of truth: `design/hearth-home-v2.html`. Light values are on lines 19 to 35 under `:root` (line 18). Dark values are on lines 39 to 50 under `:root[data-theme="dark"]` (line 38).

The earlier E1 values (login v5 Cobalt, `web/src/index.css` lines 53 to 61 and 95 to 103) are history. They are replaced when W5.1.1 (home), W6.1.1 (login) and W7.7.2 (player colours) apply this file.

## 1. Light theme (`:root`, design lines 19 to 35)

| Token | Value | Design line |
|---|---|---|
| `--paper` | `#f4f8ff` | 19 |
| `--paper-2` | `#e9f1fc` | 19 |
| `--paper-3` | `#d9e6f7` | 19 |
| `--card` | `#ffffff` | 19 |
| `--ink` | `#0a1a33` | 20 |
| `--ink-2` | `#27405f` | 20 |
| `--muted` | `#56698a` | 20 |
| `--rule` | `#d6e2f3` | 21 |
| `--rule-2` | `#b3c7e4` | 21 |
| `--accent` | `#1a6be0` | 22 |
| `--accent-2` | `#3b8af5` | 22 |
| `--accent-deep` | `#0b3f96` | 22 |
| `--accent-wash` | `#e3eeff` | 22 |
| `--accent-ink` | `#ffffff` | 22 |
| `--accent-grad` | `linear-gradient(135deg,#3d92ff 0%,#1a6be0 55%,#0f4fbd 100%)` | 23 |
| `--warn` | `#7a4f00` | 24 |
| `--warn-wash` | `#fff3d4` | 24 |
| `--error` | `#b42318` | 24 |
| `--error-wash` | `#fdeceb` | 24 |
| `--ok` | `#0d6b41` | 25 |
| `--ok-wash` | `#e2f6ec` | 25 |
| `--focus` | `#2a7cf6` | 25 |
| `--success` | `#0c7a4b` | 26 |
| `--success-wash` | `#dff5ea` | 26 |
| `--warning` | `#a85f00` | 26 |
| `--warning-wash` | `#fff0d3` | 26 |
| `--danger` | `#c22a1d` | 26 |
| `--danger-wash` | `#fde7e4` | 26 |
| `--glass` | `rgba(255,255,255,.72)` | 27 |
| `--shadow` | `0 1px 2px rgba(12,40,90,.06),0 12px 30px -18px rgba(12,40,90,.28)` | 28 |
| `--shadow-lg` | `0 2px 4px rgba(12,40,90,.05),0 26px 56px -26px rgba(12,40,90,.42)` | 29 |
| `--menu-shadow` | `0 26px 60px -22px rgba(12,40,90,.42)` | 30 |

Layout tokens on the same design lines (not colour): `--radius: 18px`, `--radius-sm: 12px` (line 31); `--display`, `--body`, `--mono` font stacks (lines 32 to 34); `--gap`, `--pad`, `--top-h: 68px` (line 35).

## 2. Dark theme (`:root[data-theme="dark"]`, design lines 39 to 50)

| Token | Value | Design line |
|---|---|---|
| `--paper` | `#060e1d` | 39 |
| `--paper-2` | `#0d1a2f` | 39 |
| `--paper-3` | `#15263f` | 39 |
| `--card` | `#0f1d35` | 39 |
| `--ink` | `#eef5ff` | 40 |
| `--ink-2` | `#c3d4ee` | 40 |
| `--muted` | `#8fa6c8` | 40 |
| `--rule` | `#1d3050` | 41 |
| `--rule-2` | `#2d4870` | 41 |
| `--accent` | `#6aaaff` | 42 |
| `--accent-2` | `#8cc0ff` | 42 |
| `--accent-deep` | `#d4e6ff` | 42 |
| `--accent-wash` | `#14305c` | 42 |
| `--accent-ink` | `#04112a` | 42 |
| `--accent-grad` | `linear-gradient(135deg,#9ccaff 0%,#5a9cf5 55%,#3170d8 100%)` | 43 |
| `--warn` | `#ffd27a` | 44 |
| `--warn-wash` | `#3a2c0c` | 44 |
| `--error` | `#ff9b92` | 44 |
| `--error-wash` | `#3d1714` | 44 |
| `--ok` | `#7fe0a8` | 45 |
| `--ok-wash` | `#123524` | 45 |
| `--focus` | `#9cc4ff` | 45 |
| `--success` | `#6fdba0` | 46 |
| `--success-wash` | `#0f3424` | 46 |
| `--warning` | `#ffc463` | 46 |
| `--warning-wash` | `#3a2a0a` | 46 |
| `--danger` | `#ff8d82` | 46 |
| `--danger-wash` | `#3f1714` | 46 |
| `--glass` | `rgba(12,24,44,.72)` | 47 |
| `--shadow` | `0 1px 2px rgba(0,0,0,.4),0 14px 36px -18px rgba(0,0,0,.8)` | 48 |
| `--shadow-lg` | `0 2px 4px rgba(0,0,0,.4),0 30px 64px -24px rgba(0,0,0,.9)` | 49 |
| `--menu-shadow` | `0 26px 60px -20px rgba(0,0,0,.85)` | 50 |

## 3. Background tokens (home, design line 68 and 69)

Light: `--bg-a: rgba(54,130,255,.26)`, `--bg-b: rgba(20,90,210,.20)`, `--bg-c: rgba(120,190,255,.30)`, `--bg-dot: rgba(26,107,224,.30)`, `--bg-grain: .05` (line 68).
Dark: `--bg-a: rgba(70,140,255,.24)`, `--bg-b: rgba(40,100,230,.22)`, `--bg-c: rgba(110,80,240,.20)`, `--bg-dot: rgba(120,170,255,.22)`, `--bg-grain: .07` (line 69).

## 4. Rules

1. **Canonical:** the home values above. Login and player use the same names and, where possible, the same values (W-D6).
2. **Minor adjustments:** allowed on login and player only where the difference is not noticeable. Each one is listed in its PR with the reason.
3. **Names:** the design's names are the token names in code (`--paper`, `--ink`, `--accent` …). The E1 names (`--color-*`, oklch) are not used for new code. Migration of the login CSS to these names happens in W6.1.1.
4. **Storage keys** are not affected by tokens. Theme is stored as `hearth_theme` (approved new key).
5. **Verification:** W5.1.1 reads `design/hearth-home-v2.html` and compares the computed values on the home screen with the table above. Any mismatch fails the test.

# W6 report: login page

## Final login freeze — owner-approved (2026-12-17)

The owner has approved the final freeze of the implemented login page. This freeze applies to the runtime page and is not tied to, or gated by, `design/hearth-login-v2.html`. The implementation has minor UI differences from that HTML reference; the owner explicitly accepts those differences and has requested the freeze. Do not align the runtime page to the fixture as part of this freeze. The Home page remains separate and out of scope.

## Login polish follow-up

The login instructions are unboxed at every viewport. Laptop/desktop and TV use multiple randomized right-moving background lanes without rail lines; labels gradually soften only as they cross the headline/instructions. Mobile retains its existing top and bottom ticker tracks. The footer now reads `video library.`, and the decorative divider below the TV instructions has been removed. On login refresh, the loader displays only `Loading...`; the authenticated Home boot loader retains `Opening Hearth` / `Preparing your library` and its progress bar. Successful PIN sign-in continues to show `Signing you in` for the existing 1.9-second transition.

The refresh gap was caused by the no-token path: `checkSession()` switched from `loading` directly to `login`, often before the React loader painted. Also, the HTML shell had no loader while the JavaScript bundle was downloading. The inline splash in `web/index.html` now selects the login or Home copy from the stored access token and fades out after React starts; the Google Fonts stylesheet is non-blocking, and session checks hold the React loader for at least 650 ms. Login's loader has no subtitle or progress bar; Home retains its existing loader unchanged. The meter/progress bar use transforms, and `prefers-reduced-motion` disables their animations. Playwright verifies both first-paint variants, the no-token transition, and the blue spinner. The existing keypad responsiveness check passes under 4x CPU slowdown with a 150 ms tap-response limit; TV arrow/Enter navigation is exercised in the behavior suite. To preview the login copy locally, clear `access_token` and refresh; for Home, keep a valid token and throttle/hold `/api/auth/me` in DevTools. For the PIN transition, use the test below, which holds the loader for its normal 1.9 seconds:

```
npx playwright test e2e/visual/boot.behaviour.spec.ts e2e/visual/login.behaviour.spec.ts
```

The tests also run at the TV, laptop, and phone viewport presets. Real TV/phone browser testing remains recommended; the owner-approved freeze accepts the current implementation.

Original W6 implementation branch: `W6/login-v2`. This follow-up is on `updates-w5-w6`. Base `frontend-production` at `010f491` (after PR #78, W5.7). Plan: `END_TO_END_PLAN.md`, section W6.
Commits: `2a6cce7` (W6.0.2 + W6.1.1), `8e8d64f` (W6.3.1, W6.4.1, W6.4.2, W6.5.1), `287b503` (merge of the new base), `54abf8e` (W6.2.1).

## Status

| Plan item | Status | Where | Evidence |
|---|---|---|---|
| W6.1.1 canonical tokens on login (W-D6) | Done, with two deviations (below) | `login.css` (root block), `design/hearth-login-v2.html` (14 tokens), `LoginScreen.tsx` (root class) | Login visual suite passes at tv, laptop, phone. Measured differences listed below. |
| W6.2.1 centre loader on sign-in success (W-D7) | Done (see the decision note) | `App.tsx` (`transition` boot state), `loaders/CentreLoader.tsx` (W5) | `login.behaviour.spec.ts`: "a successful sign-in shows the centre loader until home is ready (W6.2.1)". |
| W6.3.1 mask typed digits (W-D8) | Done | `LoginScreen.tsx` (dots, aria-hidden slots, sr-only count), `login.css` | "typed digits are masked on screen ..."; the request body is tested in the E2.2.2 tests. |
| W6.4.1 sign-in contract unchanged | Done | Tests | The four E2.2.2 tests are byte-for-byte unchanged from the base. The digit-display tests (E2.2.1 and E2.2.3) changed to dot counts, for masking. |
| W6.5.1 login visual and copy match | Done | `loginCopy.test.ts`, `login.visual.spec.ts`, `login.behaviour.spec.ts` | 65 login checks pass (3 viewports). Copy unit tests: 10 pass. |
| W6.4.2 behaviour gaps (not a plan item; from the design) | Done | `LoginScreen.tsx` | Back keys, Delete, short-code shake, Enter from the page only, meter during cooldown, `<noscript>`. |

## Decisions (owner accepted the recommendations)

- **D-W6-1 Palette.** The login uses the canonical Home palette. The design file is amended to the same values, so the visual gate compares like with like. Measured difference from the old login palette (CIE76 ΔE): paper 2.3, paper-2 3.4, paper-3 5.9, ink 9.0, ink-2 13.4, muted 14.2, rule 6.5, rule-2 12.4, accent 3.9, accent-wash 1.3, accent-ink 2.4, focus 10.6, accent-deep 21.3, error 4.9. Values differing by 9 or more are visible. **Owner must confirm this visual change.**
- **D-W6-2 Copy.** Every message is the design's exact text (`loginText.ts` `COPY`). Checked by `loginCopy.test.ts` against `design/hearth-login-v2.html`, and the visible text and 40 ticker labels against `copy-login.txt`.
- **D-W6-3 Back keys.** Escape, GoBack, BrowserBack, 10009 and 461 delete a digit when there is one. Otherwise the key is left to the system.
- **D-W6-4 Masking.** Dots, not digits. The count is read by screen readers from a visually hidden line.
- **D-W6-5 Meter.** Sweeps while signing in and shrinks through the cooldown.
- **D-W6-6 Short code.** Shakes the slots, sends nothing, shows no message.

## Deviations from the plan (for the reviewer)

1. **`web/src/index.css` is not changed (W6.1.1 listed it).** The login tokens are set on the document root while the sign-in screen is mounted (`html.hl-login-page`). `index.css` is shared with the home screen, which W5 changed, so the override stays in `login.css`.
2. **`App.tsx` is changed for W6.2.1 (the plan listed only `LoginScreen.tsx`).** The login screen unmounts on success, so the loader has to come from `App.tsx`. The change is limited to the transition, as the W5.4.2 plan (step 3) says.
3. **W5's recorded decision is superseded.** The W5 tracker says the PIN-to-home gap is covered by the boot state, not a separate loader. The W5.4.2 plan (step 3) and the W6.2.1 acceptance both require the loader, and the design specifies it ("Signing you in", 1.9 s). The owner must confirm which governs.
4. **`humanizeRetry` always says seconds** (the design's wording). It is also used by `App.tsx`, so the app-level cooldown message changes the same way.
5. **Keypad buttons stay `disabled` during the cooldown.** The existing E2.2.2 test expects this. The design leaves them enabled and ignores presses. Behaviour is the same.
6. **Digit-display expectations changed.** In the E2.2.1 and E2.2.3 tests, digit expectations became dot counts, and one test was added for masking.

## Verification (on the W6 branch, after the merge with the new base)

Commands, run from `web/`:

- `npm run typecheck`: pass.
- `npm run lint` (`--max-warnings 0`): pass.
- `npx vitest run`: 147 passed (11 files).
- `npm run build`: pass.
- Full end-to-end suite (`npx playwright test`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE` set to the installed Chromium): **147 passed, 9 skipped, 0 failed.** On the base commit `010f491` the same suite gives 117 passed and 9 skipped, so the 30 extra checks are the W6 additions.

Note: the 22 failures recorded earlier (the design-token spec and home specs) were on the older base. On the current base all pass, so they are resolved by W5.

## Remaining device validation

- **Real devices not tested.** Verification is in a desktop browser at phone, laptop and TV sizes. Not tested on a real TV, a real phone, or the Samsung and LG TV browsers. This limitation does not change the owner-approved freeze.
- **Old TV browsers.** The login uses oklch colours, as before. The browser support floor (W-D26) is still open.
- **Ticker labels** are checked as strings, not visually beyond the pixel gate.

## How to verify

```
git checkout W6/login-v2
cd web && npm ci
npm run typecheck && npm run lint && npx vitest run && npm run build
PLAYWRIGHT_CHROMIUM_EXECUTABLE=<chromium> npx playwright test e2e/visual/login.visual.spec.ts e2e/visual/login.behaviour.spec.ts
```

The tests read the design file at `design/hearth-login-v2.html` and the copy at `docs/frontend/v2-spec/copy-login.txt`.

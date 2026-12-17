# V2 design spec: what the three final designs say, screen by screen

Status: written 2026-12-15 from the three final design files. Source of truth for visuals is `design/hearth-login-v2.html`, `design/hearth-home-v2.html` and `design/hearth-mediaplayer-v2.html`. Exact copy and element lists are generated into `docs/frontend/v2-spec/` by `generate_inventory.py`. Line numbers below refer to the design files.

Read `API_CONTRACT.md` before any behaviour that calls the backend. Read `END_TO_END_PLAN.md` for which task builds which part.

## 0. Three rules for using the designs

1. **Visuals and copy come from the design. Logic comes from the API.** The design scripts use fake data (for example "Living room TV", "Chrome on laptop", the sample titles, `setTimeout` simulations). Those are stubs. The React app must call the real endpoints in `API_CONTRACT.md`.
2. **Design-only tools never ship.** The "Preview tools" panel on the home screen, the palette sheet and the state labels on the player page are for review. They are not part of the React app. (W-D20, approved 2026-12-15.)
3. **Where a design conflicts with approved behaviour, the approved behaviour wins until the owner decides.** Section 6 lists every conflict found.

## 1. Global

### 1.1 Tokens
The three designs use two token systems. The choice is W-D6. Whichever is chosen, copy the values from the chosen file and cite the line.

| File | Names | Themes | Lines (approx.) |
|---|---|---|---|
| `hearth-login-v2.html` | `--color-paper`, `--color-ink`, `--color-accent`, `oklch()` | light only | `:root` at the top of the style block |
| `hearth-home-v2.html` | `--paper`, `--ink`, `--accent`, hex | light (`:root`) and dark (`:root[data-theme="dark"]`, line 38) | 18 to 37 (light), 38 to 68 (dark) |
| `hearth-mediaplayer-v2.html` | `--paper`, `--ink`, `--accent`, `oklch()` | dark only | `:root` in the style block |

The login and player tokens also define spacing (`--space-xs` to `--space-3xl`), type sizes and motion durations (`--dur-micro` 120 ms, `--dur-short` 220 ms, `--dur-long` 420 ms, `--ease-out`). Check whether the React app has these before adding them.

### 1.2 Fonts
- Display: Bricolage Grotesque (500 to 700).
- Body: IBM Plex Sans (400, 500).
- Mono: JetBrains Mono (400, 500), used only for durations, sizes, counts and machine values.
- The home design also sets `font: 400 16px/1.55 var(--body)` on `body`.

### 1.3 Themes
- Home: dark default (owner decision 2026-12-17), light via `data-theme="light"` on `<html>` (line 2 of the home file). The toggle is `#themeBtn` with `aria-label="Switch to dark theme"` and `aria-pressed`. Persisted in `hearth_theme`.
- Login: light only (no `data-theme` rules in the file).
- Player: dark only.

### 1.4 Viewports
TV 1920 by 1080, laptop 1280 by 800 (16:10), phone 390 by 844 at 2x. The home design has breakpoints at 1600 px (`min-[1600px]`) and phone widths (`--top-h` 62 px at phone).

### 1.5 Motion
- Background drift, loaders and shimmer are animations. `prefers-reduced-motion: reduce` turns them off (login has a `matchMedia` check in its script).
- Hover: the login design has no hover rules; the home design has 18 hover rules. Focus rings are required on every control in all three designs.

## 2. Login (`hearth-login-v2.html`)

### 2.1 Structure (from the element inventory, `v2-spec/inventory-login.txt`)
- Brand link `aria-label="Hearth home"`.
- Heading `Sign in to Hearth.` with the lead line `Enter the code from your Telegram bot.` and the TV hint `On the TV, arrow keys move, Enter selects, and Back deletes a digit.`
- A panel `aria-label="Enter your code"` with a two-option tray `aria-label="Sign-in type"`: **Family code** and **Guest PIN** (`data-mode`).
- A hint line `#hint`: `Family codes expire in 5 minutes.` (family) or `Guest PINs last 24 hours and can only play.` (guest).
- Slots `#slots` (8 for family, 6 for guest). Hidden from assistive tech; the status line is the accessible message.
- Keypad `aria-label="Keypad"`: keys 1 to 9, then **Clear** (`data-key="clear"`, `aria-label="Clear code"`), 0, and **Delete** (`data-key="del"`, `aria-label="Delete last digit"`).
- Submit button `#submit`: **Sign in**.
- Status line `#status` (`role="status"`), progress meter `#meter` (hidden until a cooldown or a request).
- Footer: `No code yet? Message the Hearth bot on Telegram and it will send you one.` plus `Private family library.` and `Two devices can stream at once.`
- A `<noscript>` line: `Turn on JavaScript to sign in to Hearth.`

### 2.2 Behaviour (from the script)
- **Keys act on press** (`onPress`, pointer down). A single tap enters one digit.
- **Digits:** family 8, guest 6. Keys beyond the length are ignored. `Delete` removes the last digit; `Clear` empties the code.
- **Submit with a short code:** the slots shake (`shake()`), no request is sent.
- **Submit:** status `Signing in…` (`busy`), meter shows busy. Request: `POST /api/auth/verify-code` with `{"code": "..."}` for family, `POST /api/auth/guest/login` with `{"pin": "..."}` for guests. Headers: `Content-Type: application/json`, `X-Device-Id`.
- **Success:** store `access_token`, store `refresh_token` if present, otherwise remove it. Then go to the home screen.
- **Cooldown (429):** `startCooldown(seconds)` from `Retry-After`. The meter shrinks as time passes. Status copy in the design: `Too many attempts. Try again in N seconds.` (`tick()`). Input is blocked until it ends.
- **Error copy in the design (keep these exact strings):**
  - `That code didn't work. Check the latest message from the bot.` (family, 400)
  - `That PIN didn't work. Ask the family for a new one.` (guest, 401)
  - `Hearth is unavailable right now. Try again in a moment.` (5xx)
  - `Hearth could not start a session. Please try again.` (response without a token)
  - `Can't reach Hearth right now. Check your connection and try again.` (network failure)
- **Deep link:** `?code=` signs in once and the query is removed (`history.replaceState`). Already built in E2.2.2.
- **Keyboard and TV:** the script handles ArrowUp, ArrowDown, Enter, Backspace and Escape, and the TV Back keys 10009 and 461. The design's note says "Back deletes a digit". E2.2.3 has the test for this.
- **Background:** a canvas scene (`#scene`) with a flowing field and multiple right-moving, randomized text lanes on laptop/desktop and TV. No horizontal track lines are drawn. Labels soften only while crossing the headline/instructions, then return to full sharpness; the foreground copy stays unboxed and crisp. Mobile keeps its existing two moving ticker strips (`#cvTop`, `#cvBottom`), one above and one below the sign-in content. Reduced motion draws one frame.
- **Instructions:** the TV navigation hint has no underline or divider beneath it.
- **Boot:** an inline blue loading screen in `web/index.html` displays before the app bundle loads, then fades away as React takes over. Fast session checks keep the preparation loader visible briefly before rendering login.

### 2.3 Background ticker labels (W-D16: kept as designed, 2026-12-15)
The ticker draws chips with labels such as `Prabhas films`, `Allu Arjun films`, `Jr NTR films`, `Mahesh Babu films`, `Samantha films` and similar actor names (login script, `CONFIG` and the chip list). The owner's rule for the home fixture (E3.0.1) forbids real film or actor names. For the login ticker the owner approved keeping the labels as designed (2026-12-15). Copy them exactly from `v2-spec/copy-login.txt`.

On laptop/desktop and TV, the labels travel rightward in several randomized vertical lanes. Their text fades and softens only where it crosses the headline and instruction text, avoiding a background card behind the instructions. Mobile retains the existing top and bottom ticker tracks without this desktop blur treatment.

## 3. Home (`hearth-home-v2.html`)

### 3.1 Structure (`v2-spec/inventory-home.txt`)
- Header: brand link `Hearth home`; role chip `#roleChip` (`Family` or `Guest`); live streams `#streams` (`1 / 2 streams`, `role="status"`); **Refresh library** (`#refreshBtn`); **Manage** (`#manageBtn`) with a menu `#manageMenu` (`role="menu"`, `aria-label="Manage library"`); **Switch to dark theme** (`#themeBtn`); **More options** (`#moreBtn`, phone only); **Sign out** (`#signOutBtn`).
- Main `#main` with `h1` `#pageTitle` = `All videos`; the eyebrow `Your library`; the line `Everything in one place, ready when you are.`; dynamic count (`N videos · in library`); sort button `#sortBtn` (`Sort: Newest`, aria `Sort order`).
- The app keeps the page viewport-bound: `#main` owns vertical scrolling, horizontal overflow is clipped, and its scrollbar uses the dark-blue palette in WebKit/Chromium and Firefox.
- The default dark palette uses near-black blue surfaces with layered, soft navy-blue lighting; light mode uses gentle powder-blue fields. The sticky header and footer use matching theme-aware glass and borders.
- The ambient background is a non-interactive, half-resolution canvas capped at about 20 frames per second; it pauses while hidden and respects reduced-motion preferences.
- Search and filter fetches show only the thin top progress bar; the “Refreshing your library” pill is reserved for explicit refreshes.
- The phone-only More sheet uses an opaque, theme-aware surface above its dimmed backdrop.
- Sign out briefly shows the shared centre loader with “Logging out...” before returning to Login.
- Single and multi-delete confirmations stay open on failure and explain whether Telegram or the library update needs attention.
- Tools section `aria-label="Library tools"`: search `#search` (`type="search"`, placeholder `Search videos by name`) with a clear button `#clearSearch` (`Clear search`); filter chips `role="group"` `aria-label="Filter videos"`: **All**, **In progress**, **Unwatched**, **Watched**, each with a count (`#nAll`, `#nProgress`, `#nUnwatched`, `#nWatched`).
- Manage bar `#managebar` (`role="region"`, `aria-label="Manage videos"`): `Select videos to delete.` (`#manageMsg`), **Select all** (`#selectAllBtn`), **Delete selected** (`#deleteSelectedBtn`, danger), **Done** (`#doneManageBtn`).
- Status `#status` (`role="status"`) with `#statusText` and the load bar `#loadbar`.
- Grid `#grid` (`role="list"`, `aria-label="All videos"`). Card buttons: `aria-label="Play <name>"` or, in manage mode, `aria-label="Select <name>"`, with `data-selected`.
- States:
  - Loading skeleton (`Loading your library…`) mirrors the heading, count/sort controls, search, filters and card grid; the app-level preparation loader is not duplicated during the library fetch.
  - Empty (`#stateEmpty`): `Your library is empty`, `Send a video to your Hearth bot on Telegram. It will appear here automatically.`, button **Refresh library**.
  - Error (`#stateError`, `role="alert"`): `Couldn’t reach your library`, `The server may be waking up or the connection dropped. Your videos are safe.`, button **Try again**.
  - No results (`#stateNone`): `Nothing matches`, `Try another search or filter to find what you’re looking for.`, button **Clear search and filters**.
- Runtime connection failures share an accessible rose-accented panel with a blue **Try again** action and concise recovery copy; the boot panel and library error keep their respective context-specific titles. Mutation and playback failures use the same rose error cue and blue recovery actions where available.
- **Load more videos** (`#loadMoreBtn`), plus a sentinel `#sentinel`. The TV behaviour (load the next page when the rail reaches its end) is the E3.4.2 requirement; the design file does not show it.
- Footer: `Private family library.` and `Up to 2 devices can stream at once.` **Decided (W-D9, 2026-12-15): the shipped footer is `Hearth · Video Library`. The second line is not shipped.**

### 3.2 Dialogs and sheets
- **Delete dialog** (`#deleteScrim`, `role="alertdialog"`):
  - One video: title `Delete this video?`, body `This video will be removed from your library and Telegram. This can’t be undone.`, file name shown, button **Delete video**.
  - Several: title `Delete N videos?`, body `These N videos will be removed from your library and Telegram. This can’t be undone.`, button **Delete videos**.
  - Buttons: **Cancel** (focused first), **Delete video(s)**. While deleting the button reads `Deleting…`.
  - Success toast: `Video deleted from your library and Telegram.` or `N videos deleted from your library and Telegram.`
  - Guests: toast `Only the family account can delete videos.` (warn) and no dialog.
  - Right-click, long-press/click-and-hold, and the TV Menu key open this same confirmation directly; a held card does not also play.
- **Stream limit** (`#streamScrim`, `role="alertdialog"`): title `Maximum watch devices reached`, body `The maximum number of watch devices is already in use. Stop one of them, or try again in a moment.`, the list of active devices (`#streamDevices`), buttons **Close** and **Try again**. The design shows fake devices; React shows the real `active` list from the 409 body.
- **More sheet** (`#moreScrim`, `role="dialog"`, title `More options`, sub `Library actions and display preferences.`): items **Manage** (family), **Add videos** (family), **Thumbnails** switch (both roles), and the theme and sign-out items as in the header. Thumbnails toggles with toast `Thumbnails on.` or `Thumbnails off.` and writes `hearth_thumbs`.
- **Add videos sheet** (`#addScrim`, `role="dialog"`, family only): title `Add videos`, text `Send a video to your Hearth bot on Telegram. It appears in your library on its own.`, label `Your Telegram bot`, the username from `GET /api/auth/bot/info` (design: `@my_personal_media_hub_bot`), **Copy**, and `Keep the bot private.`
- **Manage menu**: toggling manage shows toast `Manage videos is on · Select cards to delete.` or `Manage videos is off.`

### 3.3 Behaviour
- **Card activation:** in manage mode, a click toggles selection. Otherwise: if the stream limit is full, the stream-limit dialog opens; else the video plays. (The design shows a stub toast `Now playing “name”`; React opens the player.)
- **Keyboard and TV:** arrow keys move focus to the nearest card (`moveCardFocus`, measured by position). Holding OK or Enter on a focused TV card opens its delete confirmation (the design's preview note says so; family only). The design's note also says the TV Menu key is supported.
- **Focus trap:** dialogs trap Tab (`trapTab`) and restore focus to the opener on close.
- **Escape** closes menus and dialogs.
- **Sorting:** `Newest`, `Oldest`, `Longest`, `A to Z` (`SORT_LABEL` in React, `FileBrowser.tsx` 170 to 175). The design's sort menu lists these.
- **Filters:** All, In progress, Unwatched, Watched. The design filters the loaded items. React filters on the server for search, type and watch state (`watch` parameter, W3.6.1; search W2.1.3; watch chip W2.1.4). The chip counts come from `GET /api/files/counts` (W3.6.2), so they cover the whole library (W-D11, approved).
- **Thumbnails:** on by default. Off means no thumbnail requests and generated art only.

### 3.4 Loaders (shared by login, home and player)
The design defines one loader, in two forms.

**Centre loader** (`#cLoad`, `role="status"`, `aria-hidden` toggles):
- On an authenticated Home boot, shown with title `Opening Hearth` and sub `Preparing your library`, progress on. The runtime login refresh instead shows only `Loading...`. Also shown after successful PIN submission as `Signing you in` / `Opening your home` during the home transition. Hidden after 1.3 s (`centerHide`) in the design; the app holds the PIN transition for 1.9 s.
- Playback errors use the error card, per owner decision 1 in the plan.
- Title and sub swap with a 180 ms fade when they change.

**Corner loader / session screen** (`#sessionScreen`, `#ld`, `#lpMsg`, `#lpBar`, `#ldTop`):
- Rules from the script (`loaderStart`, `loaderFinish`):
  - Under about 180 ms: nothing shows.
  - From 180 ms: a small glass pill under the header with the first message.
  - From 1.6 s: the progress bar grows (the `long` state).
  - Messages rotate every 1.4 s (`ldSwapMessage`, 200 ms fade).
  - Calls nest. An inner start/finish does not close an outer load.
  - Finish: at least 520 ms after showing, then 100 % and `done`, then fades out (560 ms + 460 ms).
- Messages used by the design: `Refreshing your session`, `Checking your devices`, `Almost there`, `Refreshing your library…`, `Preparing`.
- The design's demo buttons (`Show short loading`, `Show long loading`, `Slow library load`, `Next load fails`) are preview tools. Do not ship them.

### 3.5 Background
- Three slow fields drift (`bg-float-a` 34 s, `bg-float-b` 42 s, `bg-float-c` 50 s, alternate ease-in-out, infinite). Light and dark colours come from `--bg-a`, `--bg-b`, `--bg-c` and `--bg-dot`.
- A faint dot grid fades from the top. A grain layer (`--bg-grain`).
- Reduced motion: no drift. This reverses E3.5.2 (static blobs). W-D4 records the owner's approval to keep the animation.

### 3.6 Continue watching and progress (W-D5, W-D19; approved 2026-12-15)
- The design has **no Continue watching section**. React removes the rail (W5.2.1) and does not call `GET /api/files/continue-watching` from the home screen.
- Progress is shown **inside All Videos**. Each card with a saved position (`last_pos` > 0 and not `completed`) shows a thin bar along the bottom of its thumbnail, sized `last_pos / duration`. A completed card shows a "Watched" mark. Activating the card resumes at `last_pos` (W5.2.2).
- Only fields that `FileResponse` already sends are used (`last_pos`, `duration`, `completed`). The design's exact progress copy is not in the file; the owner approves the label text at review.

## 4. Player (`hearth-mediaplayer-v2.html`)

The player design is a review page with four device layouts (TV, laptop, phone portrait, phone landscape) and a state switch (Playing, Buffering, Playback error). The React player is frozen (HANDOFF). Only the sub-scopes in W7 may change.

### 4.1 Settings panel (`settingsHTML`, `P`, `SPEEDS`, `CROPS`)
Groups in order:
1. **Speed** (`1x` default). The design lists nine values (`0.5, 0.75, 1, 1.1, 1.2, 1.25, 1.5, 1.75, 2`). **Decided (W-D17):** React keeps **ten** speeds, including `1.35` (HANDOFF T12.3). No change (W7.8.1).
2. **Quality** (the design demo shows `1080p`). **Decided (W-D2):** `Auto` (default) and `Original`. Both play the stored file. The 1080p, 720p and 480p entries are not shown (W7.2.1).
3. **Audio** (the design demo shows `English`, `Original`). **Decided (W-D3):** shown only with two or more tracks, options come from the file, the default is the track marked default (else the first). How a chosen track reaches the viewer is W-D21 (W7.2.2).
4. **Subtitles** (`Off` default). The design's empty copy `No subtitles are available for this video.` is **not used**. **Decided (W-D3, W-D22):** the section is hidden when the file has no subtitles, and shows Off plus each track when it has some. The React copy `No subtitles for this file. Send a sidecar .srt to the bot…` is removed (W7.2.3).
5. **Picture size** (`Fill screen` default). **Decided (W-D17):** four options only: `Fill screen` (`cfill`), `16:9` (`r169`), `4:3` (`r43`), `Original` (`orig`), as in the design. Replaces React's current crop set (W7.6.1).

Each option is `role="radio"` with `aria-checked`, `data-act="pick"`, `data-group`, `data-val`.

### 4.2 Gestures and controls
From the design's own description. **Decided (W-D18, 2026-12-15): the player follows the design.** The exact change from the current React behaviour is listed in the PR before code changes (W7.7.0, owner approval), then implemented in W7.7.1 under exception #7 sub-scope i.
- **TV and laptop:** forward and back buttons. Each tap adds 10 seconds to a visible counter (`+10`, `+20`, `+30`). A pause of about one second starts the count again. Brightness and volume change in steps of 5, with a blue level indicator and its number that hides after about 1 second. Laptop: a volume slider appears on hover.
- **Phones:** drag the left half for brightness, the right half for volume. Double-tap a half to seek 10 seconds.
- **Lock:** tap the lock icon, then drag the handle to the middle of the screen to pause or play. **Unlock: a single tap on the handle** (W-D18, sub-scope g, W7.5.1). The one-second hold in HANDOFF T13.8.1 is removed.
- **Subtitles** are chosen in Settings and with the **CC** button.
- **Show state on all devices:** `Playing`, `Buffering`, `Playback error`.

### 4.3 Error card (owner decision 1)
Title and copy come from the design's error state (`Playback error`). Buttons: **Try again** (restarts once) and **Close**. React's existing messages (`Something went wrong while playing this file.`, `Playback failed while decoding. The file may be corrupted or use a codec that this browser cannot play.`) are kept for their cases; the design card is the container. The runtime error card now uses a rose error treatment with a blue retry action; ordinary playback controls are unchanged. Exact copy is confirmed in W7.3.1 by the owner.

### 4.4 Palette (design review only, W-D20)
The palette sheet (accent-deep, accent, paper, paper-2, ink, error) is a review aid. It is not part of the app. The colour values come from the canonical palette (W-D6, W7.7.2).

## 5. Shared rules for all three screens
- Every control has a visible focus ring (`--focus`).
- Tap targets are at least 44 px on phones.
- Copy is exact. A copy test extracts strings from the design file and compares them with the React text (see `v2-spec/copy-*.txt`).
- No demo, preview or stub data reaches production.

## 6. Conflicts between the designs and approved behaviour (summary)

| # | Where | Design says | Approved or built behaviour | Decision |
|---|---|---|---|---|
| 1 | Home | Continue watching is absent | Rail is built (E3.2.1) | **Decided** (W-D5): remove the rail; progress inside All Videos (W-D19, W5.2.1, W5.2.2) |
| 2 | Home | Animated background | Static blobs (E3.5.2) | **Decided** (W-D4): animated (W5.3.1) |
| 3 | Home | Preview tools panel | Not in app | **Decided** (W-D20): never shipped (W5.7.2) |
| 4 | Home | One delete dialog with the design copy | Two flows (E3) | **Decided** (W-D10): one dialog (W5.5.1) |
| 5 | Home | Stream limit lists fake devices | Real `active` list from 409 | Implement the real list (API_CONTRACT 4.1) |
| 6 | Login | Ticker chips with real actor and film names | E3.0.1 covers the home fixture only | **Decided** (W-D16): keep as designed |
| 7 | Login | `Too many attempts. Try again in N seconds.` | React: `Try again in …` (LoginScreen.tsx 77) | W6.4.1: use the design's copy |
| 8 | Player | Speeds without 1.35 (9 values) | Ten speeds (HANDOFF T12.3) | **Decided** (W-D17): keep ten (W7.8.1) |
| 9 | Player | Quality list with 1080p, 720p, 480p | Auto and Original only | **Decided** (W-D2): Auto and Original (W7.2.1) |
| 10 | Player | Audio always shown | Shown with more than one track | **Decided** (W-D3): W7.2.2, method W-D21 |
| 11 | Player | Subtitles copy `No subtitles are available for this video.` | React: sidecar copy | **Decided** (W-D3, W-D22): hide the section (W7.2.3) |
| 12 | Player | Phone unlock by tapping the handle | Hold one second to unlock (T13.8.1) | **Decided** (W-D18): tap (W7.5.1) |
| 13 | Player | Crop set `Fill screen`, `16:9`, `4:3`, `Original` | React crop set differs | **Decided** (W-D17): four options (W7.6.1) |
| 14 | Player | Forward/back counter (+10, +20 …), steps of 5, double-tap seek | React seek and step behaviour differs | **Decided** (W-D18): follow the design after the diff is approved (W7.7.0, W7.7.1) |
| 15 | Home | Thumbnails, theme toggle, Manage, Add sheet | Outside the original scope lock | **Decided** (W-D1): scope lock amended (HANDOFF, W1.1.2) |

## 7. How to use this file
- Copy text from `v2-spec/copy-*.txt`, not from memory.
- Take element names from `v2-spec/inventory-*.txt`.
- For any value you cannot find here, open the design file at the cited line and read it.
- If a design and this file disagree, the design file wins; fix this file in the same commit.

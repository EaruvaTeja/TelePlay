/* Sign-in background scene (U1.3.8, owner decision O-17). Rev 4 (20-12-2026): the rail is the owner's reference
   (uploaded hearth-login-v2.html), ported rule for rule; the ASCII field and the blue background are ours.
   Layers, back to front:
   1. The static CSS gradient (tokens.css --login-bg). CSS only, not drawn here.
   2. The ASCII field "#", "%", "@" (ours): one tile, drawn once per size. Under the protected blocks (header,
      headline, PIN card, footer) it is replaced by a blurred copy, so text is never disturbed.
   3. The rail of event labels, as in the reference:
      - Desktop: lanes of cut-cornered chips with a trailing accent line. Chips are sharp (no blur) and are
        clipped 10 px around the header, headline, PIN card and footer, as in the reference.
      - Phone: two ticker strips (blur 1.4 px, opacity 0.38) and faint full-page ticker rows (blur 1.6 px,
        opacity 0.12), as in the reference.
   Every moving piece is an element with a baked background image. A frame only moves elements (transform).
   The reference's frame caps are kept: 40 ms desktop, 100 ms phone. Reduced motion draws one still frame. */

export interface LoginSceneRefs {
  root: HTMLElement;
  layer: HTMLElement; // the empty .scene element; the scene builds its layers inside it
  topStrip: HTMLElement | null;
  bottomStrip: HTMLElement | null;
}

/* Copy for the rail. Kept from the v1 scene so the same labels return. */
const RAIL_LABELS = [
  "Prabhas films", "Allu Arjun films", "Jr NTR films", "Mahesh Babu films", "Ram Charan films", "Nani films",
  "Chiranjeevi films", "Pawan Kalyan films", "Ravi Teja films", "Vijay Deverakonda films", "Nagarjuna films", "Venkatesh films",
  "Samantha films", "Rashmika films", "Pooja Hegde films", "Anushka Shetty films", "Sai Pallavi films", "Keerthy Suresh films", "Tamannaah films",
  "Top IMDb rated", "Telugu blockbusters", "Telugu heroines", "Latest releases", "New movies added", "Watch latest movies",
  "Movies list updated", "Login to watch", "Enter PIN to watch", "Family movie night", "Continue watching", "Added to your list",
  "Now streaming", "Pick a movie", "Family picks", "Watch on TV", "Subtitles ready", "Trending this week", "Weekend watchlist",
  "Top rated this year", "Hindi dubbed",
];

/* Only these three characters are drawn in the field (owner decision, U1.3.8). */
const FIELD_GLYPHS = ["#", "%", "@"];
const COMPACT_QUERY = "(max-width: 59.99rem)"; // same breakpoint as the phone strips in login.css
const BLOCK_SELECTORS = [".top", ".hero", ".panel", ".foot"];
const PROTECT_PAD = 14; // field: clear space around each protected block
const CLIP_PAD = 10; // rail: the reference clips chips 10 px around each block
const SOFT_ALPHA = 0.7; // the blurred field inside protected blocks
const FIELD_SPEED_X = 22; // px per second, as in v1
const FRAME_MS_DESKTOP = 40; // reference cap
const FRAME_MS_COMPACT = 100; // reference cap
const CHIP_GAP_MS = 1000; // reference: desktop
const LANE_TARGET = 4; // O-19 (21-12-2026): four rail tracks on desktop
const CHIP_BLUR_PCT = 2.5; // owner (21-12-2026): desktop text cards blurred 2 to 3 %; 2.5 % of the chip height
const CHIP_SPACE = 24; // px of clear track between two chips in one track, and between tracks
const CHIP_TRAIL = 40; // the trailing accent line starts this far left of a chip (reference)
const MOB = { gap: 10, padL: 10, dot: 5, padR: 12, h: 28, font: 12, cut: 6 }; // reference phone chip
const STRIP = { h: 52, items: 9, speeds: [15, 12], blurPx: 1.386, alpha: 0.38 }; // blur 1.4 px less 1% (owner, 21-12-2026) // reference top and bottom strips
const ROW = { h: 36, items: 8, blurPx: 1.6, alpha: 0.12, minCount: 5, spacing: 92 }; // reference phone background rows

interface Palette {
  glyphs: string[];
  accent: string;
  accentDeep: string;
  accentWash: string;
  ink: string;
  face: string;
  edge: string;
  paper: string;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RowItem {
  label: string;
  w: number;
  featured: boolean;
}

/* One ticker row: its items, and the baked tile that repeats every loopW. */
interface Row {
  items: RowItem[];
  loopW: number; // one period, the items plus the gaps, css px (as the reference)
  url: string; // "url(...)" of one baked tile
  m: number; // horizontal margin of the tile, css px (keeps the blur edge outside the period)
  vm: number; // vertical margin of the tile, css px
  bakeW: number; // tile width incl. margins
  bakeH: number; // tile height incl. margins
}

interface Track {
  el: HTMLElement; // moved with transform only
  row: Row;
  speed: number;
  period: number; // loopW
  copies: number;
}

interface Chip {
  lane: number;
  y: number; // lane centre
  x: number; // body left
  w: number; // body width
  speed: number;
  el: HTMLElement;
}

function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/* A canvas for drawing only; it is turned into an image and never placed in the page. */
function makeCanvas(w: number, h: number, scale = 1): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w * scale));
  c.height = Math.max(1, Math.ceil(h * scale));
  return c;
}

function place(el: HTMLElement, x: number, y: number): void {
  el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

/* A small baked image as a data URL (labels and ticker tiles are small). */
function smallUrl(c: HTMLCanvasElement): string {
  return `url("${c.toDataURL("image/png")}")`;
}

/* The large field tiles are turned into object URLs asynchronously, so a resize never blocks a frame.
   An object URL made after the scene has stopped is released at once. */
function setTileImage(el: HTMLElement, c: HTMLCanvasElement, keep: string[], live: () => boolean): void {
  const apply = (url: string | null) => {
    if (!url) return;
    if (!live()) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      return;
    }
    keep.push(url);
    el.style.backgroundImage = `url("${url}")`;
  };
  if (typeof c.toBlob === "function") {
    c.toBlob((blob) => apply(blob ? URL.createObjectURL(blob) : null), "image/png");
  } else {
    apply(c.toDataURL("image/png"));
  }
}

/* A field track: one element, one tile repeated along x, two screens wide. It is only moved with transform. */
function makeFieldTrack(c: HTMLCanvasElement, tileW: number, h: number, keep: string[], live: () => boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "scene-track";
  el.style.width = `${tileW * 2}px`;
  el.style.height = `${h}px`;
  el.style.backgroundRepeat = "repeat-x";
  el.style.backgroundSize = `${tileW}px ${h}px`;
  setTileImage(el, c, keep, live);
  return el;
}

/* The palette is read from the sign-in root (.hl-login), where the sign-in tokens are set. Reading the document root
   picked up the app-wide tokens in index.css instead (light card faces), so the cards were drawn white. */
function readPalette(root: HTMLElement): Palette {
  const css = getComputedStyle(root);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    glyphs: ["--color-glyph-1", "--color-glyph-2", "--color-glyph-3", "--color-glyph-4"].map((n, i) =>
      v(n, ["#1b2c44", "#24395a", "#34527f", "#4a6fa3"][i]),
    ),
    accent: v("--color-accent", "#5d8fce"),
    accentDeep: v("--color-accent-deep", "#c7dcfa"),
    accentWash: v("--color-accent-wash", "#152942"),
    ink: v("--color-ink-2", "#c3d0e2"),
    face: v("--color-key-face", "#15243b"),
    edge: v("--color-rule-2", "#293c55"),
    paper: v("--color-paper", "#070b12"),
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function joinBoxes(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/* Overlapping boxes are joined, so the cut-out path never overlaps itself. */
function mergeBoxes(input: Box[]): Box[] {
  const out = input.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++) {
      for (let j = i + 1; j < out.length && !changed; j++) {
        if (overlaps(out[i], out[j])) {
          out[i] = joinBoxes(out[i], out[j]);
          out.splice(j, 1);
          changed = true;
        }
      }
    }
  }
  return out;
}

function rectsPath(boxes: Box[]): string {
  return boxes
    .map((b) => `M${b.x.toFixed(1)} ${b.y.toFixed(1)}H${(b.x + b.w).toFixed(1)}V${(b.y + b.h).toFixed(1)}H${b.x.toFixed(1)}Z`)
    .join(" ");
}

export function startLoginScene(refs: LoginSceneRefs): () => void {
  const mobileQuery = matchMedia(COMPACT_QUERY);
  const reduceQuery = matchMedia("(prefers-reduced-motion: reduce)");
  // canvas 2D blur and CSS path() clipping; both are checked once
  const scratch = makeCanvas(1, 1).getContext("2d");
  const canBlur = !!scratch && "filter" in scratch;
  const canPathClip = typeof CSS !== "undefined" && CSS.supports("clip-path", 'path("M0 0")');

  const offs: (() => void)[] = [];
  const listen = (target: EventTarget, type: string, fn: EventListener) => {
    target.addEventListener(type, fn);
    offs.push(() => target.removeEventListener(type, fn));
  };

  let alive = true;
  let compact = false;
  let reduce = false;
  let W = 0;
  let H = 0;
  let dpr = 1;
  let pal = readPalette(refs.root);
  let cell = 12; // glyph cell width (px)
  let tileW = 0;
  let fieldSharpLayer: HTMLElement | null = null;
  let fieldSoftLayer: HTMLElement | null = null;
  let fieldSharpTrack: HTMLElement | null = null;
  let fieldSoftTrack: HTMLElement | null = null;
  let railLayer: HTMLElement | null = null;
  let protect: Box[] = []; // field cut-out, padded by PROTECT_PAD
  let blocks: Box[] = []; // the protected blocks, unpadded, root-relative
  let lanes: number[] = [];
  let chips: Chip[] = [];
  let tracks: Track[] = [];
  let chipH = 28;
  let chipCut = 7;
  let chipDot = 6;
  let chipPadL = 12;
  let chipGap = 9;
  let chipPadR = 14;
  let chipPx = 13;
  let cw = 12; // reference cell (CW), lane spacing
  let ch = 24; // reference CH, lane spacing
  let deck: string[] = [];
  let lastLabel = "";
  let lastSpawn = 0;
  let raf = 0;
  let last = 0;
  let onScreen = true;
  let resizeTimer = 0;
  const widthCache = new Map<string, number>();
  const spriteCache = new Map<string, { url: string; w: number; h: number }>();
  const urls: string[] = []; // object URLs of the field tiles, released on stop

  function frameMs(): number {
    return compact ? FRAME_MS_COMPACT : FRAME_MS_DESKTOP;
  }

  function chipFont(): string {
    return `500 ${chipPx}px "IBM Plex Sans", system-ui, sans-serif`;
  }

  function nextLabel(): string {
    if (!deck.length) {
      deck = RAIL_LABELS.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (deck.length > 1 && deck[deck.length - 1] === lastLabel) {
        [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
      }
    }
    lastLabel = deck.pop() ?? "";
    return lastLabel;
  }

  function measure(label: string, font: string): number {
    const key = font + "|" + label;
    const cached = widthCache.get(key);
    if (cached !== undefined) return cached;
    if (!scratch) return 0;
    scratch.font = font;
    const width = Math.ceil(scratch.measureText(label).width);
    widthCache.set(key, width);
    return width;
  }

  /* ---- protected blocks: read from the layout, on size changes only ---- */
  function readBlocks(): void {
    const rootRect = refs.root.getBoundingClientRect();
    const out: Box[] = [];
    for (const sel of BLOCK_SELECTORS) {
      const r = refs.root.querySelector(sel)?.getBoundingClientRect();
      if (!r || r.width === 0 || r.height === 0) continue;
      out.push({ x: r.left - rootRect.left, y: r.top - rootRect.top, w: r.width, h: r.height });
    }
    blocks = out;
    protect = mergeBoxes(
      out.map((b) => ({ x: b.x - PROTECT_PAD, y: b.y - PROTECT_PAD, w: b.w + PROTECT_PAD * 2, h: b.h + PROTECT_PAD * 2 })),
    );
  }

  /* ---- ASCII field: one tile, one screen wide, "#%@" only, placed as two layers (sharp and blurred) ---- */
  function buildField(): void {
    const cols = Math.max(1, Math.ceil(W / cell));
    tileW = cols * cell;
    const tile = makeCanvas(tileW, H);
    const g = tile.getContext("2d");
    if (!g) return;
    g.font = `600 ${Math.max(9, Math.round(cell * 1.2))}px "JetBrains Mono", ui-monospace, monospace`;
    g.textBaseline = "top";
    const rows = Math.ceil(H / (cell * 2));
    // sparse on purpose: the owner asked for a lighter field than v1 (heavy), and for "#%@" only
    const skip = compact ? 0.86 : 0.82;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const v = hash(x, y);
        if (v < skip) continue;
        g.globalAlpha = 0.12 + 0.18 * ((v - skip) / (1 - skip));
        g.fillStyle = pal.glyphs[Math.floor(v * 4) % 4];
        g.fillText(FIELD_GLYPHS[Math.floor(hash(y, x + 311) * FIELD_GLYPHS.length)], x * cell, y * cell * 2);
      }
    }
    // the blurred copy is baked once per size; if the browser cannot blur, the protected blocks get no field
    let soft: HTMLCanvasElement | null = null;
    if (canBlur) {
      soft = makeCanvas(tileW, H);
      const sg = soft.getContext("2d");
      if (sg) {
        sg.filter = `blur(${blurPx(70)}px)`;
        sg.drawImage(tile, 0, 0);
        sg.filter = "none";
      }
    }

    const sharpLayer = document.createElement("div");
    sharpLayer.className = "scene-layer";
    fieldSharpTrack = makeFieldTrack(tile, tileW, H, urls, () => alive);
    sharpLayer.append(fieldSharpTrack);
    fieldSharpLayer = sharpLayer;

    fieldSoftLayer = null;
    fieldSoftTrack = null;
    if (soft) {
      const softLayer = document.createElement("div");
      softLayer.className = "scene-layer";
      softLayer.style.opacity = String(SOFT_ALPHA);
      fieldSoftTrack = makeFieldTrack(soft, tileW, H, urls, () => alive);
      softLayer.append(fieldSoftTrack);
      fieldSoftLayer = softLayer;
    }
  }

  /* The sharp field is clipped out of the protected blocks; the blurred field is clipped to them. */
  function clipField(): void {
    if (fieldSharpLayer) {
      if (canPathClip) {
        fieldSharpLayer.style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z ${rectsPath(protect)}")`;
      } else {
        fieldSharpLayer.style.display = "none"; // no path clipping: never show the sharp field over text
      }
    }
    if (fieldSoftLayer) {
      fieldSoftLayer.style.clipPath = canPathClip && protect.length ? `path("${rectsPath(protect)}")` : "none";
    }
  }

  function blurPx(pct: number): number {
    return (pct / 100) * 12;
  }

  function placeField(t: number): void {
    if (!tileW) return;
    const off = ((t * FIELD_SPEED_X) % tileW) - tileW;
    if (fieldSharpTrack) place(fieldSharpTrack, off, 0);
    if (fieldSoftTrack) place(fieldSoftTrack, off, 0);
  }

  /* ---- desktop rail: lanes and cut-cornered chips, as in the reference ---- */
  function buildLanes(): void {
    // the reference's lane rule, in root coordinates: a lane is kept only if its band clears the blocks
    // (padded by 10 px), or sits wholly inside the panel (which is opaque)
    const pad = CLIP_PAD;
    const half = chipH / 2 + pad + 4;
    const clear = (laneY: number): boolean => {
      const top = laneY - half;
      const bot = laneY + half;
      return BLOCK_SELECTORS.every((sel, i) => {
        const b = blocks[i];
        if (!b) return true;
        const rt = b.y - pad;
        const rb = b.y + b.h + pad;
        if (bot <= rt || top >= rb) return true;
        return sel === ".panel" && top >= rt && bot <= rb;
      });
    };
    const found: number[] = [];
    let lastY = -Infinity;
    for (let y = ch * 3; y < H - half; y += Math.max(4, ch / 2)) {
      if (y - lastY < ch * 7) continue;
      const laneY = Math.round(y);
      if (clear(laneY)) {
        found.push(laneY);
        lastY = y;
      }
    }
    // owner (21-12-2026, O-19, review of PR #109): four tracks in all, in this order of preference:
    // the top lane; a track above the headline, two steps below it (the owner's green line); the
    // middle lane; the track two steps below the middle lane. The one-step track below the middle lane
    // is not used (the owner's red line). Fallbacks fill any gap that the blocks or the screen leave.
    lanes = [];
    if (!found.length) return;
    const top = found[0];
    const mid = found[found.length - 1];
    const step = chipH + CHIP_SPACE;
    const candidates = [top, top + 2 * step, mid, mid + 2 * step, top + step, mid + step];
    for (const y of candidates) {
      if (lanes.length >= LANE_TARGET) break;
      const laneY = Math.round(y);
      if (laneY + half > H) continue;
      if (clear(laneY) && lanes.every((l) => Math.abs(l - laneY) >= step)) lanes.push(laneY);
    }
    lanes.sort((a, b) => a - b);
  }

  /* One chip as a background image: the trailing accent line, the cut body, the dot and the label. */
  function chipSprite(label: string, w: number): { url: string; w: number; h: number } {
    const key = label + "|" + w;
    const cached = spriteCache.get(key);
    if (cached) return cached;
    const sw = CHIP_TRAIL + w;
    const c = makeCanvas(sw, chipH, dpr);
    const g = c.getContext("2d");
    if (g) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = CHIP_TRAIL; // body left, inside the sprite
      const top = 0;
      const cy = chipH / 2;
      g.globalAlpha = 0.55;
      g.fillStyle = pal.accent;
      g.fillRect(x - CHIP_TRAIL, cy - 1, CHIP_TRAIL - 4, 2);
      g.globalAlpha = 1;
      g.beginPath();
      g.moveTo(x + chipCut, top);
      g.lineTo(x + w, top);
      g.lineTo(x + w, top + chipH - chipCut);
      g.lineTo(x + w - chipCut, top + chipH);
      g.lineTo(x, top + chipH);
      g.lineTo(x, top + chipCut);
      g.closePath();
      g.fillStyle = pal.face;
      g.fill();
      g.strokeStyle = pal.edge;
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = pal.accent;
      g.fillRect(x + chipPadL, cy - chipDot / 2, chipDot, chipDot);
      g.font = chipFont();
      g.textBaseline = "middle";
      g.fillStyle = pal.ink;
      g.fillText(label, x + chipPadL + chipDot + chipGap, cy + 1);
    }
    const sprite = { url: smallUrl(c), w: sw, h: chipH };
    spriteCache.set(key, sprite);
    return sprite;
  }

  // the desktop text card's blur: a percentage of the chip height (the track itself is not blurred)
  function chipBlur(): string {
    return `blur(${((chipH * CHIP_BLUR_PCT) / 100).toFixed(2)}px)`;
  }

  function chipWidth(label: string): number {
    return measure(label, chipFont()) + chipPadL + chipDot + chipGap + chipPadR;
  }

  function spawnChip(): void {
    if (!lanes.length || !railLayer) return;
    const label = nextLabel();
    const w = chipWidth(label);
    const order = lanes.map((_, i) => i).sort(() => Math.random() - 0.5);
    for (const lane of order) {
      if (chips.some((c) => c.lane === lane && c.x < w + 48)) continue;
      const sprite = chipSprite(label, w);
      const el = document.createElement("div");
      el.className = "scene-chip";
      el.style.width = `${sprite.w}px`;
      el.style.height = `${sprite.h}px`;
      el.style.backgroundImage = sprite.url;
      el.style.backgroundSize = `${sprite.w}px ${sprite.h}px`;
      el.style.filter = chipBlur();
      railLayer.append(el);
      const chip: Chip = { lane, y: lanes[lane], x: -w - 8, w, speed: (compact ? 34 : 44) + Math.random() * 36, el };
      chips.push(chip);
      placeChip(chip);
      return;
    }
  }

  function placeChip(c: Chip): void {
    place(c.el, c.x - CHIP_TRAIL, c.y - chipH / 2);
  }

  function stepDesktopRail(now: number, dt: number): void {
    for (const c of chips) c.x += c.speed * dt;
    // no two chips in one track overlap on screen: a chip that would reach the one ahead is held
    // behind it and takes its speed (overlap at the start and the end, off screen, is allowed)
    for (let lane = 0; lane < lanes.length; lane++) {
      const row = chips.filter((c) => c.lane === lane).sort((a, b) => b.x - a.x);
      for (let i = 1; i < row.length; i++) {
        const leader = row[i - 1];
        const follower = row[i];
        const limit = leader.x - CHIP_TRAIL - CHIP_SPACE - follower.w;
        if (follower.x > limit) {
          follower.x = limit;
          follower.speed = leader.speed;
        }
      }
    }
    chips = chips.filter((c) => {
      if (c.x < W + 40) return true;
      c.el.remove();
      return false;
    });
    for (const c of chips) placeChip(c);
    const gap = CHIP_GAP_MS;
    if (now - lastSpawn > gap + Math.random() * gap) {
      spawnChip();
      lastSpawn = now;
    }
  }

  /* ---- phone rail: ticker rows, baked once with the reference's blur ---- */
  function measureMobile(label: string): number {
    if (!scratch) return 0;
    scratch.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    return Math.ceil(scratch.measureText(label).width) + MOB.padL + MOB.dot + 8 + MOB.padR;
  }

  function makeRow(count: number): Row {
    const items: RowItem[] = [];
    for (let i = 0; i < count; i++) {
      const label = nextLabel();
      items.push({ label, w: measureMobile(label), featured: i % 4 === 0 });
    }
    const loopW = items.reduce((sum, it) => sum + it.w + MOB.gap, 0);
    return { items, loopW, url: "", m: 0, vm: 0, bakeW: 0, bakeH: 0 };
  }

  function drawMobileChip(g: CanvasRenderingContext2D, it: RowItem, x: number, cy: number): void {
    const h = MOB.h, top = cy - h / 2, cut = MOB.cut, w = it.w;
    g.beginPath();
    g.moveTo(x + cut, top);
    g.lineTo(x + w, top);
    g.lineTo(x + w, top + h - cut);
    g.lineTo(x + w - cut, top + h);
    g.lineTo(x, top + h);
    g.lineTo(x, top + cut);
    g.closePath();
    g.fillStyle = it.featured ? pal.accentWash : pal.face;
    g.fill();
    g.strokeStyle = pal.edge;
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = it.featured ? pal.accentDeep : pal.accent;
    g.fillRect(x + MOB.padL, cy - MOB.dot / 2, MOB.dot, MOB.dot);
    g.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    g.textBaseline = "middle";
    g.fillStyle = it.featured ? pal.accentDeep : pal.ink;
    g.fillText(it.label, x + MOB.padL + MOB.dot + 8, cy + 1);
    g.textBaseline = "top";
  }

  /* One tile = one loop of the row, with a margin on each side so the blur never reaches a seam.
     Strips keep the reference's paper ground and hairlines inside the tile; rows are ground-less.
     The tile's blur is the reference's CSS blur, baked in. */
  function bakeTile(row: Row, h: number, o: { blurPx: number; vm: number; ground: boolean; sd: number }): void {
    const m = Math.ceil(o.blurPx * 3) + 2;
    const vm = o.vm;
    row.m = m;
    row.vm = vm;
    row.bakeW = row.loopW + 2 * m;
    row.bakeH = h + 2 * vm;
    const src = makeCanvas(row.bakeW, row.bakeH, o.sd);
    const g = src.getContext("2d");
    if (g) {
      g.setTransform(o.sd, 0, 0, o.sd, m * o.sd, vm * o.sd); // logical origin: the loop's first pixel
      if (o.ground) {
        g.fillStyle = pal.paper;
        g.fillRect(-m, -vm, row.bakeW, row.bakeH);
        g.strokeStyle = pal.edge;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(-m, 0.5);
        g.lineTo(row.loopW + m, 0.5);
        g.moveTo(-m, h - 0.5);
        g.lineTo(row.loopW + m, h - 0.5);
        g.stroke();
      }
      let pos = 0;
      for (const it of row.items) {
        drawMobileChip(g, it, pos, h / 2);
        pos += it.w + MOB.gap;
      }
    }
    let out = src;
    if (o.blurPx > 0 && canBlur) {
      const blurred = makeCanvas(row.bakeW, row.bakeH, o.sd);
      const og = blurred.getContext("2d");
      if (og) {
        og.filter = `blur(${o.blurPx * o.sd}px)`;
        og.drawImage(src, 0, 0);
        out = blurred;
      }
    }
    row.url = smallUrl(out);
  }

  /* A track is a container moved with transform, holding one tile per loop: the tiles are placed at
     k * loopW - m, so neighbouring tiles overlap by their margins, and the loop repeats seamlessly. */
  function makeTrack(row: Row, speed: number, width: number, h: number, parent: HTMLElement, top: number, opacity: number | null): Track {
    const el = document.createElement("div");
    el.className = "scene-track";
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${h}px`;
    if (opacity !== null) el.style.opacity = String(opacity);
    const copies = Math.ceil(width / row.loopW) + 3;
    for (let k = -1; k < copies; k++) {
      const tile = document.createElement("div");
      tile.className = "scene-tile";
      tile.style.left = `${k * row.loopW - row.m}px`;
      tile.style.top = `${-row.vm}px`;
      tile.style.width = `${row.bakeW}px`;
      tile.style.height = `${row.bakeH}px`;
      tile.style.backgroundImage = row.url;
      el.append(tile);
    }
    parent.append(el);
    return { el, row, speed, period: row.loopW, copies };
  }

  /* Off-screen margin: the track starts one loop left of the screen, as the reference draws it. */
  function placeTracks(t: number): void {
    for (const tr of tracks) {
      const off = ((tr.speed * t) % tr.period) - tr.period; // (-loopW, 0]: travels left to right
      place(tr.el, off, 0);
    }
  }

  function buildPhoneRail(): void {
    tracks = [];
    // the two strips: blur 1.386 px (1.4 less 1%) and opacity 0.38, with the reference's paper ground and hairlines
    const sd = Math.min(2, window.devicePixelRatio || 1);
    [refs.topStrip, refs.bottomStrip].forEach((el, i) => {
      if (!el || !el.parentElement) return;
      el.replaceChildren();
      const w = el.parentElement.clientWidth;
      const row = makeRow(STRIP.items);
      bakeTile(row, STRIP.h, { blurPx: STRIP.blurPx, vm: 0, ground: true, sd });
      tracks.push(makeTrack(row, STRIP.speeds[i], w + row.loopW * 2, STRIP.h, el, 0, STRIP.alpha));
    });
    // the faint background rows across the page: blur 1.6 px and opacity 0.12, as the reference
    if (!railLayer) return;
    const count = Math.max(ROW.minCount, Math.floor(H / ROW.spacing));
    for (let r = 0; r < count; r++) {
      const cy = 36 + ((H - 72) * r) / (count - 1);
      const row = makeRow(ROW.items);
      bakeTile(row, ROW.h, { blurPx: ROW.blurPx, vm: Math.ceil(ROW.blurPx * 3) + 2, ground: false, sd: 1 });
      tracks.push(makeTrack(row, 8 + (r % 3) * 3, W + row.loopW * 2, ROW.h, railLayer, cy - ROW.h / 2, ROW.alpha));
    }
  }

  /* ---- frame: transforms and opacities only ---- */
  function frame(now: number, dt: number): void {
    const t = now / 1000;
    placeField(t);
    if (compact) {
      placeTracks(t);
    } else {
      stepDesktopRail(now, dt);
    }
  }

  /* Reduced motion: the layers are placed once, still, as the reference's static scene (t = 2.4 s). */
  function stillFrame(): void {
    placeField(0);
    if (compact) {
      placeTracks(2.4);
      return;
    }
    for (const c of chips) c.el.remove();
    chips = [];
    for (let i = 0; i < Math.min(3, lanes.length); i++) {
      const label = nextLabel();
      const w = chipWidth(label);
      const sprite = chipSprite(label, w);
      const el = document.createElement("div");
      el.className = "scene-chip";
      el.style.width = `${sprite.w}px`;
      el.style.height = `${sprite.h}px`;
      el.style.backgroundImage = sprite.url;
      el.style.backgroundSize = `${sprite.w}px ${sprite.h}px`;
      el.style.filter = chipBlur();
      railLayer?.append(el);
      const chip: Chip = { lane: i, y: lanes[i], x: 40 + i * 140, w, speed: 0, el };
      chips.push(chip);
      placeChip(chip);
    }
  }

  function running(): boolean {
    return alive && !reduce && onScreen && !document.hidden;
  }

  function loop(now: number): void {
    raf = 0;
    if (!running()) return;
    const elapsed = now - last;
    if (!last || elapsed >= frameMs()) {
      const dt = last ? Math.min(0.1, elapsed / 1000) : 0;
      last = now;
      frame(now, dt);
    }
    raf = requestAnimationFrame(loop);
  }

  function kick(): void {
    if (running() && !raf) {
      last = 0;
      raf = requestAnimationFrame(loop);
    }
  }

  /* ---- sizing (start, resize, query change and font load only; never inside a frame) ---- */
  function size(): void {
    compact = mobileQuery.matches;
    reduce = reduceQuery.matches;
    pal = readPalette(refs.root);
    // The colours the scene draws with, exposed for tests and for debugging (removed on stop).
    refs.layer.style.setProperty("--scene-face", pal.face);
    refs.layer.style.setProperty("--scene-ink", pal.ink);
    refs.layer.style.setProperty("--scene-paper", pal.paper);
    const rect = refs.root.getBoundingClientRect();
    W = Math.max(1, Math.round(refs.root.clientWidth || rect.width));
    H = Math.max(1, Math.round(refs.root.clientHeight || rect.height));
    dpr = compact ? 1 : Math.min(1.5, window.devicePixelRatio || 1);
    cell = compact ? 13 : Math.max(10, Math.min(16, Math.round(W / 120)));
    cw = compact ? 13 : Math.max(10, Math.min(16, Math.round(W / 120)));
    ch = Math.round(cw * 2);
    chipPx = compact ? 12 : Math.max(13, Math.min(22, Math.round(W / 110)));
    const k = chipPx / 13;
    chipH = Math.round(28 * k);
    chipCut = Math.round(7 * k);
    chipDot = Math.round(6 * k);
    chipPadL = Math.round(12 * k);
    chipGap = Math.round(9 * k);
    chipPadR = Math.round(14 * k);
    widthCache.clear();
    spriteCache.clear();
    chips = [];
    tracks = [];
    lanes = [];

    // rebuild the layers inside the (empty) scene element
    refs.layer.replaceChildren();
    readBlocks();
    buildField();
    if (fieldSharpLayer) refs.layer.append(fieldSharpLayer);
    if (fieldSoftLayer) refs.layer.append(fieldSoftLayer);
    clipField();
    railLayer = null;
    if (!compact) {
      railLayer = document.createElement("div");
      railLayer.className = "scene-layer";
      // the reference clips chips 10 px around each block: the rail is cut out of the header, headline,
      // PIN card and footer (sharp, not blurred)
      if (canPathClip) {
        const cut = blocks.map((b) => ({ x: b.x - CLIP_PAD, y: b.y - CLIP_PAD, w: b.w + CLIP_PAD * 2, h: b.h + CLIP_PAD * 2 }));
        railLayer.style.clipPath = `path(evenodd, "M0 0H${W}V${H}H0Z ${rectsPath(cut)}")`;
      } else {
        railLayer.style.display = "none";
      }
      refs.layer.append(railLayer);
      buildLanes();
      refs.root.dataset.sceneRails = "desktop";
      refs.root.dataset.sceneLanes = String(lanes.length);
      refs.root.dataset.sceneBlur = ((chipH * CHIP_BLUR_PCT) / 100).toFixed(2);
    } else {
      // the rows sit in the page scene, above the field, as in the reference
      railLayer = document.createElement("div");
      railLayer.className = "scene-layer";
      refs.layer.append(railLayer);
      buildPhoneRail();
      refs.root.dataset.sceneRails = "phone";
      refs.root.dataset.sceneLanes = String(tracks.length);
      refs.root.dataset.sceneBlur = String(STRIP.blurPx);
    }
    refs.root.dataset.sceneGlyphs = FIELD_GLYPHS.join("");
    refs.root.dataset.sceneProtect = String(protect.length);
    refs.root.dataset.scene = reduce ? "still" : "animated";
    if (reduce) {
      stillFrame();
    } else {
      placeField(0);
      if (!compact) lastSpawn = 0;
    }
  }

  function redraw(): void {
    size();
    kick();
  }

  /* ---- wiring ---- */
  redraw();
  if (typeof IntersectionObserver !== "undefined") {
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      kick();
    });
    io.observe(refs.root);
    offs.push(() => io.disconnect());
  }
  listen(document, "visibilitychange", kick);
  listen(window, "resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (alive) redraw();
    }, 150);
  });
  const onQueryChange = () => {
    if (alive) redraw();
  };
  mobileQuery.addEventListener("change", onQueryChange);
  reduceQuery.addEventListener("change", onQueryChange);
  offs.push(() => {
    mobileQuery.removeEventListener("change", onQueryChange);
    reduceQuery.removeEventListener("change", onQueryChange);
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      if (alive) redraw(); // labels and tiles are baked again with the loaded font
    });
  }

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    window.clearTimeout(resizeTimer);
    offs.forEach((off) => off());
    spriteCache.clear();
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls.length = 0;
    refs.layer.replaceChildren();
    refs.layer.style.removeProperty("--scene-face");
    refs.layer.style.removeProperty("--scene-ink");
    refs.layer.style.removeProperty("--scene-paper");
    if (refs.topStrip) refs.topStrip.replaceChildren();
    if (refs.bottomStrip) refs.bottomStrip.replaceChildren();
    delete refs.root.dataset.scene;
    delete refs.root.dataset.sceneRails;
    delete refs.root.dataset.sceneLanes;
    delete refs.root.dataset.sceneGlyphs;
    delete refs.root.dataset.sceneProtect;
    delete refs.root.dataset.sceneBlur;
  };
}

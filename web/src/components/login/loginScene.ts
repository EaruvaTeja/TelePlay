/* Sign-in background scene (U1.3.8, owner decision O-17).
   The static CSS gradient (tokens.css --login-bg, DESIGN 3.2) stays underneath. The scene adds two light layers:
   1. An ASCII field made only of "#", "%" and "@", sparse and faint. It is one glyph tile, drawn once per size and
      then only shifted. Under the protected blocks it is replaced by a blurred copy of the same tile.
   2. A rail of event labels ("Login to watch", film names, and so on). Desktop: lanes behind the page. Phone: two
      thin ticker strips above and below the form.
   Blur (owner, 20-12-2026), as a percentage of BLUR_MAX_PX:
   - Desktop rail: always 5 %. Touching a protected block (header, hero, PIN card, footer) it eases to 30 % over
     NEAR_FEATHER_PX, and eases back when it leaves. It is never cut off at an edge.
   - Phone strips: 20 % all the time.

   How it is drawn (for speed on every device): nothing is drawn per frame. Each moving piece is an element with
   a background image (the field tile, the blurred field tile, each strip row, each label). Every image is drawn
   once per size, with its blur baked in; a frame only changes CSS transform and opacity. Moving canvas elements
   were measured to cost most of the frame on phones, so they are not used for anything that moves.
   The loop is capped (30 fps desktop, 20 fps phone) and stops when the screen is off screen, the tab is hidden,
   or the user asks for reduced motion (then the layers are placed once, still). */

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
const PROTECT_SELECTORS = [".top", ".hero", ".panel", ".foot"];
const PROTECT_PAD = 14; // px of clear space around each protected block
const SOFT_ALPHA = 0.7; // the blurred field inside protected blocks
const FRAME_MS_DESKTOP = 33; // 30 fps: transforms only, so this is cheap
const FRAME_MS_COMPACT = 50; // 20 fps
const FIELD_SPEED_X = 22; // px per second, as in v1
const CHIP_GAP_MS = 1000;
const STRIP_SPEEDS = [14, 10];
const MOB = { gap: 10, padL: 10, dot: 5, padR: 12, h: 28, font: 12, cut: 6 };

/* Blur strength (owner decision, 20-12-2026). 100 % = BLUR_MAX_PX of blur. */
const BLUR_MAX_PX = 12;
const REST_BLUR_PCT = 5; // desktop rail, always (recommended, 20-12-2026 rev 3)
const NEAR_BLUR_PCT = 30; // desktop rail touching a protected block (rev 3: 70 % read as a grey shadow on the card)
const PHONE_BLUR_PCT = 20; // phone strips, always (rev 3: owner asked 10-30 %)
const NEAR_FEATHER_PX = 56; // distance over which the rail eases between rest and near blur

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

interface Sprite {
  url: string; // "url(...)" of the baked label, with its blur
  m: number; // margin around the chip, css px, for the blur halo
  w: number; // full sprite width, css px
  h: number; // full sprite height, css px
}

interface Chip {
  lane: number;
  y: number;
  x: number;
  w: number;
  speed: number;
  wrap: HTMLElement;
  rest: HTMLElement;
  near: HTMLElement;
  m: number;
  lastK: number;
}

interface Row {
  items: { label: string; w: number; featured: boolean }[];
  loopW: number; // the items' own width, css px
  bakeW: number; // one baked period: loopW plus a margin on each side, css px (the strip repeats this)
  bakeH: number; // baked height: strip height plus the margin, css px
  phase: number;
  speed: number;
  url: string; // "url(...)" of one baked period, with its blur
  m: number; // margin around the baked row, css px
}

interface StripView {
  track: HTMLElement;
  row: Row;
  w: number;
  h: number;
}

function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function blurPx(pct: number): number {
  return (pct / 100) * BLUR_MAX_PX;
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

/* A small baked image as a data URL (synchronous; used for labels and strip rows, which are small). */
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

/* One baked label, shown as a background image of its own size. */
function spriteLayer(s: { url: string; w: number; h: number }): HTMLElement {
  const el = document.createElement("div");
  el.className = "scene-sprite";
  el.style.backgroundImage = s.url;
  el.style.backgroundSize = `${s.w}px ${s.h}px`;
  return el;
}

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    glyphs: ["--color-glyph-1", "--color-glyph-2", "--color-glyph-3", "--color-glyph-4"].map((n, i) =>
      v(n, ["#dbe7f7", "#b9d0ee", "#8fb2e0", "#6790cf"][i]),
    ),
    accent: v("--color-accent", "#1a6be0"),
    accentDeep: v("--color-accent-deep", "#0b3f96"),
    accentWash: v("--color-accent-wash", "#e3eeff"),
    ink: v("--color-ink-2", "#27405f"),
    face: v("--color-key-face", "#fbfdff"),
    edge: v("--color-rule-2", "#b3c7e4"),
    paper: v("--color-paper", "#f4f8ff"),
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

/* Overlapping protected boxes are joined, so the cut-out path never overlaps itself. */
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
  // canvas 2D support for blur, and CSS support for path() clipping; both are checked once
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
  let pal = readPalette();
  let cell = 12; // glyph cell width (px)
  let tileW = 0;
  let fieldSharpTrack: HTMLElement | null = null;
  let fieldSoftTrack: HTMLElement | null = null;
  let fieldSharpLayer: HTMLElement | null = null;
  let fieldSoftLayer: HTMLElement | null = null;
  let railLayer: HTMLElement | null = null;
  let protect: Box[] = [];
  let lanes: number[] = [];
  let chips: Chip[] = [];
  let chipH = 28;
  let chipCut = 7;
  let chipDot = 6;
  let chipPadL = 12;
  let chipGap = 9;
  let chipPadR = 14;
  let chipPx = 13;
  let strips: StripView[] = [];
  let deck: string[] = [];
  let lastLabel = "";
  let lastSpawn = 0;
  let raf = 0;
  let last = 0;
  let onScreen = true;
  let resizeTimer = 0;
  const widthCache = new Map<string, number>();
  const spriteCache = new Map<string, Sprite>();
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

  /* ---- protected areas: read from the layout, on size changes only ---- */
  function readProtect(): void {
    const rootRect = refs.root.getBoundingClientRect();
    const boxes: Box[] = [];
    for (const sel of PROTECT_SELECTORS) {
      const r = refs.root.querySelector(sel)?.getBoundingClientRect();
      if (!r || r.width === 0 || r.height === 0) continue;
      boxes.push({
        x: r.left - rootRect.left - PROTECT_PAD,
        y: r.top - rootRect.top - PROTECT_PAD,
        w: r.width + PROTECT_PAD * 2,
        h: r.height + PROTECT_PAD * 2,
      });
    }
    protect = mergeBoxes(boxes);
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
    const sharpTrack = makeFieldTrack(tile, tileW, H, urls, () => alive);
    sharpLayer.append(sharpTrack);
    fieldSharpLayer = sharpLayer;
    fieldSharpTrack = sharpTrack;

    fieldSoftLayer = null;
    fieldSoftTrack = null;
    if (soft) {
      const softLayer = document.createElement("div");
      softLayer.className = "scene-layer";
      softLayer.style.opacity = String(SOFT_ALPHA);
      const softTrack = makeFieldTrack(soft, tileW, H, urls, () => alive);
      softLayer.append(softTrack);
      fieldSoftLayer = softLayer;
      fieldSoftTrack = softTrack;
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

  function placeField(t: number): void {
    if (!tileW) return;
    const off = ((t * FIELD_SPEED_X) % tileW) - tileW;
    if (fieldSharpTrack) place(fieldSharpTrack, off, 0);
    if (fieldSoftTrack) place(fieldSoftTrack, off, 0);
  }

  /* ---- desktop rail: lanes behind the page; blur eases in near the protected blocks ---- */
  function buildDesktopLanes(): void {
    const pad = 10;
    const half = chipH / 2 + pad + 4;
    const rootRect = refs.root.getBoundingClientRect();
    const blocks = [".top", ".panel", ".foot"].map((sel) => refs.root.querySelector(sel)?.getBoundingClientRect());
    lanes = [];
    const laneStep = Math.max(56, cell * 3.5);
    let lastY = -Infinity;
    for (let y = cell * 3; y < H - half; y += laneStep) {
      const laneY = Math.round(y + (hash(Math.round(y / cell), Math.floor(W)) - 0.5) * cell * 1.5);
      if (laneY - lastY < cell * 3) continue;
      // lanes are root-relative, like the block rectangles below once the root's own top is taken away
      const top = laneY - half;
      const bot = laneY + half;
      const clear = blocks.every((r, i) => {
        if (!r) return true;
        const rt = r.top - rootRect.top - pad;
        const rb = r.bottom - rootRect.top + pad;
        if (bot <= rt || top >= rb) return true;
        return i === 1 && top >= rt && bot <= rb; // the panel is opaque, so a lane may run behind it
      });
      if (clear) {
        lanes.push(laneY);
        lastY = laneY;
      }
    }
  }

  /* How close a chip is to a protected block: 1 when touching or inside, 0 when NEAR_FEATHER_PX or more away. */
  function nearness(x: number, y: number, w: number): number {
    const x1 = x + w;
    const y0 = y - chipH / 2;
    const y1 = y + chipH / 2;
    let best = Infinity;
    for (const b of protect) {
      const dx = Math.max(0, b.x - x1, x - (b.x + b.w));
      const dy = Math.max(0, b.y - y1, y0 - (b.y + b.h));
      best = Math.min(best, Math.hypot(dx, dy));
    }
    if (best === Infinity) return 0;
    return Math.max(0, Math.min(1, 1 - best / NEAR_FEATHER_PX));
  }

  /* The chip body, drawn on a context. Used for the baked sprites only, never per frame. */
  function drawChipBody(g: CanvasRenderingContext2D, x: number, y: number, w: number, label: string): void {
    const top = y - chipH / 2;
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
    g.fillRect(x + chipPadL, y - chipDot / 2, chipDot, chipDot);
    g.font = chipFont();
    g.textBaseline = "middle";
    g.fillStyle = pal.ink;
    g.fillText(label, x + chipPadL + chipDot + chipGap, y + 1);
    g.textBaseline = "top";
  }

  /* A label baked once per size and blur level. The blur halo gets its own margin, so it is never cut. */
  function chipSprite(label: string, pct: number): Sprite {
    const blur = blurPx(pct);
    const key = pct + "|" + label;
    const cached = spriteCache.get(key);
    if (cached) return cached;
    const w = measure(label, chipFont()) + chipPadL + chipDot + chipGap + chipPadR;
    const m = Math.ceil(blur * 3) + 2;
    const cw = w + 2 * m;
    const ch = chipH + 2 * m;
    const src = makeCanvas(cw, ch, dpr);
    const g = src.getContext("2d");
    if (g) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawChipBody(g, m, m + chipH / 2, w, label);
    }
    let out = src;
    if (blur > 0 && canBlur) {
      out = makeCanvas(cw, ch, dpr);
      const og = out.getContext("2d");
      if (og) {
        og.filter = `blur(${blur * dpr}px)`;
        og.drawImage(src, 0, 0);
      }
    }
    const sprite: Sprite = { url: smallUrl(out), m, w: cw, h: ch };
    spriteCache.set(key, sprite);
    return sprite;
  }

  /* A label as two layers: the rest blur and the near blur. Only opacity and transform change afterwards. */
  function createChip(label: string, lane: number, x: number, speed: number): Chip | null {
    if (!railLayer) return null;
    const w = measure(label, chipFont()) + chipPadL + chipDot + chipGap + chipPadR;
    const rest = chipSprite(label, REST_BLUR_PCT);
    const near = chipSprite(label, NEAR_BLUR_PCT);
    const wrap = document.createElement("div");
    wrap.className = "scene-chip";
    wrap.style.width = `${rest.w}px`;
    wrap.style.height = `${rest.h}px`;
    const restEl = spriteLayer(rest);
    const nearEl = spriteLayer(near);
    nearEl.style.opacity = "0";
    wrap.append(restEl, nearEl);
    railLayer.append(wrap);
    const chip: Chip = { lane, y: lanes[lane], x, w, speed, wrap, rest: restEl, near: nearEl, m: rest.m, lastK: -1 };
    chips.push(chip);
    placeChip(chip);
    return chip;
  }

  function spawnChip(): void {
    if (!lanes.length) return;
    const label = nextLabel();
    const w = measure(label, chipFont()) + chipPadL + chipDot + chipGap + chipPadR;
    const order = lanes.map((_, i) => i).sort(() => Math.random() - 0.5);
    for (const lane of order) {
      if (chips.some((c) => c.lane === lane && c.x < w + 48)) continue;
      createChip(label, lane, -w - 8, 44 + Math.random() * 36);
      return;
    }
  }

  function placeChip(c: Chip): void {
    place(c.wrap, c.x - c.m, c.y - chipH / 2 - c.m);
    const k = canBlur ? nearness(c.x, c.y, c.w) : 0;
    if (k === c.lastK) return;
    c.lastK = k;
    if (canBlur) {
      c.rest.style.opacity = String(1 - k);
      c.near.style.opacity = String(k);
    } else {
      // no blur in this browser: the label fades as it touches a block, so it never sits over the text sharp
      c.rest.style.opacity = String(1 - k);
      c.near.style.opacity = "0";
    }
  }

  function removeChip(c: Chip): void {
    c.wrap.remove();
  }

  function stepDesktopRail(now: number, dt: number): void {
    for (const c of chips) {
      c.x += c.speed * dt;
    }
    chips = chips.filter((c) => {
      if (c.x < W + 40) return true;
      removeChip(c);
      return false;
    });
    for (const c of chips) placeChip(c);
    if (now - lastSpawn > CHIP_GAP_MS + Math.random() * CHIP_GAP_MS) {
      spawnChip();
      lastSpawn = now;
    }
  }

  /* ---- phone strips: one baked, blurred ticker row per strip, copied along a track ---- */
  function bakeRow(row: Row, h: number, sd: number): void {
    const blur = blurPx(PHONE_BLUR_PCT);
    const m = Math.ceil(blur * 3) + 2;
    row.m = m;
    row.bakeW = row.loopW + 2 * m;
    row.bakeH = h + 2 * m;
    const src = makeCanvas(row.bakeW, row.bakeH, sd);
    const g = src.getContext("2d");
    if (!g) return;
    g.setTransform(sd, 0, 0, sd, 0, 0);
    let pos = 0;
    for (const it of row.items) {
      const x = m + pos;
      const top = m + h / 2 - MOB.h / 2;
      g.beginPath();
      g.moveTo(x + MOB.cut, top);
      g.lineTo(x + it.w, top);
      g.lineTo(x + it.w, top + MOB.h - MOB.cut);
      g.lineTo(x + it.w - MOB.cut, top + MOB.h);
      g.lineTo(x, top + MOB.h);
      g.lineTo(x, top + MOB.cut);
      g.closePath();
      g.fillStyle = it.featured ? pal.accentWash : pal.face;
      g.fill();
      g.strokeStyle = pal.edge;
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = it.featured ? pal.accentDeep : pal.accent;
      g.fillRect(x + MOB.padL, m + h / 2 - MOB.dot / 2, MOB.dot, MOB.dot);
      g.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
      g.textBaseline = "middle";
      g.fillStyle = it.featured ? pal.accentDeep : pal.ink;
      g.fillText(it.label, x + MOB.padL + MOB.dot + 8, m + h / 2 + 1);
      pos += it.w + MOB.gap;
    }
    let out = src;
    if (canBlur) {
      const blurred = makeCanvas(row.bakeW, row.bakeH, sd);
      const og = blurred.getContext("2d");
      if (og) {
        og.filter = `blur(${blur * sd}px)`;
        og.drawImage(src, 0, 0);
        out = blurred;
      }
    }
    row.url = smallUrl(out);
  }

  function makeRow(count: number, speed: number, h: number, sd: number): Row {
    const font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    const items = [];
    for (let i = 0; i < count; i++) {
      const label = nextLabel();
      items.push({ label, w: measure(label, font) + MOB.padL + MOB.dot + 8 + MOB.padR, featured: i % 4 === 0 });
    }
    const loopW = items.reduce((sum, it) => sum + it.w + MOB.gap, 0);
    const row: Row = { items, loopW, bakeW: 0, bakeH: 0, phase: Math.random() * loopW, speed, url: "", m: 0 };
    bakeRow(row, h, sd);
    return row;
  }

  function buildStrips(): void {
    strips = [];
    // strips hold crisp edges under the blur, so they use the real pixel density (up to 2x); they are small
    const sd = Math.min(2, window.devicePixelRatio || 1);
    const pairs: (HTMLElement | null)[] = [refs.topStrip, refs.bottomStrip];
    pairs.forEach((el, i) => {
      if (!el || !el.parentElement) return;
      el.replaceChildren();
      const w = el.parentElement.clientWidth;
      const h = el.parentElement.clientHeight;
      const row = makeRow(9, STRIP_SPEEDS[i], h, sd);
      // one element: the baked period repeats along x, wide enough to cover the strip for any phase
      const track = document.createElement("div");
      track.className = "scene-track";
      track.style.top = `${-row.m}px`;
      track.style.width = `${w + row.bakeW * 2}px`;
      track.style.height = `${row.bakeH}px`;
      track.style.backgroundImage = row.url;
      track.style.backgroundRepeat = "repeat-x";
      track.style.backgroundSize = `${row.bakeW}px ${row.bakeH}px`;
      el.append(track);
      strips.push({ track, row, w, h });
    });
  }

  function placeStrips(t: number): void {
    for (const s of strips) {
      const period = s.row.bakeW;
      const off = ((s.row.phase + s.row.speed * t) % period) - period; // always in (-period, 0]
      place(s.track, off, 0);
    }
  }

  /* ---- frame: transforms and opacities only ---- */
  function frame(now: number, dt: number): void {
    const t = now / 1000;
    placeField(t);
    if (compact) {
      placeStrips(t);
    } else {
      stepDesktopRail(now, dt);
    }
  }

  /* Reduced motion: the layers are placed once, still. Three labels sit at fixed places. */
  function stillFrame(): void {
    placeField(0);
    if (compact) {
      placeStrips(0);
      return;
    }
    if (!railLayer) return;
    for (const c of chips) removeChip(c);
    chips = [];
    for (let i = 0; i < Math.min(3, lanes.length); i++) {
      createChip(nextLabel(), i, 40 + i * 140, 0);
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

  /* ---- sizing (runs on start, resize, query change and font load only; never inside a frame) ---- */
  function size(): void {
    compact = mobileQuery.matches;
    reduce = reduceQuery.matches;
    pal = readPalette();
    const rect = refs.root.getBoundingClientRect();
    W = Math.max(1, Math.round(refs.root.clientWidth || rect.width));
    H = Math.max(1, Math.round(refs.root.clientHeight || rect.height));
    dpr = compact ? 1 : Math.min(1.5, window.devicePixelRatio || 1);
    cell = compact ? 13 : Math.max(10, Math.min(16, Math.round(W / 120)));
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
    lanes = [];

    // rebuild the layers inside the (empty) scene element
    refs.layer.replaceChildren();
    readProtect();
    buildField();
    if (fieldSharpLayer) refs.layer.append(fieldSharpLayer);
    if (fieldSoftLayer) refs.layer.append(fieldSoftLayer);
    clipField();
    railLayer = null;
    if (!compact) {
      railLayer = document.createElement("div");
      railLayer.className = "scene-layer";
      refs.layer.append(railLayer);
      buildDesktopLanes();
      refs.root.dataset.sceneRails = "desktop";
      refs.root.dataset.sceneLanes = String(lanes.length);
      refs.root.dataset.sceneBlur = `${REST_BLUR_PCT}/${NEAR_BLUR_PCT}`;
    } else {
      buildStrips();
      refs.root.dataset.sceneRails = "phone";
      refs.root.dataset.sceneLanes = String(strips.length);
      refs.root.dataset.sceneBlur = String(PHONE_BLUR_PCT);
    }
    refs.root.dataset.sceneGlyphs = FIELD_GLYPHS.join("");
    refs.root.dataset.sceneProtect = String(protect.length);
    refs.root.dataset.scene = reduce ? "still" : "animated";
    if (reduce) {
      stillFrame();
    } else {
      placeField(0);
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
      if (alive) redraw(); // labels and rows are baked again with the loaded font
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

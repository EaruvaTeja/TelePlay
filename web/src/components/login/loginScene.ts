/* Sign-in background scene (U1.3.8, owner decision O-17).
   The static CSS gradient (tokens.css --login-bg, DESIGN 3.2) stays underneath. The scene adds two light layers:
   1. An ASCII field made only of "#", "%" and "@", sparse and faint. It is one glyph tile, drawn once per size and
      then only shifted. Under the text and the PIN card it is replaced by a blurred copy of the same tile.
   2. A rail of event labels ("Login to watch", film names, and so on). Desktop: lanes behind the page. Phone: two
      thin ticker strips above and below the form. The rail is cut out of the protected areas, never drawn over them.
   Protected areas are the header, the hero block (headline, instruction, TV hint), the PIN card and the footer. They
   are read from the layout on size changes only; the text and the card are never restyled or moved by the scene.
   Cost is bounded: one requestAnimationFrame loop with a frame cap (24 fps desktop, 12 fps phone), no blur filter
   inside a frame, no layout reads inside a frame, text widths cached, and the loop stops when the screen is off
   screen, the tab is hidden, or the user asks for reduced motion (then one still frame is drawn). */

export interface LoginSceneRefs {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  topStrip: HTMLCanvasElement | null;
  bottomStrip: HTMLCanvasElement | null;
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
const SOFT_BLUR = "blur(2.5px)";
const SOFT_ALPHA = 0.7; // the blurred field inside protected blocks
const FRAME_MS_DESKTOP = 42; // 24 fps
const FRAME_MS_COMPACT = 83; // 12 fps
const FIELD_SPEED_X = 22; // px per second, as in v1
const CHIP_GAP_MS = 1000;
const STRIP_SPEEDS = [14, 10];
const MOB = { gap: 10, padL: 10, dot: 5, padR: 12, h: 28, font: 12, cut: 6 };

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

interface Chip {
  lane: number;
  y: number;
  x: number;
  w: number;
  label: string;
  speed: number;
}

interface Row {
  items: { label: string; w: number; featured: boolean }[];
  loopW: number;
  phase: number;
  speed: number;
  bake: HTMLCanvasElement | null;
}

interface Strip {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  row: Row;
  top: boolean;
}

function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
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

export function startLoginScene(refs: LoginSceneRefs): () => void {
  const ctx = refs.canvas.getContext("2d");
  if (!ctx) return () => undefined;
  const mobileQuery = matchMedia(COMPACT_QUERY);
  const reduceQuery = matchMedia("(prefers-reduced-motion: reduce)");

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
  let fieldTile: HTMLCanvasElement | null = null;
  let fieldSoft: HTMLCanvasElement | null = null; // blurred copy, baked once per size; null if canvas blur is unavailable
  let tileW = 0;
  let protect: Box[] = [];
  let protectPath: Path2D | null = null; // the protected boxes, for blurred field only
  let outsidePath: Path2D | null = null; // the screen with the protected boxes cut out, for field and rail
  let lanes: number[] = [];
  let chips: Chip[] = [];
  let chipH = 28;
  let chipCut = 7;
  let chipDot = 6;
  let chipPadL = 12;
  let chipGap = 9;
  let chipPadR = 14;
  let chipPx = 13;
  let strips: Strip[] = [];
  let deck: string[] = [];
  let lastLabel = "";
  let lastSpawn = 0;
  let raf = 0;
  let last = 0;
  let onScreen = true;
  let resizeTimer = 0;
  const widthCache = new Map<string, number>();

  function frameMs(): number {
    return compact ? FRAME_MS_COMPACT : FRAME_MS_DESKTOP;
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
    ctx!.font = font;
    const width = Math.ceil(ctx!.measureText(label).width);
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
    protectPath = new Path2D();
    outsidePath = new Path2D();
    outsidePath.rect(0, 0, W, H);
    for (const b of protect) {
      protectPath.rect(b.x, b.y, b.w, b.h);
      outsidePath.rect(b.x, b.y, b.w, b.h); // evenodd: a protected box is removed from the screen
    }
  }

  /* ---- ASCII field: one tile, one screen wide, "#%@" only ---- */
  function bakeField(): void {
    const cols = Math.max(1, Math.ceil(W / cell));
    tileW = cols * cell;
    const tile = document.createElement("canvas");
    tile.width = tileW;
    tile.height = H;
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
    fieldTile = tile;
    // blurred copy for the protected blocks, made once here and never inside a frame
    const soft = document.createElement("canvas");
    soft.width = tile.width;
    soft.height = tile.height;
    const sg = soft.getContext("2d");
    fieldSoft = null;
    if (sg && "filter" in sg) {
      sg.filter = SOFT_BLUR;
      sg.drawImage(tile, 0, 0);
      sg.filter = "none";
      fieldSoft = soft;
    }
  }

  function drawField(t: number): void {
    if (!fieldTile || !tileW) return;
    const off = (t * FIELD_SPEED_X) % tileW;
    // sharp field outside the protected blocks
    ctx!.save();
    if (outsidePath) ctx!.clip(outsidePath, "evenodd");
    ctx!.drawImage(fieldTile, off - tileW, 0);
    ctx!.drawImage(fieldTile, off, 0);
    ctx!.restore();
    // blurred field inside them; if the browser cannot blur, nothing is drawn there
    if (fieldSoft && protectPath) {
      ctx!.save();
      ctx!.clip(protectPath);
      ctx!.globalAlpha = SOFT_ALPHA;
      ctx!.drawImage(fieldSoft, off - tileW, 0);
      ctx!.drawImage(fieldSoft, off, 0);
      ctx!.restore();
    }
  }

  /* ---- desktop rail: lanes behind the page, cut out of the protected blocks ---- */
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
    chips = chips.filter((c) => lanes[c.lane] === c.y);
  }

  function drawChip(c: Chip): void {
    const { x, y, w, label } = c;
    const top = y - chipH / 2;
    ctx!.globalAlpha = 0.55;
    ctx!.fillStyle = pal.accent;
    ctx!.fillRect(x - 40, y - 1, 36, 2);
    ctx!.globalAlpha = 1;
    ctx!.beginPath();
    ctx!.moveTo(x + chipCut, top);
    ctx!.lineTo(x + w, top);
    ctx!.lineTo(x + w, top + chipH - chipCut);
    ctx!.lineTo(x + w - chipCut, top + chipH);
    ctx!.lineTo(x, top + chipH);
    ctx!.lineTo(x, top + chipCut);
    ctx!.closePath();
    ctx!.fillStyle = pal.face;
    ctx!.fill();
    ctx!.strokeStyle = pal.edge;
    ctx!.lineWidth = 1;
    ctx!.stroke();
    ctx!.fillStyle = pal.accent;
    ctx!.fillRect(x + chipPadL, y - chipDot / 2, chipDot, chipDot);
    ctx!.font = `500 ${chipPx}px "IBM Plex Sans", system-ui, sans-serif`;
    ctx!.textBaseline = "middle";
    ctx!.fillStyle = pal.ink;
    ctx!.fillText(label, x + chipPadL + chipDot + chipGap, y + 1);
    ctx!.textBaseline = "top";
  }

  function spawnChip(): void {
    if (!lanes.length) return;
    const label = nextLabel();
    const font = `500 ${chipPx}px "IBM Plex Sans", system-ui, sans-serif`;
    const w = measure(label, font) + chipPadL + chipDot + chipGap + chipPadR;
    const order = lanes.map((_, i) => i).sort(() => Math.random() - 0.5);
    for (const lane of order) {
      if (chips.some((c) => c.lane === lane && c.x < w + 48)) continue;
      chips.push({ lane, y: lanes[lane], x: -w - 8, w, label, speed: 44 + Math.random() * 36 });
      return;
    }
  }

  function drawDesktopRail(now: number, dt: number): void {
    chips = chips.filter((c) => c.x < W + 40);
    ctx!.save();
    if (outsidePath) ctx!.clip(outsidePath, "evenodd");
    for (const c of chips) {
      c.x += c.speed * dt;
      drawChip(c);
    }
    ctx!.restore();
    if (now - lastSpawn > CHIP_GAP_MS + Math.random() * CHIP_GAP_MS) {
      spawnChip();
      lastSpawn = now;
    }
  }

  /* ---- phone strips: one baked ticker row per strip ---- */
  function bakeRow(row: Row, h: number, sx: number): void {
    const c = document.createElement("canvas");
    c.width = Math.ceil(row.loopW * sx);
    c.height = Math.ceil(h * sx);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(sx, 0, 0, sx, 0, 0);
    g.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    let pos = 0;
    for (const it of row.items) {
      const x = pos;
      const top = h / 2 - MOB.h / 2;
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
      g.fillRect(x + MOB.padL, h / 2 - MOB.dot / 2, MOB.dot, MOB.dot);
      g.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
      g.textBaseline = "middle";
      g.fillStyle = it.featured ? pal.accentDeep : pal.ink;
      g.fillText(it.label, x + MOB.padL + MOB.dot + 8, h / 2 + 1);
      pos += it.w + MOB.gap;
    }
    row.bake = c;
  }

  function makeRow(count: number, speed: number, h: number, sx: number): Row {
    const font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    const items = [];
    for (let i = 0; i < count; i++) {
      const label = nextLabel();
      items.push({ label, w: measure(label, font) + MOB.padL + MOB.dot + 8 + MOB.padR, featured: i % 4 === 0 });
    }
    const loopW = items.reduce((sum, it) => sum + it.w + MOB.gap, 0);
    const row: Row = { items, loopW, phase: Math.random() * loopW, speed, bake: null };
    bakeRow(row, h, sx);
    return row;
  }

  function sizeStrips(): void {
    strips = [];
    // strips hold crisp text, so they use the real pixel density (up to 2x); they are small, so this is cheap
    const sd = Math.min(2, window.devicePixelRatio || 1);
    const pairs: [HTMLCanvasElement | null, boolean][] = [[refs.topStrip, true], [refs.bottomStrip, false]];
    pairs.forEach(([canvas, top], i) => {
      if (!canvas || !canvas.parentElement) return;
      const w = canvas.parentElement.clientWidth;
      const h = canvas.parentElement.clientHeight;
      canvas.width = Math.round(w * sd);
      canvas.height = Math.round(h * sd);
      const g = canvas.getContext("2d");
      if (!g) return;
      g.setTransform(sd, 0, 0, sd, 0, 0);
      const row = makeRow(9, STRIP_SPEEDS[i], h, sd);
      strips.push({ canvas, ctx: g, w, h, row, top });
    });
  }

  function drawStrips(t: number): void {
    for (const s of strips) {
      const g = s.ctx;
      g.clearRect(0, 0, s.w, s.h);
      g.fillStyle = pal.paper;
      g.fillRect(0, 0, s.w, s.h);
      g.strokeStyle = pal.edge;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, 0.5);
      g.lineTo(s.w, 0.5);
      g.moveTo(0, s.h - 0.5);
      g.lineTo(s.w, s.h - 0.5);
      g.stroke();
      if (s.top) {
        g.strokeStyle = pal.accent;
        g.globalAlpha = 0.5;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(Math.round(s.w / 2) + 0.5, 8);
        g.lineTo(Math.round(s.w / 2) + 0.5, s.h - 8);
        g.stroke();
        g.globalAlpha = 1;
      }
      const row = s.row;
      if (!row.bake) continue;
      const off = (row.phase + row.speed * t) % row.loopW;
      for (let x = off - row.loopW; x < s.w; x += row.loopW) {
        g.drawImage(row.bake, x, 0, row.loopW, s.h);
      }
    }
  }

  /* ---- drawing ---- */
  function drawFrame(now: number, dt: number): void {
    const t = now / 1000;
    if (compact) {
      ctx!.clearRect(0, 0, W, H);
      drawField(t);
      drawStrips(t);
      return;
    }
    ctx!.clearRect(0, 0, W, H);
    drawField(t);
    drawDesktopRail(now, dt);
  }

  /* Reduced motion: one still frame with three chips at fixed positions. */
  function drawStill(): void {
    chips = [];
    for (let i = 0; i < Math.min(3, lanes.length); i++) {
      const label = nextLabel();
      const font = `500 ${chipPx}px "IBM Plex Sans", system-ui, sans-serif`;
      const w = measure(label, font) + chipPadL + chipDot + chipGap + chipPadR;
      chips.push({ lane: i, y: lanes[i], x: 40 + i * 140, w, label, speed: 0 });
    }
    ctx!.clearRect(0, 0, W, H);
    drawField(0);
    if (compact) {
      drawStrips(0);
    } else {
      ctx!.save();
      if (outsidePath) ctx!.clip(outsidePath, "evenodd");
      for (const c of chips) drawChip(c);
      ctx!.restore();
    }
  }

  /* ---- sizing (runs on start, resize and font load only; never inside a frame) ---- */
  function size(): void {
    compact = mobileQuery.matches;
    reduce = reduceQuery.matches;
    pal = readPalette();
    const rect = refs.root.getBoundingClientRect();
    W = Math.max(1, Math.round(refs.root.clientWidth || rect.width));
    H = Math.max(1, Math.round(refs.root.clientHeight || rect.height));
    dpr = compact ? 1 : Math.min(1.5, window.devicePixelRatio || 1);
    refs.canvas.width = Math.round(W * dpr);
    refs.canvas.height = Math.round(H * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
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
    readProtect();
    bakeField();
    if (compact) {
      lanes = [];
      chips = [];
      sizeStrips();
      refs.root.dataset.sceneRails = "phone";
      refs.root.dataset.sceneLanes = String(strips.length);
    } else {
      strips = [];
      buildDesktopLanes();
      refs.root.dataset.sceneRails = "desktop";
      refs.root.dataset.sceneLanes = String(lanes.length);
    }
    refs.root.dataset.sceneGlyphs = FIELD_GLYPHS.join("");
    refs.root.dataset.sceneProtect = String(protect.length);
    refs.root.dataset.scene = reduce ? "still" : "animated";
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
      drawFrame(now, dt);
    }
    raf = requestAnimationFrame(loop);
  }

  function kick(): void {
    if (running() && !raf) {
      last = 0;
      raf = requestAnimationFrame(loop);
    }
  }

  function redraw(): void {
    size();
    if (reduce) {
      drawStill();
    } else {
      kick();
    }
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
      if (alive) {
        widthCache.clear();
        redraw();
      }
    });
  }

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    window.clearTimeout(resizeTimer);
    offs.forEach((off) => off());
    delete refs.root.dataset.scene;
    delete refs.root.dataset.sceneRails;
    delete refs.root.dataset.sceneLanes;
    delete refs.root.dataset.sceneGlyphs;
    delete refs.root.dataset.sceneProtect;
  };
}

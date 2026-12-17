// Background scene for the sign-in screen (E2.3.1).
// JavaScript on purpose (see loginScene.d.ts): ported from design/hearth-login-v10_2_1.html ("background scene" section). The drawing code is
// unchanged; only its DOM lookups are bound to React refs, and every listener and observer is
// collected so the returned cleanup removes them. Reduced motion draws one still frame (E2.3.2).
export function startLoginScene(refs) {
  const offs = [];
  const listen = (t, e, f) => { t.addEventListener(e, f); offs.push(() => t.removeEventListener(e, f)); };
  let alive = true;
/* ---- background scene ----
     1. Two scrolling character layers, pre-drawn once per resize and then only shifted.
     2. Event chips with Telugu cinema and family-viewing copy. Each chip is sized from
        its measured text, and a lane only takes a new chip when the last one has cleared it.
     3. A pulse ring from the panel on desktop only.
     On phones and tablets the scene draws inside the band element and nowhere else. */
  const canvas = refs.scene, ctx = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  const tints = ["--color-glyph-1", "--color-glyph-2", "--color-glyph-3", "--color-glyph-4"].map(token);
  const densest = token("--color-accent-deep");
  const laneColor = token("--color-rule-2");
  const accent = token("--color-accent");
  const chipInk = token("--color-ink-2");
  const chipFace = token("--color-key-face");
  const chipEdge = token("--color-rule-2");
  const accentWash = token("--color-accent-wash");
  const accentDeep = token("--color-accent-deep");
  const paperColor = token("--color-paper");
  const ramp = [".", ":", "-", "=", "+", "*"];
  const chipCopy = [
    "Prabhas films", "Allu Arjun films", "Jr NTR films", "Mahesh Babu films", "Ram Charan films", "Nani films",
    "Chiranjeevi films", "Pawan Kalyan films", "Ravi Teja films", "Vijay Deverakonda films", "Nagarjuna films", "Venkatesh films",
    "Samantha films", "Rashmika films", "Pooja Hegde films", "Anushka Shetty films", "Sai Pallavi films", "Keerthy Suresh films", "Tamannaah films",
    "Top IMDb rated", "Telugu blockbusters", "Telugu heroines", "Latest releases", "New movies added", "Watch latest movies",
    "Movies list updated", "Login to watch", "Enter PIN to watch", "Family movie night", "Continue watching", "Added to your list",
    "Now streaming", "Pick a movie", "Family picks", "Watch on TV", "Subtitles ready", "Trending this week", "Weekend watchlist",
    "Top rated this year", "Hindi dubbed",
  ];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hash = (x, y) => { let n = (x * 374761393 + y * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967295; };

  let W = 0, H = 0, compact = false, CW = 12, CH = 24, CHIP_PX = 13;
  let layerA = null, layerB = null, tileW = 0;
  let lanes = [], chipList = [], ring = { x: 0, y: 0 }, chipClip = null, textZones = [];
  let mobBuiltW = 0, mobStrips = [], stripRows = [], DPR = 1;
  let visible = true, raf = 0, last = 0, lastSpawn = 0, frameMs = 33;
  let resizeTimer = 0;

  function scheduleSize() {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (!alive) return;
      size();
      if (reduce) staticScene();
    }, 150);
  }

  function size() {
    compact = window.innerWidth < 960;
    const host = compact ? refs.page : refs.root;
    const box = compact ? { width: host.clientWidth, height: host.offsetHeight } : { width: window.innerWidth, height: window.innerHeight };
    W = Math.round(box.width); H = Math.round(box.height);
    canvas.style.height = compact ? H + "px" : "";
    const dpr = compact ? 1 : Math.min(2, window.devicePixelRatio || 1);
    DPR = dpr;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    CW = compact ? 13 : Math.max(10, Math.min(16, Math.round(W / 120)));
    CH = Math.round(CW * 2);
    CHIP_PX = compact ? 12 : Math.max(13, Math.min(22, Math.round(W / 110)));
    const k = CHIP_PX / 13;
    CHIP_H = Math.round(28 * k); CUT = Math.round(7 * k); DOT = Math.round(6 * k);
    PAD_L = Math.round(12 * k); GAP = Math.round(9 * k); PAD_R = Math.round(14 * k);
    frameMs = compact ? 100 : 40;

    tileW = Math.ceil((W * 2) / CW) * CW;
    layerA = drawLayer(tileW, H, false);
    layerB = drawLayer(tileW, H, true);

    lanes = [];
    if (compact) {
      for (let y = CH * 2; y < H - CH; y += CH * 2.6) lanes.push(Math.round(y));
    } else {
      textZones = [".hero h1", ".instructions"].map((sel) => {
        const r = refs.root.querySelector(sel).getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      });
      // Randomly offset several desktop lanes; the hero is intentionally crossed and softened.
      const pad = 10, half = CHIP_H / 2 + pad + 4;
      const blocks = [".top", ".panel", ".foot"].map((sel) => refs.root.querySelector(sel).getBoundingClientRect());
      const laneStep = Math.max(56, CH * 3.5);
      let lastY = -Infinity;
      for (let y = CH * 3; y < H - half; y += laneStep) {
        const laneY = Math.round(y + (hash(Math.round(y / CH), Math.floor(W)) - 0.5) * CH * 1.5);
        if (laneY - lastY < CH * 3) continue;
        const top = laneY - half, bot = laneY + half;
        const ok = blocks.every((r, i) => {
          const rt = r.top - pad, rb = r.bottom + pad;
          if (bot <= rt || top >= rb) return true;
          return i === 1 && top >= rt && bot <= rb;
        });
        if (ok) { lanes.push(laneY); lastY = laneY; }
      }
      const panel = refs.root.querySelector(".panel").getBoundingClientRect();
      ring = { x: panel.left + panel.width / 2, y: panel.top + panel.height / 2 };
    }
    // desktop: chips pass behind the text blocks, so they are clipped out of the header,
    // headline and hint, panel and footer
    if (compact) buildMobile();
    chipClip = null;
    if (!compact) {
      const pad = 10;
      chipClip = new Path2D();
      chipClip.rect(0, 0, W, H);
      for (const sel of [".top", ".panel", ".foot"]) {
        const r = refs.root.querySelector(sel).getBoundingClientRect();
        chipClip.rect(r.left - pad, r.top - pad, r.width + pad * 2, r.height + pad * 2);
      }
    }
    if (compact) textZones = [];
    chipList = chipList.filter((c) => lanes[c.lane] === c.y);
  }

  /* One character layer: hashed glyphs at a fixed tint. The sparse layer is the rarer, denser one. */
  function drawLayer(w, h, sparse) {
    const c = document.createElement("canvas");
    const d = Math.min(compact ? 1.5 : 2, window.devicePixelRatio || 1);
    c.width = Math.round(w * d); c.height = Math.round(h * d);
    const g = c.getContext("2d");
    g.setTransform(d, 0, 0, d, 0, 0);
    g.font = `500 ${CH - 6}px "JetBrains Mono", ui-monospace, monospace`;
    g.textBaseline = "top";
    const cols = Math.ceil(w / CW), rows = Math.ceil(h / CH);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const v = hash(x + (sparse ? 977 : 0), y);
        // TV and desktop get a lighter field than phones: fewer glyphs, same tonal range
        const skip = sparse ? (compact ? 0.82 : 0.9) : (compact ? 0.35 : 0.55);
        if (v < skip) continue;
        const idx = Math.floor(hash(y, x + (sparse ? 311 : 0)) * ramp.length);
        g.globalAlpha = sparse ? 0.7 : 0.25 + 0.45 * ((v - skip) / (1 - skip));
        g.fillStyle = sparse ? densest : tints[Math.floor(v * 4) % 4];
        g.fillText(ramp[idx], x * CW, y * CH);
      }
    }
    return c;
  }

  function drawField(t) {
    const offA = (t * 22) % tileW;
    const offB = (t * 14) % tileW;
    // phones draw one field layer (cheaper); desktop keeps both layers
    const layers = compact ? [[layerA, offA]] : [[layerA, offA], [layerB, offB]];
    for (const [layer, off] of layers) {
      ctx.drawImage(layer, off - tileW, 0, tileW, H);
      ctx.drawImage(layer, off, 0, tileW, H);
    }
  }

  function drawLanes() {
    ctx.strokeStyle = laneColor;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1;
    for (const y of lanes) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /* Chip width comes from the real measured text, so the label always fits its face. */
  let CHIP_H = 28, CUT = 7, DOT = 6, PAD_L = 12, GAP = 9, PAD_R = 14;
  function measureChip(label) {
    ctx.font = `500 ${CHIP_PX}px "IBM Plex Sans", system-ui, sans-serif`;
    return Math.ceil(ctx.measureText(label).width) + PAD_L + DOT + GAP + PAD_R;
  }

  function overlapWeight(x, width, y, height, zone) {
    const overlapX = Math.max(0, Math.min(x + width, zone.right) - Math.max(x, zone.left));
    const overlapY = Math.max(0, Math.min(y + height / 2, zone.bottom) - Math.max(y - height / 2, zone.top));
    const weightX = overlapX / Math.max(1, Math.min(width, zone.right - zone.left));
    const weightY = overlapY / Math.max(1, Math.min(height, zone.bottom - zone.top));
    return Math.min(1, weightX * weightY);
  }

  function chipSoftness(c, x, width) {
    let softness = 0;
    for (const zone of textZones) {
      softness = Math.max(softness, overlapWeight(x, width, c.y, CHIP_H, zone));
    }
    return softness;
  }

  function drawChip(c, softness = 0) {
    const { x, y, w, label } = c;
    const top = y - CHIP_H / 2;
    const shapeAlpha = 1 - softness * 0.55;
    // trailing accent line behind the chip
    ctx.globalAlpha = 0.55 * shapeAlpha;
    ctx.fillStyle = accent;
    ctx.fillRect(x - 40, y - 1, 36, 2);
    ctx.globalAlpha = 1;
    // body: cut on two opposite corners
    ctx.beginPath();
    ctx.moveTo(x + CUT, top);
    ctx.lineTo(x + w, top);
    ctx.lineTo(x + w, top + CHIP_H - CUT);
    ctx.lineTo(x + w - CUT, top + CHIP_H);
    ctx.lineTo(x, top + CHIP_H);
    ctx.lineTo(x, top + CUT);
    ctx.closePath();
    ctx.globalAlpha = shapeAlpha;
    ctx.fillStyle = chipFace;
    ctx.fill();
    ctx.strokeStyle = chipEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    // accent dot, then the label, all inside the body
    ctx.fillStyle = accent;
    ctx.fillRect(x + PAD_L, y - DOT / 2, DOT, DOT);
    ctx.font = `500 ${CHIP_PX}px "IBM Plex Sans", system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = chipInk;
    const labelX = x + PAD_L + DOT + GAP;
    const labelWidth = Math.max(1, w - PAD_L - DOT - GAP - PAD_R);
    const textSoftness = chipSoftness(c, labelX, labelWidth);
    ctx.globalAlpha = 1 - textSoftness * 0.4;
    if (textSoftness > 0) ctx.filter = `blur(${(textSoftness * 1.6).toFixed(2)}px)`;
    ctx.fillText(label, labelX, y + 1);
    if (textSoftness > 0) ctx.filter = "none";
    ctx.globalAlpha = 1;
    ctx.textBaseline = "top";
  }

  let deck = [], lastLabel = "";
  function nextLabel() {
    if (!deck.length) {
      deck = chipCopy.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (deck.length > 1 && deck[deck.length - 1] === lastLabel) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
    }
    lastLabel = deck.pop();
    return lastLabel;
  }

  /* A lane takes a new chip only when every chip already in it has moved clear of the entry edge. */
  function spawnChip() {
    if (!lanes.length) return;
    const label = nextLabel();
    const w = measureChip(label);
    const order = lanes.map((_, i) => i).sort(() => Math.random() - 0.5);
    for (const lane of order) {
      const busy = chipList.some((c) => c.lane === lane && c.x < w + 48);
      if (busy) continue;
      chipList.push({ lane, y: lanes[lane], x: -w - 8, w, label, speed: (compact ? 34 : 44) + Math.random() * 36 });
      return;
    }
  }

  function drawChips(now, dt) {
    chipList = chipList.filter((c) => c.x < W + 40);
    ctx.save();
    if (chipClip) ctx.clip(chipClip, "evenodd");
    for (const c of chipList) {
      c.x += c.speed * dt;
      drawChip(c, chipSoftness(c, c.x, c.w));
    }
    ctx.restore();
    const gap = compact ? 1500 : 1000;
    if (now - lastSpawn > gap + Math.random() * gap) { spawnChip(); lastSpawn = now; }
  }

  function drawRing(t) {
    const period = 7;
    const phase = (t % period) / period;
    const r = 60 + phase * Math.max(W, H) * 0.42;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = (1 - phase) * 0.2;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* ---- phone: the scene fills the whole page behind the content ----
     Two thin strips (under the header and above the footer) carry crisp ticker rows.
     Everything else is a faint field and ticker rows under a light paper veil, so the
     code panel and the text stay easy to read. Every frame is computed from time t. */
  const MOB = { gap: 10, padL: 10, dot: 5, padR: 12, h: 28, font: 12 };
  function measureMobile(label) {
    ctx.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    return Math.ceil(ctx.measureText(label).width) + MOB.padL + MOB.dot + 8 + MOB.padR;
  }
  function makeRow(n, y, speed) {
    const items = [];
    for (let i = 0; i < n; i++) {
      const label = nextLabel();
      items.push({ label, w: measureMobile(label), featured: i % 4 === 0 });
    }
    const loopW = items.reduce((sum, it) => sum + it.w + MOB.gap, 0);
    return { y, speed, phase: Math.random() * loopW, items, loopW };
  }
  const stripCvs = [refs.cvTop, refs.cvBottom];
  /* each strip is its own sharp canvas, sized to its element */
  function sizeStrips() {
    mobStrips = stripCvs.map((cv, i) => {
      const el = cv.parentElement;
      const w = el.clientWidth, h = el.clientHeight;
      cv.width = Math.round(w * DPR);
      cv.height = Math.round(h * DPR);
      const g = cv.getContext("2d");
      g.setTransform(DPR, 0, 0, DPR, 0, 0);
      return { g, w, h, row: stripRows[i], top: i === 0 };
    });
  }
  function buildMobile() {
    if (W !== mobBuiltW || !mobRows.length) {
      mobBuiltW = W;
      const count = Math.max(5, Math.floor(H / 92));
      const spacing = (H - 72) / (count - 1);
      mobRows = [];
      for (let r = 0; r < count; r++) {
        const jitter = (hash(r, Math.round(W) + 791) - 0.5) * spacing * 0.5;
        const speed = 8 + hash(r + 31, Math.round(W)) * 8;
        mobRows.push(makeRow(8, 36 + spacing * r + jitter, speed));
      }
      stripRows = [makeRow(9, 0, 14 + Math.random() * 4), makeRow(9, 0, 10 + Math.random() * 5)];
      mobRows.forEach((r) => bakeRow(r, 36));
      stripRows.forEach((r) => bakeRow(r, 52));
    }
    sizeStrips();
  }
  let mobRows = [];
  function drawMobileChip(it, x, cy, g = ctx) {
    const h = MOB.h, top = cy - h / 2, cut = 6;
    const w = it.w;
    g.beginPath();
    g.moveTo(x + cut, top);
    g.lineTo(x + w, top);
    g.lineTo(x + w, top + h - cut);
    g.lineTo(x + w - cut, top + h);
    g.lineTo(x, top + h);
    g.lineTo(x, top + cut);
    g.closePath();
    g.fillStyle = it.featured ? accentWash : chipFace;
    g.fill();
    g.strokeStyle = chipEdge;
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = it.featured ? accentDeep : accent;
    g.fillRect(x + MOB.padL, cy - MOB.dot / 2, MOB.dot, MOB.dot);
    g.font = `500 ${MOB.font}px "IBM Plex Sans", system-ui, sans-serif`;
    g.textBaseline = "middle";
    g.fillStyle = it.featured ? accentDeep : chipInk;
    g.fillText(it.label, x + MOB.padL + MOB.dot + 8, cy + 1);
    g.textBaseline = "top";
  }
  /* A row is baked once into an image (one loop wide), so each frame only shifts images. */
  function bakeRow(row, h) {
    const c = document.createElement("canvas");
    c.width = Math.ceil(row.loopW * DPR);
    c.height = Math.ceil(h * DPR);
    const g = c.getContext("2d");
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    let pos = 0;
    for (const it of row.items) {
      drawMobileChip(it, pos, h / 2, g);
      pos += it.w + MOB.gap;
    }
    row.bmp = c;
    row.bh = h;
  }
  function drawRow(row, t, g = ctx, w = W) {
    const off = (row.phase + row.speed * t) % row.loopW;
    const y = row.y - row.bh / 2;
    for (let x = off - row.loopW; x < w; x += row.loopW) g.drawImage(row.bmp, x, y, row.loopW, row.bh);
  }
  function drawMobile(t) {
    ctx.clearRect(0, 0, W, H); // each frame is drawn fresh; without this the faint layers would build up
    // the faint field and background rows across the whole page, drawn at a low opacity
    // so the text and the code panel stay easy to read (no full-page veil fill per frame)
    ctx.globalAlpha = 0.32;
    drawField(t);
    ctx.globalAlpha = 0.12;
    for (const row of mobRows) drawRow(row, t);
    ctx.globalAlpha = 1;
  }
  function drawStrips(t) {
    mobStrips.forEach((s) => {
      const g = s.g, w = s.w, h = s.h;
      g.clearRect(0, 0, w, h);
      g.fillStyle = paperColor;
      g.fillRect(0, 0, w, h);
      g.strokeStyle = laneColor;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, 0.5); g.lineTo(w, 0.5);
      g.moveTo(0, h - 0.5); g.lineTo(w, h - 0.5);
      g.stroke();
      if (s.top) {
        // the "now" marker on the top strip, drawn under its chips
        g.strokeStyle = accent;
        g.globalAlpha = 0.5;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(Math.round(w / 2) + 0.5, 8);
        g.lineTo(Math.round(w / 2) + 0.5, h - 8);
        g.stroke();
        g.globalAlpha = 1;
      }
      s.row.y = h / 2;
      drawRow(s.row, t, g, w);
    });
  }

  function frame(t, now, dt) {
    if (compact) { drawMobile(t); drawStrips(t); return; }
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    drawField(t);
    drawLanes();
    drawChips(now, dt);
    drawRing(t);
  }

  function loop(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    if (now - last >= frameMs) { last = now; frame(now / 1000, now, dt); }
    raf = requestAnimationFrame(loop);
  }

  function staticScene() {
    chipList = [];
    for (let i = 0; i < Math.min(3, lanes.length); i++) {
      const label = nextLabel();
      const w = measureChip(label);
      chipList.push({ lane: i, y: lanes[i], x: 40 + i * 140, w, label, speed: 0 });
    }
    frame(2.4, 0, 0);
  }

  size();
  if (reduce) {
    staticScene();
  } else {
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible && !raf) raf = requestAnimationFrame(loop);
    });
    io.observe(canvas);
    offs.push(() => io.disconnect());
    listen(document, "visibilitychange", () => { if (!document.hidden && !raf) raf = requestAnimationFrame(loop); });
    raf = requestAnimationFrame(loop);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (!alive) return; chipList = []; mobBuiltW = 0; size(); if (reduce) staticScene(); });
  }
  listen(window, "resize", scheduleSize);
  if (typeof ResizeObserver !== "undefined") {
    let observerInitialized = false;
    const onObservedResize = () => {
      if (!observerInitialized) {
        observerInitialized = true;
        return;
      }
      scheduleSize();
    };
    const observer = new ResizeObserver(onObservedResize);
    for (const element of refs.root.querySelectorAll(".hero, .panel")) observer.observe(element);
    offs.push(() => observer.disconnect());
  }

  
  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    clearTimeout(resizeTimer);
    offs.forEach((f) => f());
  };
}

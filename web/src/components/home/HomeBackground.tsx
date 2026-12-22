import { useEffect, useRef } from "react";
import "./homeBackground.css";

/*
 * Home background (design `.bg`), drawn on one small canvas instead of three full-screen
 * animated gradient layers. The old layers were large and sat under the sticky header's
 * backdrop blur, so every frame forced the browser to repaint that blur. The canvas is drawn at
 * half resolution (the gradients are very soft, so this is not visible), about 20 times a second,
 * and pauses while the tab is hidden. The dot grid (.bg::before) and grain (.bg::after) stay in CSS.
 *
 * Geometry and timing mirror the old CSS blobs (see home.css `.hb-home .bg i` / `hb-bg-float-*`):
 * each blob is a radial gradient whose box is centred on a base point, drifting and scaling
 * with an ease-in-out alternate cycle. Under reduced motion one still frame is drawn at rest.
 */

const RENDER_SCALE = 0.5;
const FRAME_MS = 50;

type Rgba = [number, number, number, number];

const parseRgba = (raw: string): Rgba | null => {
  const m = raw.match(
    /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/,
  );
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) {
    a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  }
  return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]), a];
};

/** Ease-in-out "alternate" position for a cycle of `halfSeconds` (0 → 1 → 0). */
const alternate = (ms: number, halfSeconds: number): number => {
  const phase = (ms / 1000 / halfSeconds) % 2;
  const p = phase > 1 ? 2 - phase : phase;
  return 0.5 - 0.5 * Math.cos(Math.PI * p);
};

interface Blob {
  varName: "--bg-a" | "--bg-b" | "--bg-c";
  /** Base centre, as a fraction of the viewport and in vmax units. */
  base: (w: number, h: number, vmax: number) => [number, number];
  radius: number; // vmax
  halfSeconds: number; // alternate half-cycle (the CSS animation duration)
  /** Drift in vmax at the far end of the cycle. */
  drift: [number, number];
  /** Scale at the start and end of the cycle (CSS keyframes). */
  scale: [number, number];
  alpha: number;
}

const BLOBS: Blob[] = [
  {
    varName: "--bg-a",
    base: (_w, _h, v) => [9 * v, 3 * v],
    radius: 37,
    halfSeconds: 34,
    drift: [7, 5],
    scale: [1, 1.12],
    alpha: 1,
  },
  {
    varName: "--bg-b",
    base: (w, h, v) => [w - 7 * v, h - 1 * v],
    radius: 33,
    halfSeconds: 42,
    drift: [-6, -4],
    scale: [1, 1.08],
    alpha: 1,
  },
  {
    varName: "--bg-c",
    base: (w, h, v) => [w * 0.38 + 24 * v, h * 0.3 + 24 * v],
    radius: 24,
    halfSeconds: 50,
    drift: [-8, 4],
    scale: [0.9, 1.16],
    alpha: 0.75,
  },
];

const drawFrame = (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  ms: number,
  reduced: boolean,
) => {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const pxW = Math.round(w * RENDER_SCALE);
  const pxH = Math.round(h * RENDER_SCALE);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  const vmax = Math.max(w, h) / 100;
  const styles = getComputedStyle(canvas);

  ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
  ctx.clearRect(0, 0, w, h);

  for (const blob of BLOBS) {
    const rgba = parseRgba(styles.getPropertyValue(blob.varName).trim());
    if (!rgba) continue;
    const [r, g, b, a0] = rgba;

    const e = reduced ? 0 : alternate(ms, blob.halfSeconds);
    const [bx, by] = blob.base(w, h, vmax);
    const cx = bx + e * blob.drift[0] * vmax;
    const cy = by + e * blob.drift[1] * vmax;
    const scale = reduced ? 1 : blob.scale[0] + (blob.scale[1] - blob.scale[0]) * e;
    const radius = blob.radius * vmax * scale;

    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    const alpha = a0 * blob.alpha;
    grad.addColorStop(0, `rgba(${r},${g},${b},${alpha})`);
    grad.addColorStop(0.72, `rgba(${r},${g},${b},0)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
};

export function HomeBackground() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let raf = 0;
    let last = -Infinity;

    // Colours come from the theme (data-theme on the root) and the size from layout, and both can
    // change after the first paint, so a still frame is redrawn when either does.
    const repaint = () => drawFrame(canvas, ctx, 0, true);
    const resizeObserver = new ResizeObserver(repaint);
    resizeObserver.observe(canvas);
    const themeObserver = new MutationObserver(repaint);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });

    if (reduced) {
      repaint();
      return () => {
        resizeObserver.disconnect();
        themeObserver.disconnect();
      };
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS) return;
      last = now;
      drawFrame(canvas, ctx, now - start, false);
    };
    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(loop);
    };

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      themeObserver.disconnect();
    };
  }, []);

  return (
    <div className="bg" aria-hidden="true">
      <canvas ref={ref} className="bg-canvas" />
    </div>
  );
}

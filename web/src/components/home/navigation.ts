// Spatial arrow-key navigation for the home screen (E3.5.1), ported from the rules in
// design/hearth-home-v6.html (moveFocus). Arrows move to the nearest element in the pressed
// direction. Left and right stay in a row. Down from the continue row goes to the first card of
// the library. A card's Delete button is reached with Tab, not with the arrows.

export const FOCUSABLE = "a[href], button:not([disabled]), input, [data-hb-focus]";

/** Visible focus targets under root, in document order (the design's focusables()). */
export function focusables(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest("[hidden]") && el.getClientRects().length > 0,
  );
}

/** Moves focus one step in dir (ArrowUp, ArrowDown, ArrowLeft or ArrowRight). Returns the element focused. */
export function moveFocus(dir: string, root: ParentNode = document): HTMLElement | null {
  const list = focusables(root);
  if (!list.length) return null;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !list.includes(cur)) {
    list[0].focus();
    return list[0];
  }
  if (dir === "ArrowDown" && cur.closest("#contRail")) {
    const first = document.querySelector<HTMLElement>("#allGrid [data-hb-focus]:not([data-hb-delete])");
    if (first) {
      first.focus();
      first.scrollIntoView({ block: "nearest", inline: "nearest" });
      return first;
    }
  }
  const c = cur.getBoundingClientRect();
  const cx = c.left + c.width / 2;
  const cy = c.top + c.height / 2;
  const curIsDelete = cur.hasAttribute("data-hb-delete");
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    if (el.hasAttribute("data-hb-delete") && !curIsDelete) continue;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    if ((dir === "ArrowLeft" || dir === "ArrowRight") && Math.abs(dy) > (c.height + r.height) / 2) continue;
    let primary: number;
    let secondary: number;
    if (dir === "ArrowRight") {
      if (dx <= 4) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === "ArrowLeft") {
      if (dx >= -4) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === "ArrowDown") {
      if (dy <= 4) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      if (dy >= -4) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }
    const score = primary + secondary * 2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (best) {
    best.focus();
    best.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  return best;
}

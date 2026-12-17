import { useEffect, useState } from "react";
import "./loaders.css";

/* W5.4.2: the centre loader for site open, the first library load and sign-in transitions
   (design: centre loader). Transparent: no card, no dimming. While open it captures pointer
   input, so a double tap cannot submit twice or reach controls mid-transition.
   Tones: load (meter), error (alert), ok (tick). The lower bar shows only with `progress`.
   Text changes fade over 180 ms. aria-busy is true while it is a load. */

export type CentreTone = "load" | "error" | "ok";

export function CentreLoader({
  open,
  title,
  sub = "",
  tone = "load",
  progress = false,
}: {
  open: boolean;
  title: string;
  sub?: string;
  tone?: CentreTone;
  progress?: boolean;
}) {
  const [shown, setShown] = useState({ title, sub });
  const [swapping, setSwapping] = useState(false);

  /* Text swap: fade out, replace, fade in (design centerPaint, 180 ms). */
  useEffect(() => {
    if (shown.title === title && shown.sub === sub) return;
    setSwapping(true);
    const t = window.setTimeout(() => {
      setShown({ title, sub });
      setSwapping(false);
    }, 180);
    return () => window.clearTimeout(t);
  }, [title, sub, shown]);

  const cls = ["cload", open && "open", progress && "has-bar"].filter(Boolean).join(" ");

  return (
    <div
      className={cls}
      data-tone={tone}
      role="status"
      aria-live="polite"
      aria-busy={open && tone === "load"}
      aria-hidden={!open}
    >
      <div className="cl-stage" aria-hidden="true">
        <div className="cl-meter">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <span className="cl-icon err">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
            <path d="M12 9v4m0 4h.01" />
          </svg>
        </span>
        <span className="cl-icon ok">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="m5 12.5 4.5 4.5L19 7.5" />
          </svg>
        </span>
      </div>
      <p className={`cl-title${swapping ? " swap" : ""}`}>{shown.title}</p>
      {shown.sub ? <p className={`cl-sub${swapping ? " swap" : ""}`}>{shown.sub}</p> : null}
      <div className="cl-bar" aria-hidden="true">
        <i />
      </div>
    </div>
  );
}

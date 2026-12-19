import { useEffect, useRef, useState, type CSSProperties } from "react";
import "./loaders.css";

/* W5.4.1: the corner loader for in-app refreshes (design: "signal" loader).
   Timings from the design's loaderStart / loaderFinish:
   - nothing shows for the first 180 ms of a load;
   - then a small pill under the header with the first message and a top line;
   - messages rotate every 1.4 s; the progress bar appears after 1.6 s;
   - finishing shows a tick, keeps the pill for at least 520 ms, then fades out (560 + 460 ms).
   It never blocks pointer input, so the page stays usable while it runs. */

export const CORNER_SHOW_MS = 180;
export const CORNER_LONG_MS = 1600;
export const CORNER_MSG_MS = 1400;
export const CORNER_MIN_MS = 520;
const DONE_MS = 560;
const FADE_MS = 460;

type Phase = "hidden" | "shown" | "done" | "leaving";

export function CornerLoader({
  active,
  messages,
  barOnly = false,
}: {
  active: boolean;
  messages: string[];
  barOnly?: boolean;
}) {
  const key = messages.join("|");
  const [phase, setPhase] = useState<Phase>("hidden");
  const [long, setLong] = useState(false);
  const [pct, setPct] = useState(4);
  const [msgIdx, setMsgIdx] = useState(0);
  const [barOnlyMode, setBarOnlyMode] = useState(false);
  /* Whether the pill has appeared in the current load; a load that ends before 180 ms never shows. */
  const shownRef = useRef(false);
  const shownAt = useRef(0);

  useEffect(() => {
    const msgs = key.split("|");
    const timers: number[] = [];
    const later = (ms: number, fn: () => void) => {
      timers.push(window.setTimeout(fn, ms));
    };
    let progressTick: number | undefined;
    let msgTick: number | undefined;

    if (active) {
      shownRef.current = false;
      setBarOnlyMode(barOnly);
      setPhase("hidden");
      setLong(false);
      setPct(4);
      setMsgIdx(0);
      later(CORNER_SHOW_MS, () => {
        shownRef.current = true;
        shownAt.current = performance.now();
        setPhase("shown");
        progressTick = window.setInterval(() => setPct((p) => p + (90 - p) * 0.06), 120);
        if (msgs.length > 1) {
          msgTick = window.setInterval(
            () => setMsgIdx((i) => Math.min(i + 1, msgs.length - 1)),
            CORNER_MSG_MS,
          );
        }
      });
      later(CORNER_LONG_MS, () => setLong(true));
    } else if (shownRef.current) {
      const wait = Math.max(0, CORNER_MIN_MS - (performance.now() - shownAt.current));
      later(wait, () => {
        setPct(100);
        setPhase("done");
        later(DONE_MS, () => {
          setPhase("leaving");
          later(FADE_MS, () => {
            shownRef.current = false;
            setBarOnlyMode(false);
            setPhase("hidden");
            setLong(false);
          });
        });
      });
    } else {
      setBarOnlyMode(false);
    }

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      if (progressTick !== undefined) window.clearInterval(progressTick);
      if (msgTick !== undefined) window.clearInterval(msgTick);
    };
  }, [active, barOnly, key]);

  const open = phase === "shown" || phase === "done" || phase === "leaving";
  const msgs = key.split("|");
  const style = { "--p": pct } as CSSProperties;
  const cls = ["ld-screen", open && "open", phase === "leaving" && "leaving"].filter(Boolean).join(" ");
  const ldCls = ["ld", long && "long", phase === "done" && "done"].filter(Boolean).join(" ");

  return (
    <div className={cls} role="status" aria-live="polite" aria-hidden={!open} aria-label="Loading your library">
      <span className="ld-top" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
      {!barOnlyMode ? (
        <div className={ldCls} style={style}>
          <div className="ld-icon" aria-hidden="true">
            <span className="ld-eq">
              <i />
              <i />
              <i />
            </span>
            <span className="ld-check">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="m5 12.5 4.5 4.5L19 7.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </div>
          <div className="ld-text">
            <span className="ld-msg" key={msgIdx}>
              {msgs[msgIdx] ?? msgs[0]}
            </span>
            <span className="ld-bar" aria-hidden="true">
              <i style={{ width: `${pct}%` }} />
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

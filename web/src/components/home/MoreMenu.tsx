import { useEffect, useRef, useState } from "react";
import { useThumbsPref } from "../../lib/homePrefs";
import { useAppStore } from "../../lib/store";
import "./home.css";

// The More menu (E3.1.2): below 60rem the admin actions and the Thumbnails switch move here, as in
// design/hearth-home-v6.html. Guests see the same menu with only the Thumbnails switch (D7).
// The design places its More button in the library toolbar; the current screen places it beside
// the section heading until E3.2 rebuilds that toolbar.

const X = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

export interface MoreMenuProps {
  isAdmin: boolean;
  manage: boolean;
  onManage: () => void;
  onRefresh: () => void;
  onAdd: () => void;
}

export function MoreMenu({ isAdmin, manage, onManage, onRefresh, onAdd }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [thumbs, setThumbs] = useThumbsPref();
  const addToast = useAppStore((s) => s.addToast);
  /* W5.8.1: the design's Thumbnails toasts (same wording as the header switch). */
  const toggleThumbs = () => {
    setThumbs(!thumbs);
    addToast(thumbs ? "Thumbnails off." : "Thumbnails on.");
  };
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <button type="button" className="btn more-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        More
      </button>
      {open && (
        <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="More actions">
            <div className="sheet-head">
              <h2>More</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>{X}</button>
            </div>
            <div className="stack">
              {isAdmin && (
                <button ref={first} type="button" className="btn" onClick={() => { setOpen(false); onManage(); }}>
                  {manage ? "Done" : "Manage"}
                </button>
              )}
              <button ref={isAdmin ? undefined : first} type="button" className="btn" aria-pressed={thumbs ? "true" : "false"} onClick={toggleThumbs}>
                Thumbnails
              </button>
              {isAdmin && (
                <button type="button" className="btn" onClick={() => { setOpen(false); onRefresh(); }}>Refresh library</button>
              )}
              {isAdmin && (
                <button type="button" className="btn" onClick={() => { setOpen(false); onAdd(); }}>Add videos</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

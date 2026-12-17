import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useThumbsPref } from "../../lib/homePrefs";
import { useAppStore } from "../../lib/store";
import "./home.css";

// W5.7 (design v2): the phone More sheet. It is the header's icon button (hidden on wide screens by
// the design's rules). It holds the same items as the Manage menu: library items for admins and the
// Display switch for everyone. Refresh and theme stay in the header on every screen.

const ICON = {
  x: (<><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" /></>),
  library: (<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 4v16m4-11h4m-4 4h4" /></>),
  check: (<path d="m5 12 5 5L20 7" />),
  trash: (<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" />),
  plus: (<path d="M12 5v14M5 12h14" />),
};

function Svg({ children, fill }: { children: ReactNode; fill?: boolean }) {
  return fill ? (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{children}</svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  );
}

export interface MoreMenuProps {
  isAdmin: boolean;
  manage: boolean;
  onManage: () => void;
  onAdd: () => void;
}

export function MoreMenu({ isAdmin, manage, onManage, onAdd }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const [thumbs, setThumbs] = useThumbsPref();
  const addToast = useAppStore((s) => s.addToast);
  const first = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const toggleThumbs = () => {
    setThumbs(!thumbs);
    addToast(thumbs ? "Thumbnails off." : "Thumbnails on.");
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="icon-btn mobile-more"
        aria-label="More options"
        title="More options"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Svg fill>
          <circle cx="6" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="18" cy="12" r="2" />
        </Svg>
      </button>
      {open && createPortal(
        // The sheet is portalled to the body: the header has a backdrop filter, which would otherwise
        // make this fixed sheet position against the header.
        <div className="hb-home" style={{ display: "contents" }}>
          <div className="scrim open" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
            <div className="sheet" role="dialog" aria-modal="true" aria-label="More actions">
              <div className="sheet-head">
                <h2>More</h2>
                <button type="button" className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>
                  <Svg>{ICON.x}</Svg>
                </button>
              </div>
              {isAdmin && <div className="sheet-section">Library management</div>}
              {isAdmin && (
                <button
                  ref={first}
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setOpen(false);
                    onManage();
                  }}
                >
                  <span className="mi-icon"><Svg>{manage ? ICON.check : ICON.library}</Svg></span>
                  <span>{manage ? "Done managing" : "Manage videos"}</span>
                  <span className="mi-delete" aria-hidden="true"><Svg>{ICON.trash}</Svg></span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setOpen(false);
                    onAdd();
                  }}
                >
                  <span className="mi-icon"><Svg>{ICON.plus}</Svg></span>
                  <span>Add videos</span>
                  <span className="mi-chevron" aria-hidden="true">→</span>
                </button>
              )}
              <div className="sheet-section">Display</div>
              <button
                ref={isAdmin ? undefined : first}
                type="button"
                className="menu-switch"
                role="switch"
                aria-checked={thumbs}
                onClick={toggleThumbs}
              >
                <span>Thumbnails</span>
                <span className="switch-track" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

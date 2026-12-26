import { useEffect, useRef, useState, type ReactNode } from "react";
import { useThumbsPref } from "../../lib/homePrefs";
import { useAppStore } from "../../lib/store";
import "./home.css";

// W5.7 (design v2 header): one Manage control for everyone. Admins get the library items
// (Manage videos, Add videos); everyone gets the Display section with the Thumbnails switch.
// The menu closes on an item, on an outside click and on Escape. Icon paths are the design's.

const ICON = {
  library: (<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 4v16m4-11h4m-4 4h4" /></>),
  check: (<path d="m5 12 5 5L20 7" />),
  trash: (<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" />),
  plus: (<path d="M12 5v14M5 12h14" />),
  chevron: (<path d="m6 9 6 6 6-6" />),
};

function Svg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export interface ManageMenuProps {
  isAdmin: boolean;
  manage: boolean;
  onManage: () => void;
  onAdd: () => void;
}

export function ManageMenu({ isAdmin, manage, onManage, onAdd }: ManageMenuProps) {
  const [open, setOpen] = useState(false);
  const [thumbs, setThumbs] = useThumbsPref();
  const addToast = useAppStore((s) => s.addToast);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleThumbs = () => {
    setThumbs(!thumbs);
    addToast(thumbs ? "Thumbnails off." : "Thumbnails on.");
  };

  return (
    <div className="menu-wrap manage-wrap" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="manageMenu"
        onClick={() => setOpen((v) => !v)}
      >
        Manage
        <Svg className="mi-chevron">{ICON.chevron}</Svg>
      </button>
      <div id="manageMenu" className={`menu${open ? " open" : ""}`} role="menu" aria-label="Manage library">
        {isAdmin && (
          <>
            <div className="menu-kicker">Library management</div>
            <button
              type="button"
              className="menu-item"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              <span className="mi-icon">
                <Svg>{manage ? ICON.check : ICON.library}</Svg>
              </span>
              <span>{manage ? "Done managing" : "Manage videos"}</span>
              <span className="mi-delete" aria-hidden="true">
                <Svg>{ICON.trash}</Svg>
              </span>
            </button>
            <button
              type="button"
              className="menu-item"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onAdd();
              }}
            >
              <span className="mi-icon">
                <Svg>{ICON.plus}</Svg>
              </span>
              <span>Add videos</span>
              <span className="mi-chevron" aria-hidden="true">→</span>
            </button>
            <div className="menu-divider" />
          </>
        )}
        <div className="menu-kicker">Display</div>
        <button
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
  );
}

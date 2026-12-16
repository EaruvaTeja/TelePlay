import { type ReactNode } from "react";
import { usePlaybackCount } from "../../lib/api";
import { useThemePref, useThumbsPref } from "../../lib/homePrefs";
import { useAppStore } from "../../lib/store";
import "./home.css";

// The home header, built from design/hearth-home-v6.html (E3.1). Structure and classes are the
// design's; the behaviour is the app's. Admin controls exist only for admins (never hidden with CSS).
// Below 60rem the design moves the admin controls and Thumbnails into the More menu (MoreMenu.tsx).

const ICON: Record<"refresh" | "plus" | "moon" | "sun", ReactNode> = {
  refresh: (<><path d="M21 12a9 9 0 1 1-2.6-6.3" /><path d="M21 3v6h-6" /></>),
  plus: (<><path d="M12 5v14" /><path d="M5 12h14" /></>),
  moon: (<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />),
  sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>),
};

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function LiveStreams() {
  const { data } = usePlaybackCount();
  if (!data) return null;
  const full = data.limit > 0 && data.active >= data.limit;
  return (
    <span className={`live${full ? " live--full" : ""}`} role="status" aria-live="polite">
      <span className="live-label">Streams in use</span>
      <span className="mono">{`${data.active} of ${data.limit}`}</span>
    </span>
  );
}

export interface HomeHeaderProps {
  isAdmin: boolean;
  manage: boolean;
  refreshing: boolean;
  onManage: () => void;
  onRefresh: () => void;
  onAdd: () => void;
  onSignOut: () => void;
}

export function HomeHeader({ isAdmin, manage, refreshing, onManage, onRefresh, onAdd, onSignOut }: HomeHeaderProps) {
  const [theme, setTheme] = useThemePref();
  const [thumbs, setThumbs] = useThumbsPref();
  const addToast = useAppStore((s) => s.addToast);
  /* W5.8.1: the design's Thumbnails toasts. */
  const toggleThumbs = () => {
    setThumbs(!thumbs);
    addToast(thumbs ? "Thumbnails off." : "Thumbnails on.");
  };

  const thumbsButton = (
    <button type="button" className="btn" aria-pressed={thumbs ? "true" : "false"} onClick={toggleThumbs}>
      Thumbnails
    </button>
  );
  const adminButtons = (
    <>
      <button type="button" className="btn" aria-pressed={manage ? "true" : "false"} onClick={onManage}>
        {manage ? "Done" : "Manage"}
      </button>
      {thumbsButton}
      <button type="button" className="icon-btn" aria-label="Refresh library" onClick={onRefresh} data-spin={refreshing ? "true" : undefined}>
        <Svg>{ICON.refresh}</Svg>
      </button>
      <button type="button" className="btn" onClick={onAdd}>
        <Svg>{ICON.plus}</Svg> Add
      </button>
    </>
  );

  return (
    // display: contents: the scope class must not add the design body box (its full-height minimum)
    <div className="hb-home" style={{ display: "contents" }}>
      <header className="top">
        <div className="container top-inner">
          <a className="brand" href="/" aria-label="Hearth home">
            <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="currentColor" d="M12 2.5c.6 3.1 4.5 5.2 4.5 10a4.5 4.5 0 0 1-9 0c0-2.1 1-3.6 2.2-4.8.2 1.6.9 2.6 1.9 3.1-.3-3.2.2-5.9.4-8.3z" />
            </svg>
            <span>Hearth</span>
          </a>
          <div className="top-meta">
            <span className={isAdmin ? "role role--admin" : "role"}>{isAdmin ? "Family" : "Guest"}</span>
            <LiveStreams />
          </div>
          <div className="top-actions">
            <div className="admin-inline">{isAdmin ? adminButtons : thumbsButton}</div>
            <button
              type="button"
              className="icon-btn"
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              <Svg>{theme === "dark" ? ICON.sun : ICON.moon}</Svg>
            </button>
            <button type="button" className="icon-btn" aria-label="Sign out" onClick={onSignOut}>
              <Svg>
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <path d="m16 17 5-5-5-5" />
                <path d="M21 12H9" />
              </Svg>
            </button>
          </div>
        </div>
      </header>
    </div>
  );
}

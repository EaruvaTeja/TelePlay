import { type ReactNode } from "react";
import { usePlaybackCount } from "../../lib/api";
import { useThemePref } from "../../lib/homePrefs";
import { ManageMenu } from "./ManageMenu";
import { MoreMenu } from "./MoreMenu";
import "./home.css";

// The home header, built from the V2 design (W5.7). Order: brand, role and streams,
// then refresh (both roles, outside Manage), the Manage menu (both roles), theme, the phone-only More menu and sign out.
// Add videos and Thumbnails live in the Manage menu, as in the design.

const ICON = {
  refresh: (<><path d="M3 12a9 9 0 0 1 15.4-6.4L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15.4 6.4L3 16" /><path d="M3 21v-5h5" /></>),
  moon: (<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />),
  sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>),
  signOut: (<><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></>),
};

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function Streams() {
  const { data } = usePlaybackCount();
  if (!data) return null;
  const full = data.limit > 0 && data.active >= data.limit;
  return (
    <span className={`streams${full ? " full" : ""}`} role="status" aria-live="polite">
      <i className="stream-dot" aria-hidden="true" />
      <span>{`${data.active} / ${data.limit} streams`}</span>
    </span>
  );
}

export interface HomeHeaderProps {
  isAdmin: boolean;
  manage: boolean;
  refreshing: boolean;
  /** U2.2.4: a library fetch is running in the background. Shows a thin line in the top bar; never blocks. */
  busy?: boolean;
  onManage: () => void;
  onRefresh: () => void;
  onAdd: () => void;
  onSignOut: () => void;
}

export function HomeHeader({ isAdmin, manage, refreshing, busy = false, onManage, onRefresh, onAdd, onSignOut }: HomeHeaderProps) {
  const [theme, setTheme] = useThemePref();
  const dark = theme === "dark";

  return (
    // display: contents: the scope class must not add the design body box (its full-height minimum)
    <div className="hb-home" style={{ display: "contents" }}>
      <header className="top">
        <span className="top-busy" data-busy={busy ? "true" : "false"} aria-hidden="true">
          <span className="top-busy-bar" />
        </span>
        <div className="top-in">
          <a className="brand" href="/" aria-label="Hearth home">
            <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="currentColor" d="M12 2.5c.6 3.1 4.5 5.2 4.5 10a4.5 4.5 0 0 1-9 0c0-2.1 1-3.6 2.2-4.8.2 1.6.9 2.6 1.9 3.1-.3-3.2.2-5.9.4-8.3z" />
            </svg>
            <span>Hearth</span>
          </a>
          <div className="top-meta">
            <span className={isAdmin ? "role family" : "role"}>{isAdmin ? "Family" : "Guest"}</span>
            <Streams />
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label="Refresh library"
              title="Refresh library"
              onClick={onRefresh}
              data-spin={refreshing ? "true" : undefined}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON.refresh}</svg>
            </button>
            <ManageMenu isAdmin={isAdmin} manage={manage} onManage={onManage} onAdd={onAdd} />
            <button
              type="button"
              className="icon-btn"
              aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
              aria-pressed={dark}
              title={dark ? "Light theme" : "Dark theme"}
              onClick={() => setTheme(dark ? "light" : "dark")}
            >
              <Svg>{dark ? ICON.sun : ICON.moon}</Svg>
            </button>
            <MoreMenu isAdmin={isAdmin} manage={manage} onManage={onManage} onAdd={onAdd} />
            <button type="button" className="icon-btn" aria-label="Sign out" title="Sign out" onClick={onSignOut}>
              <Svg>{ICON.signOut}</Svg>
            </button>
          </div>
        </div>
      </header>
    </div>
  );
}

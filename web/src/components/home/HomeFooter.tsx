import { usePlaybackCount } from "../../lib/api";
import { useThemePref } from "../../lib/homePrefs";
import "./home.css";

// The home footer (DESIGN.md section 7; W5.6.1, owner wording W-D9). The brand line keeps the owner's wording
// "Hearth · Video Library". The stream limit note is live server data and appears once the stream count has loaded.
export function HomeFooter({ onSignOut }: { onSignOut: () => void }) {
  const { data } = usePlaybackCount();
  const [theme, setTheme] = useThemePref();
  const dark = theme === "dark";
  const backToTop = () => {
    const scroller = document.querySelector<HTMLElement>(".hb-home main.hb-scroll");
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scroller?.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  };
  return (
    <footer className="foot">
      <div className="foot-in">
        <div className="foot-main">
          <span>
            <strong>Hearth · Video Library</strong>
          </span>
          <span className="foot-version">{`v${__APP_VERSION__}`}</span>
          {data ? <span>{`Up to ${data.limit} devices can stream at once.`}</span> : null}
        </div>
        <div className="foot-actions">
          <button type="button" className="foot-link" onClick={backToTop}>
            Back to top
          </button>
          <button
            type="button"
            className="foot-link foot-theme"
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            {dark ? "Light theme" : "Dark theme"}
          </button>
          <button type="button" className="foot-link" aria-label="Sign out of Hearth" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </div>
    </footer>
  );
}

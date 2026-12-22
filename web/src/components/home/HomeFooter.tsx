import { usePlaybackCount } from "../../lib/api";
import "./home.css";

// The home footer (DESIGN.md section 7; W5.6.1, owner wording W-D9). The brand line keeps the owner's wording
// "Hearth · Video Library". Sign out and the theme switch live in the top bar, so the footer shows only Back to top.
// The stream limit note is live server data and appears once the stream count has loaded.
export function HomeFooter() {
  const { data } = usePlaybackCount();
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
        </div>
      </div>
    </footer>
  );
}

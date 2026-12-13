import { usePlaybackCount } from "../../lib/api";
import "./home.css";

// The home footer, built from design/hearth-home-v6.html (E3.5). The limit note appears once the
// stream count has loaded, as in the design.
export function HomeFooter() {
  const { data } = usePlaybackCount();
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <footer className="foot">
        <div className="container">
          <span>Private family library.</span>
          {data ? <span>{`Up to ${data.limit} devices can stream at once.`}</span> : null}
        </div>
      </footer>
    </div>
  );
}

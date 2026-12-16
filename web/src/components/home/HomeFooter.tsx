import { usePlaybackCount } from "../../lib/api";
import "./home.css";

// The home footer (W5.6.1, owner wording W-D9). The brand line reads "Hearth · Video Library"; the
// design's second footer line is not shipped. The stream limit note is live server data and appears
// once the stream count has loaded.
export function HomeFooter() {
  const { data } = usePlaybackCount();
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <footer className="foot">
        <div className="container">
          <span>Hearth · Video Library</span>
          {data ? <span>{`Up to ${data.limit} devices can stream at once.`}</span> : null}
        </div>
      </footer>
    </div>
  );
}

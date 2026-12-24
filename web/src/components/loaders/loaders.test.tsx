// W5.4.1 / W5.4.2: loader timings and states. Real React rendering in jsdom with fake timers.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CornerLoader } from "./CornerLoader";
import { CentreLoader } from "./CentreLoader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const render = (ui: React.ReactElement) => act(() => root.render(ui));
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const screen = () => host.querySelector(".ld-screen") as HTMLElement;
const ld = () => host.querySelector(".ld") as HTMLElement;
const MSGS = ["Refreshing your library", "Checking for new videos", "Almost there"];

describe("W5.4.1 corner loader", () => {
  it("shows nothing while idle", () => {
    render(<CornerLoader active={false} messages={MSGS} />);
    expect(screen().classList.contains("open")).toBe(false);
    expect(screen().getAttribute("aria-hidden")).toBe("true");
  });

  it("waits 180 ms before showing, then shows the first message", () => {
    render(<CornerLoader active messages={MSGS} />);
    advance(179);
    expect(screen().classList.contains("open")).toBe(false);
    advance(1);
    expect(screen().classList.contains("open")).toBe(true);
    expect(host.querySelector(".ld-msg")?.textContent).toBe("Refreshing your library");
  });

  it("can show only the top progress bar during search and filter requests", () => {
    render(<CornerLoader active barOnly messages={MSGS} />);
    advance(180);
    expect(screen().classList.contains("open")).toBe(true);
    expect(host.querySelector(".ld-top")).not.toBeNull();
    expect(host.querySelector(".ld")).toBeNull();
  });

  it("keeps the refresh pill hidden while a search bar finishes", () => {
    render(<CornerLoader active barOnly messages={MSGS} />);
    advance(180);
    render(<CornerLoader active={false} messages={MSGS} />);
    advance(520);
    expect(host.querySelector(".ld")).toBeNull();
  });

  it("rotates messages every 1.4 s and shows the progress bar after 1.6 s", () => {
    render(<CornerLoader active messages={MSGS} />);
    advance(180 + 1400);
    expect(host.querySelector(".ld-msg")?.textContent).toBe("Checking for new videos");
    expect(ld().classList.contains("long")).toBe(false);
    advance(200);
    expect(ld().classList.contains("long")).toBe(true);
  });

  it("a load that ends before 180 ms never shows", () => {
    render(<CornerLoader active messages={MSGS} />);
    advance(100);
    render(<CornerLoader active={false} messages={MSGS} />);
    advance(2000);
    expect(screen().classList.contains("open")).toBe(false);
  });

  it("finishing ticks, keeps the pill at least 520 ms, then fades out", () => {
    render(<CornerLoader active messages={MSGS} />);
    advance(300);
    render(<CornerLoader active={false} messages={MSGS} />);
    advance(350);
    expect(ld().classList.contains("done")).toBe(false);
    advance(500);
    expect(ld().classList.contains("done")).toBe(true);
    advance(600);
    expect(screen().classList.contains("leaving")).toBe(true);
    advance(500);
    expect(screen().classList.contains("open")).toBe(false);
  });
});

describe("W5.4.2 centre loader", () => {
  it("is hidden when closed and busy only while a load is open", () => {
    render(<CentreLoader open={false} title="Opening Hearth" />);
    const el = host.querySelector(".cload") as HTMLElement;
    expect(el.classList.contains("open")).toBe(false);
    expect(el.getAttribute("aria-hidden")).toBe("true");

    render(<CentreLoader open title="Opening Hearth" sub="Preparing your library" />);
    expect(el.classList.contains("open")).toBe(true);
    expect(el.getAttribute("aria-busy")).toBe("true");
    advance(180); // a text change fades in after 180 ms (design)
    expect(el.querySelector(".cl-sub")?.textContent).toBe("Preparing your library");
  });

  it("an error tone is not busy", () => {
    render(<CentreLoader open tone="error" title="Could not open" />);
    const el = host.querySelector(".cload") as HTMLElement;
    expect(el.getAttribute("aria-busy")).toBe("false");
    expect(el.getAttribute("data-tone")).toBe("error");
  });

  it("changes text after a 180 ms fade", () => {
    render(<CentreLoader open title="Opening Hearth" />);
    render(<CentreLoader open title="Almost there" />);
    expect(host.querySelector(".cl-title")?.textContent).toBe("Opening Hearth");
    advance(180);
    expect(host.querySelector(".cl-title")?.textContent).toBe("Almost there");
  });
});

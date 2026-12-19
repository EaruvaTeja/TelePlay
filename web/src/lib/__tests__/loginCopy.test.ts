import { describe, expect, it } from "vitest";
import { COPY } from "../../components/login/loginText";
// W6.5.1: the screen's copy is the design's copy, verbatim. The design file is the source, and
// e2e/fixtures/reference/copy-login.txt lists the visible text and the ticker labels (W-D16).
// Vite imports the files as text (?raw), so the test needs no Node built-ins.
import design from "../../../e2e/fixtures/reference/hearth-login-v2.html?raw";
import copyDoc from "../../../e2e/fixtures/reference/copy-login.txt?raw";
import scene from "../../components/login/loginScene.js?raw";

const docSection = (heading: string, next: string | null) => {
  const from = copyDoc.indexOf(heading);
  const to = next ? copyDoc.indexOf(next) : copyDoc.length;
  return copyDoc.slice(from + heading.length, to).split("\n").map((l) => l.trim()).filter(Boolean);
};

describe("sign-in copy matches design/hearth-login-v2.html", () => {
  it.each([
    ["expiredFamily", COPY.expiredFamily],
    ["expiredGuest", COPY.expiredGuest],
    ["unavailable", COPY.unavailable],
    ["noSession", COPY.noSession],
    ["network", COPY.network],
    ["hintFamily", COPY.hintFamily],
    ["hintGuest", COPY.hintGuest],
  ])("%s is written in the design", (_name, text) => {
    expect(design).toContain(text);
  });

  it("the cooldown message uses the design's wording with the same seconds", () => {
    expect(design).toContain("Too many attempts. Try again in ");
    expect(design).toContain(" seconds.");
    expect(COPY.cooldown(42)).toBe("Too many attempts. Try again in 42 seconds.");
    expect(COPY.cooldown(1)).toBe("Too many attempts. Try again in 1 second.");
  });

  it("every visible text line in copy-login.txt is in the design", () => {
    const visible = docSection("## Visible text", "## Script strings");
    const missing = visible.filter((line) => !/^\d$/.test(line) && !design.includes(line));
    expect(missing).toEqual([]);
  });

  it("every ticker label (W-D16) is in the background scene, as in the design", () => {
    const script = docSection("## Script strings", null);
    const tickers = script.filter((l) => l.endsWith(" films") || /^(Top IMDb rated|Telugu blockbusters|Telugu heroines|Latest releases|New movies added|Watch latest movies|Movies list updated|Login to watch|Enter PIN to watch|Family movie night|Continue watching|Added to your list|Now streaming|Pick a movie|Family picks|Watch on TV|Subtitles ready|Trending this week|Weekend watchlist|Top rated this year|Hindi dubbed)$/.test(l));
    expect(tickers.length).toBe(40);
    expect(tickers.filter((t) => !scene.includes(t))).toEqual([]);
    expect(tickers.filter((t) => !design.includes(t))).toEqual([]);
  });
});

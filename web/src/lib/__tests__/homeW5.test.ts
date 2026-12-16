// W5.2.1: the home screen has no Continue watching rail and no request to /files/continue-watching.
// Reads the source text (Vite ?raw) so no browser is needed; the browser check is in e2e/visual.
import { describe, expect, it } from "vitest";
import fileBrowser from "../../components/FileBrowser.tsx?raw";
import api from "../api.ts?raw";

describe("W5.2.1 Continue watching rail removed", () => {
  it("FileBrowser shows no Continue watching text or rail", () => {
    expect(fileBrowser).not.toMatch(/Continue watching/);
    expect(fileBrowser).not.toMatch(/contRail|hCont|useContinueWatching/);
  });

  it("the home screen does not call /files/continue-watching", () => {
    expect(fileBrowser).not.toMatch(/continue-watching/);
    expect(api).not.toMatch(/useContinueWatching|fetchContinueWatching/);
  });
});

describe("W5.2.2 progress on every card, resume from the card", () => {
  it("every card renders the design progress row with the label and bar", () => {
    expect(fileBrowser).toMatch(/progress-wrap/);
    expect(fileBrowser).toMatch(/progress-row/);
    expect(fileBrowser).toMatch(/role="progressbar"/);
    expect(fileBrowser).toMatch(/is-complete/);
  });

  it("labels follow the design: Watched, N min left, Not started", () => {
    expect(fileBrowser).toMatch(/"Watched"/);
    expect(fileBrowser).toMatch(/"Not started"/);
    expect(fileBrowser).toMatch(/ min left`/);
  });

  it("the resume-only card variant is gone", () => {
    expect(fileBrowser).not.toMatch(/card--resume|variant="resume"|variant: "grid"/);
  });
});

describe("W5.3.1 animated ambient background (design .bg)", () => {
  it("the background holds three drifting fields, not the old two static spans", () => {
    const bg = fileBrowser.match(/<div className="bg"[\s\S]*?<\/div>/);
    expect(bg).not.toBeNull();
    expect(bg![0]).not.toMatch(/<span/);
    expect(bg![0].match(/<i \/>/g)).toHaveLength(3);
  });
});

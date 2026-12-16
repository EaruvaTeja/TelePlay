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

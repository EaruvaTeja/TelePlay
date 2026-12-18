// W5.2.1: the home screen has no Continue watching rail and no request to /files/continue-watching.
// Reads the source text (Vite ?raw) so no browser is needed; the browser check is in e2e/visual.
import { describe, expect, it } from "vitest";
import fileBrowser from "../../components/FileBrowser.tsx?raw";
import api from "../api.ts?raw";
import appSource from "../../App.tsx?raw";
import homeBackground from "../../components/home/HomeBackground.tsx?raw";
import homeFooter from "../../components/home/HomeFooter.tsx?raw";
import manageMenu from "../../components/home/ManageMenu.tsx?raw";
import moreMenu from "../../components/home/MoreMenu.tsx?raw";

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
  it("the background is one canvas of three drifting fields (no full-screen CSS blobs)", () => {
    expect(fileBrowser).toMatch(/<HomeBackground \/>/);
    const bgSource = homeBackground;
    expect(bgSource).toMatch(/<canvas ref=\{ref\} className="bg-canvas" \/>/);
    expect(bgSource.match(/^\s+varName: "--bg-[abc]",$/gm)).toHaveLength(3);
    expect(bgSource).toMatch(/prefers-reduced-motion: reduce/);
    expect(bgSource).toMatch(/visibilitychange/);
  });
});

describe("W5.4 loaders are wired to the right states", () => {
  it("first library load uses the full skeleton; a user refresh uses the corner loader", () => {
    expect(fileBrowser).not.toMatch(/<CentreLoader/);
    expect(fileBrowser).toMatch(/initialLoading \? \(\s*<SkeletonGrid \/>/);
    expect(fileBrowser).toMatch(/home-skeleton/);
    expect(fileBrowser).toMatch(/<CornerLoader\s+active=\{!initialLoading && \(\(\(userRefresh \|\| listBusy\) && filesFetching\) \|\| thumbnailsLoading\)\}/);
  });

  it("only the user's refresh sets the corner loader flag (paging and search do not)", () => {
    expect(fileBrowser).toMatch(/const refresh = useCallback\(\(\) => \{\s*setUserRefresh\(true\);/);
    expect(fileBrowser).toMatch(/\.finally\(\(\) => setUserRefresh\(false\)\)/);
  });

  it("search and filter requests show only the top progress bar", () => {
    expect(fileBrowser).toMatch(/barOnly=\{listBusy && !userRefresh\}/);
  });

  it("site open (boot) uses the centre loader, not the old plain text", () => {
    expect(appSource).not.toMatch(/Checking your Hearth session/);
    expect(appSource).toMatch(/<CentreLoader open title="Opening Hearth"/);
  });
});

describe("W5.5.1 one delete dialog for single and batch", () => {
  it("batch delete no longer has its own dialog; it uses the shared DeleteConfirmModal", () => {
    expect(fileBrowser).not.toMatch(/BatchConfirm/);
    expect(fileBrowser).toMatch(/<DeleteConfirmModal\s+type="multiple"/);
  });
});

describe("W5.6.1 footer wording (W-D9)", () => {
  it("the footer brand line reads exactly Hearth · Video Library", () => {
    expect(homeFooter).toMatch(/<strong>Hearth · Video Library<\/strong>/);
    expect(homeFooter).not.toMatch(/Private family library/);
  });
});

describe("W5.8.1 Manage and Thumbnails toasts and the Manage bar copy", () => {
  it("Manage shows the design's on/off toasts and the bar copy", () => {
    expect(fileBrowser).toMatch(/Manage videos is on · Select cards to delete\./);
    expect(fileBrowser).toMatch(/Manage videos is off\./);
    expect(fileBrowser).toMatch(/"Select videos to delete\."/);
  });

  it("Thumbnails switches toast on and off, from the Manage menu and the More sheet", () => {
    for (const src of [manageMenu, moreMenu]) {
      expect(src).toMatch(/Thumbnails on\./);
      expect(src).toMatch(/Thumbnails off\./);
    }
  });
});

describe("W5.7.2 design-only parts are not shipped (W-D20)", () => {
  // Every component source, read as text. The design's preview and demo controls must not appear.
  const sources = import.meta.glob("../../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const shipped = Object.entries(sources).filter(([p]) => !p.includes("__tests__") && !p.endsWith(".test.tsx") && !p.endsWith(".test.ts"));
  const DESIGN_ONLY = [
    "Preview tools",
    "Show short loading",
    "Show long loading",
    "Slow library load",
    "Next load fails",
    "Now playing",
  ];
  it("no design-only preview, demo or stub text is in the shipped source", () => {
    expect(shipped.length).toBeGreaterThan(20); // the scan really read the source tree
    for (const phrase of DESIGN_ONLY) {
      const hit = shipped.find(([, src]) => src.includes(phrase));
      expect(hit?.[0] ?? null, `"${phrase}" found`).toBeNull();
    }
  });
});

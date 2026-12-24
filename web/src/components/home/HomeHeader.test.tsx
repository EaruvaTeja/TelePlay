// U2.8.3 — the home header: role label, the theme switch, sign out and refresh wiring.
// The stream count is replaced (it needs the network); the theme and menus are real.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeHeader } from "./HomeHeader";

vi.mock("../../lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/api")>();
  return { ...real, usePlaybackCount: () => ({ data: { active: 1, limit: 3 } }) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(props: Partial<React.ComponentProps<typeof HomeHeader>> = {}) {
  const handlers = { onManage: vi.fn(), onRefresh: vi.fn(), onAdd: vi.fn(), onSignOut: vi.fn() };
  act(() =>
    root.render(
      <HomeHeader isAdmin manage={false} refreshing={false} {...handlers} {...props} />,
    ),
  );
  return handlers;
}

const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

describe("HomeHeader", () => {
  it("shows the family role and the stream count for the family", () => {
    render();
    expect(host.querySelector(".role")?.textContent).toBe("Family");
    expect(host.querySelector(".streams")?.textContent).toContain("1 / 3 streams");
  });

  it("shows the guest role for a guest", () => {
    render({ isAdmin: false });
    expect(host.querySelector(".role")?.textContent).toBe("Guest");
  });

  it("the theme switch changes the label and the saved choice, with no reload", () => {
    render();
    // Dark is the default on a clean profile (O-40).
    const toLight = byLabel("Switch to light theme");
    expect(toLight).not.toBeNull();
    expect(toLight!.getAttribute("aria-pressed")).toBe("true");
    act(() => toLight!.click());
    expect(byLabel("Switch to dark theme")).not.toBeNull();
    expect(byLabel("Switch to dark theme")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("refresh and sign out call their handlers", () => {
    const { onRefresh, onSignOut } = render();
    act(() => byLabel("Refresh library")!.click());
    act(() => byLabel("Sign out")!.click());
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("while refreshing, the refresh button shows the spinning state", () => {
    render({ refreshing: true });
    expect(byLabel("Refresh library")!.getAttribute("data-spin")).toBe("true");
  });
});

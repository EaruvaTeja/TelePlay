// U2.8.3 — the Manage menu: who sees what, and the menu's open and close behaviour.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ManageMenu } from "./ManageMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(props: Partial<React.ComponentProps<typeof ManageMenu>> = {}) {
  const handlers = { onManage: vi.fn(), onAdd: vi.fn() };
  act(() => root.render(<ManageMenu isAdmin manage={false} {...handlers} {...props} />));
  return handlers;
}

const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
const item = (label: string) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((b) => b.textContent?.includes(label));

describe("ManageMenu for the family", () => {
  it("offers Manage videos and Add videos, then the thumbnails switch", () => {
    render();
    act(() => trigger().click());
    expect(item("Manage videos")).toBeDefined();
    expect(item("Add videos")).toBeDefined();
    expect(host.querySelector('[role="switch"]')).not.toBeNull();
  });

  it("the Manage item reads Done managing while manage mode is on", () => {
    render({ manage: true });
    act(() => trigger().click());
    expect(item("Done managing")).toBeDefined();
  });

  it("choosing Manage videos calls onManage and closes the menu", () => {
    const { onManage } = render();
    act(() => trigger().click());
    act(() => item("Manage videos")!.click());
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(host.querySelector("#manageMenu")?.classList.contains("open")).toBe(false);
  });

  it("choosing Add videos calls onAdd", () => {
    const { onAdd } = render();
    act(() => trigger().click());
    act(() => item("Add videos")!.click());
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("Escape closes the menu and returns focus to the trigger", () => {
    render();
    act(() => trigger().click());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger());
  });

  it("a click outside closes the menu", () => {
    render();
    act(() => trigger().click());
    act(() => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });
});

describe("ManageMenu for a guest", () => {
  it("shows only the display options, never the admin actions", () => {
    render({ isAdmin: false });
    act(() => trigger().click());
    expect(item("Manage videos")).toBeUndefined();
    expect(item("Add videos")).toBeUndefined();
    expect(host.querySelector('[role="switch"]')).not.toBeNull();
  });
});

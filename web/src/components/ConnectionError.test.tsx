// Site-open connection error panel. Real React rendering in jsdom (same pattern as loaders.test.tsx).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionError } from "./ConnectionError";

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

describe("ConnectionError (site open could not reach the server)", () => {
  it("announces the message as an alert with a plain-language title", () => {
    act(() => root.render(<ConnectionError message="Could not reach the server." onRetry={() => {}} />));
    const alert = host.querySelector('[role="alert"]') as HTMLElement;
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain("Connection problem");
    expect(alert.textContent).toContain("Could not reach the server.");
    expect(alert.textContent).toContain("Your files are safe. Nothing was changed.");
  });

  it("focuses Try again on arrival and calls onRetry when pressed", () => {
    const onRetry = vi.fn();
    act(() => root.render(<ConnectionError message="x" onRetry={onRetry} />));
    const button = host.querySelector("button") as HTMLButtonElement;
    expect(button.textContent).toContain("Try again");
    expect(document.activeElement).toBe(button);
    act(() => button.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("supports an inline Home error with the same retry action", () => {
    act(() => root.render(
      <ConnectionError
        variant="inline"
        title="Couldn’t load your library"
        message="Check your connection."
        onRetry={() => {}}
      />,
    ));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t load your library");
    expect(host.querySelector("button")?.textContent).toContain("Try again");
  });
});

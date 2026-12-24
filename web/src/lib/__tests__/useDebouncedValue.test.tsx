// @vitest-environment jsdom

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDebouncedValue } from "../useDebouncedValue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useDebouncedValue (W2.1.3)", () => {
  let root: Root;
  let container: HTMLDivElement;
  let seen: string[];

  function Probe({ value }: { value: string }) {
    seen.push(useDebouncedValue(value, 250));
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    seen = [];
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("emits only the last value after 250 ms of no change", () => {
    act(() => root.render(createElement(Probe, { value: "d" })));
    act(() => root.render(createElement(Probe, { value: "du" })));
    act(() => vi.advanceTimersByTime(100));
    act(() => root.render(createElement(Probe, { value: "dun" })));
    act(() => vi.advanceTimersByTime(100));
    act(() => root.render(createElement(Probe, { value: "dune" })));

    // Nothing new has settled yet: the initial value is still the only one emitted.
    expect(seen[seen.length - 1]).toBe("d");

    act(() => vi.advanceTimersByTime(250));
    expect(seen[seen.length - 1]).toBe("dune");
  });
});

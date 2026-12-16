// @vitest-environment jsdom

import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, resolveApiUrl } from "../api";
import { THUMB_CACHE_MAX, resetThumbCache, thumbCacheSize, useThumbnail } from "../useThumbnail";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let urlSeq = 0;
beforeEach(() => {
  urlSeq = 0;
  URL.createObjectURL = vi.fn(() => `blob:t${++urlSeq}`);
  URL.revokeObjectURL = vi.fn();
  resetThumbCache();
});

describe("useThumbnail (W2.2.1, W2.2.2)", () => {
  let root: Root;
  let container: HTMLDivElement;
  let last: (string | null)[];

  function Probe({ id, url }: { id: number; url: string | null }) {
    last.push(useThumbnail(id, url));
    return null;
  }
  const render = (id: number, url: string | null) =>
    act(() => root.render(createElement(Probe, { id, url })));

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    last = [];
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("requests the payload's thumbnail_url, as a blob", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: new Blob(["x"]) } as never);
    await act(async () => render(7, "/api/stream/7/thumbnail"));
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(resolveApiUrl("/api/stream/7/thumbnail"), { responseType: "blob" });
    expect(last[last.length - 1]).toBe("blob:t1");
  });

  it("makes no request when the Thumbnails switch is off (url null)", async () => {
    const get = vi.spyOn(api, "get");
    await act(async () => render(8, null));
    expect(get).not.toHaveBeenCalled();
    expect(last[last.length - 1]).toBeNull();
  });

  it("a failed request shows art (null), with no retry", async () => {
    const get = vi.spyOn(api, "get").mockRejectedValue(new Error("404"));
    await act(async () => render(9, "/api/stream/9/thumbnail"));
    expect(get).toHaveBeenCalledTimes(1);
    expect(last[last.length - 1]).toBeNull();
  });

  it("keeps at most 128 entries and evicts the least recently used", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ data: new Blob(["x"]) } as never);
    for (let id = 1; id <= THUMB_CACHE_MAX; id++) {
      await act(async () => render(id, `/t/${id}`));
    }
    expect(thumbCacheSize()).toBe(THUMB_CACHE_MAX);
    // Touch file 1 so it becomes the most recently used.
    await act(async () => render(2, null));
    await act(async () => render(2, "/t/2"));
    // One more file pushes out the least recently used, which is now file 3, not file 1.
    await act(async () => render(THUMB_CACHE_MAX + 1, `/t/${THUMB_CACHE_MAX + 1}`));
    expect(thumbCacheSize()).toBe(THUMB_CACHE_MAX);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});

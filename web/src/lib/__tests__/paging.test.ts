// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, fetchFiles } from "../api";
import { hasMorePages, mergeUniqueById } from "../paging";

function fixtureLibrary(count: number) {
  return Array.from({ length: count }, (_, i) => ({ id: i + 1, file_name: `f${i + 1}.mp4` }));
}

describe("paging (W2.1.2, audit C1)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("hasMorePages is true before the first response and stops at the total", () => {
    expect(hasMorePages(0, null)).toBe(true);
    expect(hasMorePages(24, 50)).toBe(true);
    expect(hasMorePages(50, 50)).toBe(false);
    expect(hasMorePages(0, 0)).toBe(false);
  });

  it("mergeUniqueById keeps order and drops repeated ids", () => {
    const a = [{ id: 1 }, { id: 2 }];
    expect(mergeUniqueById(a, [{ id: 2 }, { id: 3 }])).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(mergeUniqueById(a, [])).toBe(a);
  });

  it("loads 50 files in three requests with no duplicates, then stops", async () => {
    const library = fixtureLibrary(50);
    const get = vi.spyOn(api, "get").mockImplementation(async (_url, config) => {
      const params = (config as { params: { offset: number; limit: number } }).params;
      const files = library.slice(params.offset, params.offset + params.limit);
      return { data: { files, total: library.length, page: params.offset / params.limit + 1, per_page: params.limit } };
    });

    let loaded: { id: number }[] = [];
    let total: number | null = null;
    let requests = 0;
    while (hasMorePages(loaded.length, total)) {
      const page = loaded.length === 0 ? 1 : Math.floor(loaded.length / 24) + 1;
      const result = await fetchFiles({ page, perPage: 24 });
      requests += 1;
      total = result.total;
      loaded = mergeUniqueById(loaded, result.files);
      if (requests > 10) throw new Error("paging did not stop");
    }

    expect(requests).toBe(3);
    expect(loaded).toHaveLength(50);
    expect(new Set(loaded.map((f) => f.id)).size).toBe(50);
    expect(hasMorePages(loaded.length, total)).toBe(false);
    expect(get).toHaveBeenCalledTimes(3);
  });
});

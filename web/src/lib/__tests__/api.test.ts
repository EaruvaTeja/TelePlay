// @vitest-environment jsdom

import axios, { AxiosError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_KEY,
  AUTH_CHANGED_EVENT,
  AUTH_EXPIRED_EVENT,
  REFRESH_KEY,
  api,
  errorMessage,
  deleteFiles,
  describeDeleteFailures,
  fetchFileCounts,
  fetchFiles,
  fetchMe,
  fetchPlaybackCount,
  loginWithCode,
  logout,
  startPlayback,
  shouldRetryCount,
  PLAYBACK_COUNT_POLL_MS,
} from "../api";
import { getLiveDevicesPresentation } from "../liveDevices";

const DEVICE_KEY = "hearth_device_id";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length(): number { return this.values.size; }
  clear(): void { this.values.clear(); }
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  key(index: number): string | null { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string): void { this.values.delete(key); }
  setItem(key: string, value: string): void { this.values.set(key, String(value)); }
}

vi.stubGlobal("localStorage", new MemoryStorage());

describe("api contracts (T8)", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
  });

  it("logout clears auth tokens and keeps the stable device id", async () => {
    localStorage.setItem(ACCESS_KEY, "access-token-value");
    localStorage.setItem(REFRESH_KEY, "refresh-token-value");
    localStorage.setItem(DEVICE_KEY, "device-12345678");
    vi.spyOn(axios, "post").mockResolvedValue({ data: null });

    const signingOut = logout();
    expect(localStorage.getItem(ACCESS_KEY)).toBeNull();
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
    await signingOut;
    // A screen keeps its identity so the 2-stream limit stays honest.
    expect(localStorage.getItem(DEVICE_KEY)).toBe("device-12345678");
    expect(axios.post).toHaveBeenCalledWith(
      expect.stringMatching(/\/auth\/logout$/),
      { refresh_token: "refresh-token-value" },
      expect.objectContaining({
        headers: { "X-Device-Id": "device-12345678", Authorization: "Bearer access-token-value" },
      }),
    );
  });

  it.each([
    ["logout", true],
    ["replacement", true],
    ["replacement", false],
  ] as const)("discards a refresh after %s (server succeeded: %s)", async (transition, succeeded) => {
    localStorage.setItem(ACCESS_KEY, "old-access");
    localStorage.setItem(REFRESH_KEY, "old-refresh");
    const adapter = vi.fn(async (config) => {
      const response = { status: 401, statusText: "", data: {}, headers: {}, config };
      throw new AxiosError("Unauthorized", undefined, config, undefined, response);
    });
    let finishRefresh!: (value: { data: object }) => void;
    let failRefresh!: (reason: Error) => void;
    const refresh = new Promise<{ data: object }>((resolve, reject) => {
      finishRefresh = resolve;
      failRefresh = reject;
    });
    const post = vi.spyOn(axios, "post")
      .mockReturnValueOnce(refresh)
      .mockResolvedValue({ data: null });
    const request = api.get("/files", { adapter }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));

    if (transition === "logout") {
      await logout();
    } else {
      vi.spyOn(api, "post").mockResolvedValue({
        data: { access_token: "new-access", refresh_token: "new-refresh", user: { role: "admin" } },
      });
      await loginWithCode("12345678");
    }

    const events = vi.spyOn(window, "dispatchEvent");
    if (succeeded) {
      finishRefresh({ data: { access_token: "stale-access", refresh_token: "stale-refresh" } });
    } else {
      failRefresh(new Error("refresh rejected"));
    }
    expect(axios.isCancel(await request)).toBe(true);
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ACCESS_KEY)).toBe(transition === "logout" ? null : "new-access");
    expect(localStorage.getItem(REFRESH_KEY)).toBe(transition === "logout" ? null : "new-refresh");
    expect(events.mock.calls.map(([event]) => event.type)).not.toContain(AUTH_CHANGED_EVENT);
    expect(events.mock.calls.map(([event]) => event.type)).not.toContain(AUTH_EXPIRED_EVENT);
  });

  it("shares a refresh and retries with the new access token within the same session", async () => {
    localStorage.setItem(ACCESS_KEY, "old-access");
    localStorage.setItem(REFRESH_KEY, "old-refresh");
    const adapter = vi.fn(async (config) => {
      if (config.headers.get("Authorization") === "Bearer new-access") {
        return { status: 200, statusText: "", data: {}, headers: {}, config };
      }
      const response = { status: 401, statusText: "", data: {}, headers: {}, config };
      throw new AxiosError("Unauthorized", undefined, config, undefined, response);
    });
    const post = vi.spyOn(axios, "post").mockResolvedValue({
      data: { access_token: "new-access", refresh_token: "new-refresh" },
    });

    await Promise.all([api.get("/files", { adapter }), api.get("/files/counts", { adapter })]);

    expect(post).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledTimes(4);
    expect(localStorage.getItem(REFRESH_KEY)).toBe("new-refresh");
  });

  it("explains Telegram and database delete failures without claiming nothing was removed", () => {
    const message = describeDeleteFailures({
      deleted: [1],
      failed_telegram: [2],
      failed_db: [3],
      message: "partial",
    });

    expect(message).toContain("1 video was deleted successfully.");
    expect(message).toContain("Telegram did not confirm deletion");
    expect(message).toContain(
      "Hearth could not update or find the video in the library.",
    );
  });

  it("names the Telegram reason when a storage delete fails", () => {
    const message = describeDeleteFailures({
      deleted: [],
      failed_telegram: [7],
      failed_db: [],
      message: "partial",
      telegram_reasons: { "7": "ChatAdminRequired" },
    });

    expect(message).toContain("Telegram did not confirm deletion for 1 video");
    expect(message).toContain("Telegram reported: ChatAdminRequired.");
  });

  it("omits the reason line when the server sends no reasons", () => {
    const message = describeDeleteFailures({
      deleted: [],
      failed_telegram: [7],
      failed_db: [],
      message: "partial",
    });

    expect(message).not.toContain("Telegram reported");
  });

  it("fetchMe returns null on 401 and never coerces to admin", async () => {
    vi.spyOn(api, "get").mockRejectedValue({
      response: { status: 401, data: { detail: "Not authenticated" } },
    });

    await expect(fetchMe()).resolves.toBeNull();
  });

  it("fetchMe returns null for an unrecognised role", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      data: { id: 1, role: "superuser" },
    } as never);

    await expect(fetchMe()).resolves.toBeNull();
  });

  it("maps SERVICE_UNAVAILABLE responses to database wake-up guidance", () => {
    const guidance =
      "Server is waking up or temporarily down. Please try again in about 30 seconds.";

    expect(
      errorMessage({
        response: {
          status: 503,
          data: { code: "SERVICE_UNAVAILABLE", message: "Unavailable" },
        },
      }),
    ).toBe(guidance);
    expect(
      errorMessage({
        response: {
          status: 500,
          data: { detail: { code: "SERVICE_UNAVAILABLE" } },
        },
      }),
    ).toBe(guidance);
  });

  it("parses retry_after_seconds from a 429 login response", async () => {
    vi.spyOn(api, "post").mockRejectedValue({
      response: {
        status: 429,
        data: {
          detail: {
            code: "RATE_LIMITED",
            message: "Too many attempts.",
            retry_after_seconds: 120,
          },
        },
      },
    });

    await expect(loginWithCode("12345678")).resolves.toEqual({
      error: "RATE_LIMITED",
      retry_after_seconds: 120,
    });
  });

  it("parses the DEVICE_LIMIT message from a 409 playback start", async () => {
    localStorage.setItem(DEVICE_KEY, "device-12345678");
    vi.spyOn(api, "post").mockRejectedValue({
      response: {
        status: 409,
        data: {
          detail: {
            code: "DEVICE_LIMIT",
            message: "Maximum concurrent playback devices reached",
            active: [
              { device_id: "tv-1", label: "Samsung TV", file_id: 3, role: "admin" },
            ],
          },
        },
      },
    });

    const result = await startPlayback(3);

    expect(result).toMatchObject({
      error: "DEVICE_LIMIT",
      message: "Maximum concurrent playback devices reached",
    });
    expect("active" in result && result.active).toHaveLength(1);
  });

  it.each([
    { active: 0, limit: 2, color: "#9ca3af" },
    { active: 1, limit: 2, color: "#34d399" },
    { active: 2, limit: 2, color: "#fbbf24" },
    { active: 3, limit: 2, color: "#f43f5e" },
    { active: 5, limit: 2, color: "#f43f5e" },
    { active: 1, limit: 5, color: "#34d399" },
  ])(
    "maps $active active devices with limit $limit to chip text and color",
    ({ active, limit, color }) => {
      expect(getLiveDevicesPresentation(active, limit)).toEqual({
        color,
        desktopText: `${active} watching`,
        phoneText: `${active}/${limit}`,
      });
    },
  );

  it("fetches the household playback count", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      data: { active: 1, limit: 3 },
    } as never);

    await expect(fetchPlaybackCount()).resolves.toEqual({
      active: 1,
      limit: 3,
    });
    expect(api.get).toHaveBeenCalledWith("/playback/count");
  });

  it.each([404, 405])(
    "treats playback count HTTP %i as unavailable",
    async (status) => {
      vi.spyOn(api, "get").mockRejectedValue({
        isAxiosError: true,
        response: { status },
      });

      await expect(fetchPlaybackCount()).resolves.toBeNull();
    },
  );

  it("preserves other playback count errors for React Query", async () => {
    const failure = new Error("network unavailable");
    vi.spyOn(api, "get").mockRejectedValue(failure);

    await expect(fetchPlaybackCount()).rejects.toBe(failure);
  });

});

describe("fetchFiles paging (W2.1.1, audit C1)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends offset and limit, never page or per_page", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      data: { files: [], total: 0, page: 1, per_page: 24 },
    } as never);

    await fetchFiles({ page: 1, perPage: 24 });
    expect(get).toHaveBeenLastCalledWith("/files", {
      params: { offset: 0, limit: 24 },
    });

    await fetchFiles({ page: 2, perPage: 24 });
    expect(get).toHaveBeenLastCalledWith("/files", {
      params: { offset: 24, limit: 24 },
    });
    const sent = get.mock.calls[get.mock.calls.length - 1]?.[1] as { params: Record<string, unknown> };
    expect(sent.params).not.toHaveProperty("page");
    expect(sent.params).not.toHaveProperty("per_page");
  });

  it("sends file_type and trimmed search only when set", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      data: { files: [], total: 0, page: 1, per_page: 24 },
    } as never);

    await fetchFiles({ page: 1, perPage: 24, fileType: "all", search: "   " });
    expect(get).toHaveBeenLastCalledWith("/files", {
      params: { offset: 0, limit: 24 },
    });

    await fetchFiles({ page: 1, perPage: 24, fileType: "video", search: "  dune  " });
    expect(get).toHaveBeenLastCalledWith("/files", {
      params: { offset: 0, limit: 24, file_type: "video", search: "dune" },
    });
  });
});

describe("deleteFiles (W2.3.1, W2.3.2)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("posts ids to the one batch route and returns the 207 body unchanged", async () => {
    const body = {
      deleted: [1],
      failed_telegram: [],
      failed_db: [2],
      message: "Deleted 1 file(s), 1 DB failure(s)",
    };
    const post = vi.spyOn(api, "post").mockResolvedValue({ status: 207, data: body } as never);

    await expect(deleteFiles([1, 2])).resolves.toEqual(body);
    expect(post).toHaveBeenCalledWith("/files/batch-delete", [1, 2]);
  });

  it("makes no request for an empty selection", async () => {
    const post = vi.spyOn(api, "post");
    await expect(deleteFiles([])).resolves.toMatchObject({ deleted: [], failed_db: [] });
    expect(post).not.toHaveBeenCalled();
  });
});

describe("watch filter and counts (W2.1.4)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends watch only when it is not all", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      data: { files: [], total: 0, page: 1, per_page: 24 },
    } as never);

    await fetchFiles({ page: 1, perPage: 24, watch: "all" });
    expect(get.mock.lastCall?.[1]).toEqual({ params: { offset: 0, limit: 24 } });

    await fetchFiles({ page: 1, perPage: 24, watch: "in_progress" });
    expect(get.mock.lastCall?.[1]).toEqual({
      params: { offset: 0, limit: 24, watch: "in_progress" },
    });
  });

  it("counts request sends search only when it is non-blank", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({
      data: { all: 3, unwatched: 1, in_progress: 1, watched: 1 },
    } as never);

    await expect(fetchFileCounts("   ")).resolves.toMatchObject({ all: 3 });
    expect(get).toHaveBeenLastCalledWith("/files/counts", { params: undefined });

    await fetchFileCounts("  clip ");
    expect(get).toHaveBeenLastCalledWith("/files/counts", { params: { search: "clip" } });
  });
});

describe("fetchFiles sort and cursor (U2.4.1, U2.4.2)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends no sort for the default newest order (requests are unchanged)", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { files: [], total: 0, page: 1, per_page: 24 } } as never);
    await fetchFiles({ page: 1, perPage: 24, sort: "newest" });
    expect(get.mock.lastCall?.[1]).toEqual({ params: { offset: 0, limit: 24 } });
  });

  it("sends a non-default sort", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { files: [], total: 0, page: 1, per_page: 24 } } as never);
    await fetchFiles({ page: 1, perPage: 24, sort: "title" });
    expect(get.mock.lastCall?.[1]).toEqual({ params: { offset: 0, limit: 24, sort: "title" } });
  });

  it("sends cursor instead of offset when a cursor is given", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: { files: [], total: 0, page: 1, per_page: 24 } } as never);
    await fetchFiles({ page: 2, perPage: 24, sort: "oldest", cursor: "abc_-" });
    expect(get.mock.lastCall?.[1]).toEqual({
      params: { limit: 24, cursor: "abc_-", sort: "oldest" },
    });
  });

  it("reads the echoed sort and next_cursor", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      data: { files: [], total: 3, page: 1, per_page: 24, sort: "title", next_cursor: "tok" },
    } as never);
    const page = await fetchFiles({ page: 1, perPage: 24, sort: "title" });
    expect(page.sort).toBe("title");
    expect(page.next_cursor).toBe("tok");
  });

  it("treats a server without the echo as sort-unsupported (null), so the control stays hidden", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      data: { files: [], total: 0, page: 1, per_page: 24 },
    } as never);
    const page = await fetchFiles({ page: 1, perPage: 24 });
    expect(page.sort).toBeNull();
    expect(page.next_cursor).toBeNull();
  });
});

describe("file list query key (U2.4)", () => {
  it("separates cache entries by sort and cursor, and the default library key is stable", async () => {
    const { qk, libraryFirstPageQuery } = await import("../api");
    expect(qk.files(null, undefined, undefined, 1, 24, "all", "title", null)).not.toEqual(
      qk.files(null, undefined, undefined, 1, 24, "all", "newest", null),
    );
    expect(qk.files(null, undefined, undefined, 2, 24, "all", "newest", "c1")).not.toEqual(
      qk.files(null, undefined, undefined, 2, 24, "all", "newest", "c2"),
    );
    expect(libraryFirstPageQuery().queryKey).toEqual(
      qk.files(null, undefined, undefined, 1, 24, "all", "newest", null),
    );
  });
});

describe("describeDeleteFailures names the videos not deleted (U2.5.3)", () => {
  it("lists the names of the videos that were not deleted", () => {
    const message = describeDeleteFailures(
      { deleted: [1], failed_telegram: [2], failed_db: [3], message: "", telegram_reasons: {} },
      new Map([[1, "One.mp4"], [2, "Two.mp4"], [3, "Three.mp4"]]),
    );
    expect(message).toContain("Not deleted: Two.mp4, Three.mp4.");
    expect(message).not.toContain("One.mp4");
  });

  it("keeps the count-only message when no names are given", () => {
    const message = describeDeleteFailures({ deleted: [], failed_telegram: [2], failed_db: [], message: "" });
    expect(message).not.toContain("Not deleted");
  });
});

describe("U3.4.12 count retries and poll interval", () => {
  it("does not retry a 4xx answer, so a 422 is returned once", () => {
    const err = Object.assign(new Error("Unprocessable"), { response: { status: 422 } });
    expect(shouldRetryCount(0, err as Error)).toBe(false);
    expect(shouldRetryCount(0, Object.assign(new Error("Not found"), { response: { status: 404 } }))).toBe(false);
  });

  it("retries a network or 5xx failure once, then stops", () => {
    const network = new Error("Network Error");
    expect(shouldRetryCount(0, network)).toBe(true);
    expect(shouldRetryCount(1, network)).toBe(false);
    const server = Object.assign(new Error("Server"), { response: { status: 500 } });
    expect(shouldRetryCount(0, server)).toBe(true);
    expect(shouldRetryCount(1, server)).toBe(false);
  });

  it("polls the playback count every 60 seconds", () => {
    expect(PLAYBACK_COUNT_POLL_MS).toBe(60_000);
  });
});

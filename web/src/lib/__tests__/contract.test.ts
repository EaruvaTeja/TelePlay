// @vitest-environment jsdom

// Contract tests (W2.6.1): the client reads the shared fixtures that the backend
// produces (scripts/export_contract.py, drift-checked by backend tests in W3.1.2).
import { describe, expect, it, vi } from "vitest";
import {
  api,
  deleteFiles,
  fetchBotInfo,
  fetchFiles,
  isDeviceLimitError,
  startPlayback,
} from "../api";
import playbackStart from "./fixtures/contract/playback-start.json";
import botInfo from "./fixtures/contract/bot-info.json";
import filesPage from "./fixtures/contract/files-page.json";
import batchDelete207 from "./fixtures/contract/batch-delete-207.json";
import batchDelete200 from "./fixtures/contract/batch-delete-200.json";
import deviceLimit from "./fixtures/contract/playback-device-limit.json";

describe("contract: playback start (W2.4.1)", () => {
  it("reads stream_url, heartbeat and expiry; the token comes from the URL", async () => {
    vi.spyOn(api, "post").mockResolvedValue({ data: playbackStart } as never);

    const res = await startPlayback(42);
    expect(res).toMatchObject({
      token: "FIXTURE_STREAM_TOKEN",
      heartbeat_seconds: playbackStart.heartbeat_seconds,
      expires_in: playbackStart.expires_in,
    });
    expect(res).toHaveProperty("stream_url");
    expect(typeof (res as { device_id: string }).device_id).toBe("string");
  });

  it("maps the 409 DEVICE_LIMIT fixture to the typed error", () => {
    const err = { response: { status: 409, data: deviceLimit } };
    expect(isDeviceLimitError(err)).toBe(true);
  });
});

describe("contract: bot info (W2.5.1)", () => {
  it("reads username only and builds the t.me link", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ data: botInfo } as never);

    await expect(fetchBotInfo()).resolves.toEqual({
      bot_username: botInfo.username,
      bot_link: `https://t.me/${botInfo.username}`,
    });
  });
});

describe("contract: files page (W2.1.1)", () => {
  it("every file carries the fields the cards read, with the right types", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ data: filesPage } as never);

    const page = await fetchFiles({ page: 1, perPage: 24 });
    expect(typeof page.total).toBe("number");
    expect(page.files.length).toBeGreaterThan(0);
    for (const f of page.files) {
      expect(typeof f.id).toBe("number");
      expect(typeof f.file_name).toBe("string");
      expect(typeof f.completed).toBe("boolean");
      expect(typeof f.last_pos).toBe("number");
      expect(f.thumbnail_url === null || typeof f.thumbnail_url === "string").toBe(true);
    }
  });
});

describe("contract: batch delete (W2.3.1)", () => {
  it("207 body lists the failed id and the removed ids", async () => {
    vi.spyOn(api, "post").mockResolvedValue({ status: 207, data: batchDelete207 } as never);

    const res = await deleteFiles([42, 43]);
    expect(res.deleted).toEqual(batchDelete207.deleted);
    expect(res.failed_telegram).toEqual(batchDelete207.failed_telegram);
    expect(res.failed_db).toEqual(batchDelete207.failed_db);
    expect(res.message).toBe(batchDelete207.message);
  });

  it("200 body has the same shape with no failures", async () => {
    vi.spyOn(api, "post").mockResolvedValue({ status: 200, data: batchDelete200 } as never);

    const res = await deleteFiles([1]);
    expect(res.failed_telegram).toEqual([]);
    expect(res.failed_db).toEqual([]);
  });
});

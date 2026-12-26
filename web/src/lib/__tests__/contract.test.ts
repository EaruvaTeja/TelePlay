// @vitest-environment jsdom

// Contract tests (W2.6.1): the client reads the shared fixtures that the backend
// produces (scripts/export_contract.py, drift-checked by backend tests in W3.1.2).
import { describe, expect, it, vi } from "vitest";
import {
  api,
  deleteFiles,
  errorMessage,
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

// W2.6.1 (complete): every fixture file is loaded and checked. A new fixture
// that has no check below fails the test, so no fixture goes unread.
const ALL_FIXTURES = import.meta.glob("./fixtures/contract/*.json", {
  eager: true,
  import: "default",
}) as Record<string, unknown>;

const CHECKED = new Set([
  "file",
  "files-page",
  "continue-watching",
  "auth-response",
  "bot-info",
  "playback-start",
  "playback-count",
  "playback-active",
  "playback-device-limit",
  "batch-delete-200",
  "batch-delete-207",
  "error-invalid-code",
]);

describe("contract: every fixture is read and checked (W2.6.1)", () => {
  it("has a check for every fixture file", () => {
    const names = Object.keys(ALL_FIXTURES).map((p) => p.replace("./fixtures/contract/", "").replace(".json", ""));
    expect(names.sort()).toEqual([...CHECKED].sort());
  });

  it("file, auth response, count, active devices and error body have the fields the client reads", () => {
    const file = (ALL_FIXTURES["./fixtures/contract/file.json"] as Record<string, unknown>);
    expect(typeof file.id).toBe("number");
    expect(typeof file.file_name).toBe("string");
    expect(typeof file.file_type).toBe("string");
    expect(file.thumbnail_url === null || typeof file.thumbnail_url === "string").toBe(true);

    const auth = ALL_FIXTURES["./fixtures/contract/auth-response.json"] as {
      access_token: string; user: { id: number; role: string };
    };
    expect(typeof auth.access_token).toBe("string");
    expect(typeof auth.user.id).toBe("number");
    expect(typeof auth.user.role).toBe("string");

    const count = ALL_FIXTURES["./fixtures/contract/playback-count.json"] as { active: number; limit: number };
    expect(typeof count.active).toBe("number");
    expect(typeof count.limit).toBe("number");

    const active = ALL_FIXTURES["./fixtures/contract/playback-active.json"] as Array<{ device_id: string; label: string }>;
    expect(Array.isArray(active)).toBe(true);
    for (const d of active) {
      expect(typeof d.device_id).toBe("string");
      expect(typeof d.label).toBe("string");
    }

    const err = ALL_FIXTURES["./fixtures/contract/error-invalid-code.json"] as {
      detail: { code: string; message: string };
    };
    expect(typeof err.detail.code).toBe("string");
    expect(typeof err.detail.message).toBe("string");
  });

  // U1.1.5: the documented auth error codes (docs/v2/ERROR_CODES.md). The client shows `message`
  // and the codes are stable, so each documented body must map to its message.
  it("shows the documented message for every auth error code", () => {
    const documented: Array<{ status: number; code: string; message: string }> = [
      { status: 400, code: "INVALID_CODE", message: "Invalid or expired code" },
      { status: 401, code: "GUEST_DISABLED", message: "Guest access is currently off" },
      { status: 401, code: "WRONG_PIN", message: "Wrong PIN" },
      { status: 401, code: "TOKEN_MISSING", message: "Missing authentication token" },
      { status: 401, code: "TOKEN_INVALID", message: "Invalid or expired token" },
      { status: 401, code: "REFRESH_INVALID", message: "Invalid refresh token" },
      { status: 401, code: "SESSION_REVOKED", message: "Session has been invalidated" },
      { status: 401, code: "GUEST_ENDED", message: "Guest access has ended" },
      { status: 403, code: "ADMIN_REQUIRED", message: "Guests cannot modify the library" },
      { status: 422, code: "VALIDATION_FAILED", message: "That value was rejected. Check it and try again." },
      { status: 503, code: "SERVICE_UNAVAILABLE", message: "Service is temporarily unavailable. Please try again in a moment." },
    ];
    for (const row of documented) {
      const data = { detail: { code: row.code, message: row.message } };
      expect(errorMessage({ response: { status: row.status, data } })).toBe(
        row.code === "SERVICE_UNAVAILABLE"
          ? "Server is waking up or temporarily down. Please try again in about 30 seconds."
          : row.message,
      );
    }
  });
});

describe("contract: continue-watching (kept for the backend, W3.1.1)", () => {
  it("is a files page with the fields the list needs", () => {
    const page = ALL_FIXTURES["./fixtures/contract/continue-watching.json"] as {
      files: Array<{ id: number; last_pos: number }>;
      total: number;
    };

    expect(typeof page.total).toBe("number");
    expect(Array.isArray(page.files)).toBe(true);

    for (const f of page.files) {
      expect(typeof f.id).toBe("number");
      expect(typeof f.last_pos).toBe("number");
    }
  });
});

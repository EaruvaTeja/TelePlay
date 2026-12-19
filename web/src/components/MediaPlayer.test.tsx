import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
    details: undefined as object | undefined,
    post: vi.fn(),
    get: vi.fn(),
    mutate: vi.fn(),
}));

vi.mock("../lib/api", async importOriginal => {
    const actual = await importOriginal<typeof import("../lib/api")>();
    return {
        ...actual,
        api: { defaults: actual.api.defaults, post: apiMocks.post, get: apiMocks.get },
        useFile: () => ({ data: apiMocks.details }),
        useUpdateProgress: () => ({ mutate: apiMocks.mutate }),
    };
});

import MediaPlayer, {
    clearPrewarm,
    prewarmPlayback,
    takePrewarm,
} from "./MediaPlayer";
import type { TelegramFile } from "../lib/api";
import { useAppStore } from "../lib/store";

const baseFile: TelegramFile = {
    id: 401,
    file_name: "Sample.mp4",
    file_type: "video",
    mime_type: "video/mp4",
    file_size: 1024,
    duration: 180,
    last_pos: 0,
    thumbnail_url: null,
};

let host: HTMLDivElement;
let root: Root;
let originalUserAgent: string;
const storageData = new Map<string, string>();
const storage: Storage = {
    get length() { return storageData.size; },
    clear: () => storageData.clear(),
    getItem: key => storageData.get(key) ?? null,
    key: index => [...storageData.keys()][index] ?? null,
    removeItem: key => storageData.delete(key),
    setItem: (key, value) => storageData.set(key, String(value)),
};

function setUserAgent(value: string) {
    Object.defineProperty(navigator, "userAgent", { configurable: true, value });
}

async function renderPlayer() {
    useAppStore.setState({ previewFile: baseFile, isPlayerMinimized: false });
    await act(async () => {
        root.render(<MediaPlayer />);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
}

function button(label: string) {
    return host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
}

function dispatchPointer(target: HTMLElement, type: string, pointerId: number, x: number, y: number) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        pointerId: { value: pointerId },
        isPrimary: { value: true },
        button: { value: 0 },
        clientX: { value: x },
        clientY: { value: y },
    });
    target.dispatchEvent(event);
}

async function openSettings() {
    const settings = button("Settings");
    expect(settings).not.toBeNull();
    await act(async () => settings!.click());
    expect(host.querySelector('[role="dialog"][aria-label="Player settings"]')).not.toBeNull();
}

beforeEach(() => {
    Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    originalUserAgent = navigator.userAgent;
    setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0");
    localStorage.clear();
    apiMocks.details = undefined;
    apiMocks.post.mockReset().mockResolvedValue({
        data: { stream_url: "/api/playback/stream?token=test", heartbeat_seconds: 20 },
    });
    apiMocks.get.mockReset().mockResolvedValue({ data: new Blob(["subtitle"]) });
    apiMocks.mutate.mockReset();
    clearPrewarm();
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useAppStore.setState({ previewFile: null, isPlayerMinimized: false });
    localStorage.clear();
    setUserAgent(originalUserAgent);
    clearPrewarm();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe("MediaPlayer approved W7 behavior", () => {
    it("shows one audio track as Original and filters subtitles to English only", async () => {
        apiMocks.details = {
            ...baseFile,
            audio_tracks: [
                { index: 0, label: "English", language: "eng", channels: 2, default: true },
            ],
            subtitles: [
                { id: 7, language: "en", label: "English", source: "sidecar", default: false },
                { id: 8, language: "hi", label: "Hindi", source: "sidecar", default: false },
            ],
        };
        await renderPlayer();
        await openSettings();

        expect(host.querySelector('[aria-label="Audio tracks"]')?.textContent).toContain("Original");
        const subtitleOptions = host.querySelectorAll<HTMLButtonElement>(
            '[role="radiogroup"][aria-label="Subtitles"] [role="radio"]',
        );
        expect([...subtitleOptions].map(option => option.textContent)).toEqual(["Off", "English"]);
    });

    it("removes minimize and exposes the info sheet as an info view", async () => {
        await renderPlayer();

        expect(button("Minimize")).toBeNull();
        await act(async () => button("File info")!.click());
        expect(host.querySelector('[data-hp-info="1"]')).not.toBeNull();
        expect(host.textContent).toContain("File info");
    });

    it("shows only Auto and Original quality and persists the selected picture size", async () => {
        vi.useFakeTimers();
        await renderPlayer();
        await openSettings();

        expect(host.textContent).toContain("Auto");
        expect(host.textContent).toContain("Original");
        expect(host.textContent).not.toMatch(/\b(480p|720p|1080p|2160p)\b/);

        const selectedAspect = host.querySelector(
            '[role="radiogroup"][aria-label="Picture size"] [role="radio"][aria-checked="true"]',
        );
        expect(selectedAspect?.textContent).toBe("Fill screen");

        const wideOption = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
            .find(option => option.textContent === "16:9");
        expect(wideOption).toBeDefined();
        await act(async () => wideOption!.click());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        expect(JSON.parse(localStorage.getItem("hearth_player_prefs") ?? "{}").aspect).toBe("wide");
        expect(localStorage.getItem("hearth_device_id")).toBeTruthy();
    });

    it("shows server audio tracks only when multiple tracks exist and lists available subtitles", async () => {
        apiMocks.details = {
            ...baseFile,
            audio_tracks: [
                { index: 0, label: "English", language: "en", channels: 2, default: true },
                { index: 1, label: "Japanese", language: "ja", channels: 2, default: false },
            ],
            subtitles: [{ id: 7, language: "en", label: "English captions" }],
        };
        await renderPlayer();
        await openSettings();

        expect(host.querySelector('[aria-label="Audio tracks"]')?.textContent).toContain("Japanese");
        expect(host.textContent).toContain("English captions");

        await act(async () => {
            button("Close settings")!.click();
            root.render(null);
        });
        apiMocks.details = {
            ...baseFile,
            audio_tracks: [{ index: 0, label: "English", language: "en", channels: 2, default: true }],
            subtitles: [],
        };
        await renderPlayer();
        await openSettings();

        expect(host.querySelector('[aria-label="Audio tracks"]')?.textContent).toContain("Original");
        expect(host.textContent).not.toContain("English captions");
    });

    it("shows reconnecting state for a transient start failure", async () => {
        vi.useFakeTimers();
        apiMocks.post.mockReset().mockRejectedValue({
            response: { status: 503 },
        });
        await renderPlayer();

        // First failure: reconnecting, not the error card.
        expect(host.querySelector('[role="alert"][aria-label="Playback error"]')).toBeNull();
        expect(host.textContent).toContain("Playback interrupted");
        expect(host.querySelector(".hp-buffer-layer")).toBeNull();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1800);
        });
        expect(host.textContent).toContain("Restoring your session");
        expect(host.querySelector(".hp-buffer-layer")).toBeNull();

    });

    it("shows one seek card whose number grows on repeated seeks", async () => {
        await renderPlayer();

        const video = host.querySelector("video")!;
        Object.defineProperty(video, "duration", { configurable: true, value: 180 });
        Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 60 });

        const forward = host.querySelector<HTMLButtonElement>('button[aria-label="Forward 10 seconds"]');
        expect(forward).not.toBeNull();
        for (let i = 0; i < 2; i += 1) {
            await act(async () => {
                forward!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            });
        }

        expect(host.querySelectorAll(".hp-seek-pill")).toHaveLength(1);
        expect(host.querySelector(".hp-seek-pill")?.textContent).toContain("+20");
    });

    it("saves progress once the video has been paused for one minute", async () => {
        vi.useFakeTimers();
        await renderPlayer();

        const video = host.querySelector("video")!;
        Object.defineProperty(video, "duration", { configurable: true, value: 180 });
        Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 42 });
        await act(async () => {
            video.dispatchEvent(new Event("pause", { bubbles: true }));
        });
        apiMocks.mutate.mockClear();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000);
        });

        expect(apiMocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ fileId: 401, position: 42 }));
    });

    it("seeks ten seconds on a phone double-tap and unlocks controls with a tap", async () => {
        setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)");
        await renderPlayer();

        const video = host.querySelector("video")!;
        Object.defineProperty(video, "duration", { configurable: true, value: 180 });
        Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 60 });
        vi.spyOn(video, "getBoundingClientRect").mockReturnValue({
            left: 0, right: 390, top: 0, bottom: 844, width: 390, height: 844,
            x: 0, y: 0, toJSON: () => ({}),
        } as DOMRect);

        await act(async () => {
            video.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40 }));
            await new Promise(resolve => setTimeout(resolve, 40));
            video.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40 }));
        });
        expect(video.currentTime).toBe(50);

        await act(async () => button("Lock controls")!.click());
        const handle = button("Unlock controls")!;
        expect(handle).not.toBeNull();
        await act(async () => {
            dispatchPointer(handle, "pointerdown", 1, 0, 0);
            dispatchPointer(handle, "pointerup", 1, 0, 0);
            handle.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        });
        expect(button("Unlock controls")).toBeNull();
    });

    it("temporarily plays at 2x when a phone surface is held", async () => {
        vi.useFakeTimers();
        setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)");
        await renderPlayer();

        const video = host.querySelector("video")!;
        Object.defineProperty(video, "readyState", { configurable: true, value: 2 });
        vi.spyOn(video, "getBoundingClientRect").mockReturnValue({
            left: 0, right: 390, top: 0, bottom: 844, width: 390, height: 844,
            x: 0, y: 0, toJSON: () => ({}),
        } as DOMRect);
        await act(async () => {
            video.dispatchEvent(new Event("play", { bubbles: true }));
            video.dispatchEvent(new Event("playing", { bubbles: true }));
        });
        expect(video.src).not.toBe("");
        expect(button("Pause")).not.toBeNull();

        await act(async () => {
            dispatchPointer(video, "pointerdown", 7, 190, 420);
            await vi.advanceTimersByTimeAsync(350);
        });
        expect(video.playbackRate).toBe(2);
        expect(host.textContent).toContain("2×");

        await act(async () => dispatchPointer(video, "pointerup", 7, 190, 420));
        expect(video.playbackRate).toBe(1);
        expect(host.textContent).not.toContain("2×");
    });

    it("keeps the exported prewarm helpers usable and returns a fresh cached session", async () => {
        vi.useFakeTimers();
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));

        prewarmPlayback(baseFile);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(220);
            for (let i = 0; i < 5; i += 1) await Promise.resolve();
        });

        expect(apiMocks.post).toHaveBeenCalledWith(
            "/playback/start",
            expect.objectContaining({ file_id: baseFile.id }),
        );
        expect(takePrewarm(baseFile.id)).toMatchObject({
            mode: "signed",
            beatSec: 20,
        });
        expect(takePrewarm(baseFile.id)).toBeNull();
    });
});

import { getDeviceId } from "../lib/device";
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

import MediaPlayer from "./MediaPlayer";
import { qk, queryClient, type TelegramFile } from "../lib/api";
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

async function renderPlayer(file = baseFile) {
    await act(async () => {
        useAppStore.setState({ previewFile: file, isPlayerMinimized: false });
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
    useAppStore.getState().setUser({ id: 1, role: "admin" });
    apiMocks.details = undefined;
    apiMocks.post.mockReset().mockResolvedValue({
        data: { stream_url: "/api/playback/stream?token=test", heartbeat_seconds: 20 },
    });
    apiMocks.get.mockReset().mockResolvedValue({ data: new Blob(["subtitle"]) });
    apiMocks.mutate.mockReset();
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    useAppStore.setState({ previewFile: null, isPlayerMinimized: false });
    localStorage.clear();
    setUserAgent(originalUserAgent);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

/* Advance fake time one second at a time, flushing React between steps, as a browser would. */
async function tickSeconds(seconds: number) {
    for (let i = 0; i < seconds; i += 1) {
        await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    }
}

describe("MediaPlayer account resume isolation", () => {
    async function loadMetadata() {
        const video = host.querySelector("video")!;
        vi.spyOn(video, "play").mockResolvedValue();
        Object.defineProperty(video, "duration", { configurable: true, value: 180 });
        await act(async () => video.dispatchEvent(new Event("loadedmetadata")));
        return video;
    }

    it("restores a local position only for its owner and discards unowned progress", async () => {
        const store = useAppStore.getState();
        localStorage.setItem("hearth_resume_v1", JSON.stringify({
            [baseFile.id]: { pos: 90, dur: 180, at: Date.now() },
        }));
        await renderPlayer();
        const firstVideo = await loadMetadata();
        expect(firstVideo.currentTime).toBe(0);
        expect(localStorage.getItem("hearth_resume_v1")).toBeNull();

        firstVideo.currentTime = 42;
        await act(async () => window.dispatchEvent(new Event("pagehide")));
        expect(apiMocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ position: 42 }));
        const { cancelToken } = apiMocks.mutate.mock.lastCall![0];
        expect(cancelToken.reason).toBeUndefined();
        apiMocks.mutate.mockClear();
        queryClient.setQueryData(qk.file(baseFile.id), { ...baseFile, last_pos: 42 });

        await act(async () => {
            store.clearAuth();
            store.setUser({ id: 2, role: "guest" });
            // A pagehide can still reach the old player before React runs its cleanup.
            window.dispatchEvent(new Event("pagehide"));
        });
        expect(cancelToken.reason).toBeDefined();
        expect(apiMocks.mutate).not.toHaveBeenCalled();
        expect(host.querySelector("video")).toBeNull();
        expect(queryClient.getQueryData(qk.file(baseFile.id))).toBeUndefined();

        await renderPlayer({ ...baseFile, last_pos: 12 });
        expect((await loadMetadata()).currentTime).toBe(12);

        await act(async () => {
            store.clearAuth();
            store.setUser({ id: 1, role: "admin" });
        });
        await renderPlayer();
        expect((await loadMetadata()).currentTime).toBe(42);
    });
});

describe("MediaPlayer approved W7 behavior", () => {
    it("shows one audio track as Original and lists every subtitle language", async () => {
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

        // O-49: a one-track file shows no audio selector at all.
        expect(host.querySelector('[aria-label="Audio tracks"]')).toBeNull();
        const subtitleOptions = host.querySelectorAll<HTMLButtonElement>(
            '[role="radiogroup"][aria-label="Subtitles"] [role="radio"]',
        );
        // Owner rule (27-12-2026): every subtitle is listed, not only English.
        expect([...subtitleOptions].map(option => option.textContent)).toEqual(["Off", "English", "Hindi"]);
    });

    it("removes minimize and exposes the info sheet as an info view", async () => {
        await renderPlayer();

        expect(button("Minimize")).toBeNull();
        await act(async () => button("File info")!.click());
        expect(host.querySelector('[data-hp-info="1"]')).not.toBeNull();
        expect(host.textContent).toContain("File info");
    });

    it("has no Quality control (U3.5.4.1) and persists the selected picture size", async () => {
        vi.useFakeTimers();
        await renderPlayer();
        await openSettings();

        expect(host.querySelector('[role="radiogroup"][aria-label="Quality"]')).toBeNull();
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
        // U3.5.8: the player uses the shared device id (lib/device.ts), which the backend requires to be 8+ characters.
        expect(getDeviceId().length).toBeGreaterThanOrEqual(8);
    });

    it("shows every audio track when multiple exist and lists every subtitle", async () => {
        apiMocks.details = {
            ...baseFile,
            audio_tracks: [
                { index: 0, label: "English", language: "en", channels: 2, default: true },
                { index: 1, label: "Japanese", language: "ja", channels: 2, default: false },
                { index: 2, label: "Hindi", language: "hi", channels: 2, default: false },
            ],
            subtitles: [{ id: 7, language: "en", label: "English captions" }],
        };
        await renderPlayer();
        await openSettings();

        // Owner rule (27-12-2026): every audio track is listed, Japanese included; every subtitle is listed.
        expect(host.querySelector('[aria-label="Audio tracks"]')?.textContent).toContain("Hindi");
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

        expect(host.querySelector('[aria-label="Audio tracks"]')).toBeNull();
        expect(host.textContent).not.toContain("English captions");
    });

    it("shows reconnecting state for a transient start failure", async () => {
        vi.useFakeTimers();
        apiMocks.post.mockReset().mockRejectedValue({
            response: { status: 503 },
        });
        await renderPlayer();

        // First failure: reconnecting, not the error card. The popup waits out the 4 s grace period.
        expect(host.querySelector('[role="alert"][aria-label="Playback error"]')).toBeNull();
        expect(host.textContent).not.toContain("Playback interrupted");
        await tickSeconds(4);
        expect(host.textContent).toContain("Playback interrupted");
        expect(host.querySelector(".hp-buffer-layer")).toBeNull();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1800);
        });
        expect(host.textContent).toContain("Restoring your session");
        expect(host.querySelector(".hp-buffer-layer")).toBeNull();

    });

    it("a slow first load shows a spinner, not the interrupted popup, while data keeps arriving", async () => {
        vi.useFakeTimers();
        await renderPlayer();
        const video = host.querySelector("video")!;
        // Without a source no stall timer runs, so the test would pass for the wrong reason.
        expect(video.getAttribute("src")).toBeTruthy();

        await act(async () => { video.dispatchEvent(new Event("waiting", { bubbles: true })); });
        // Check every second, not only at the end: a reconnect that starts and then recovers must still fail.
        for (let i = 0; i < 30; i += 1) {
            await tickSeconds(1);
            expect(host.textContent, `second ${i + 1}`).not.toContain("Playback interrupted");
            expect(host.textContent, `second ${i + 1}`).not.toContain("Reconnecting");
        }
        expect(host.querySelector(".hp-buffer-layer")).not.toBeNull();

        // Data is still arriving after 30 s: the start is slow, not dropped. The check re-arms instead of reconnecting.
        await act(async () => { video.dispatchEvent(new Event("progress", { bubbles: true })); });
        for (let i = 0; i < 30; i += 1) {
            await tickSeconds(1);
            expect(host.textContent, `after progress, second ${i + 1}`).not.toContain("Playback interrupted");
            expect(host.textContent, `after progress, second ${i + 1}`).not.toContain("Reconnecting");
        }
    });

    it("a stream that has started and then goes silent reconnects after 20 seconds", async () => {
        vi.useFakeTimers();
        await renderPlayer();
        const video = host.querySelector("video")!;

        await act(async () => { video.dispatchEvent(new Event("playing", { bubbles: true })); });
        await act(async () => { video.dispatchEvent(new Event("waiting", { bubbles: true })); });
        await tickSeconds(19);
        expect(host.textContent).not.toContain("Playback interrupted");

        // The 20 s limit (plus the 350 ms buffer debounce) has passed with no data: the reconnect starts.
        // The popup follows only after the 4 s grace period, so a recovery in that window shows nothing.
        await tickSeconds(2);
        expect(host.textContent).not.toContain("Playback interrupted");
        await tickSeconds(4);
        expect(host.textContent).toContain("Playback interrupted");
    });

    it("a viewer who paused is not interrupted while the buffer is idle", async () => {
        vi.useFakeTimers();
        await renderPlayer();
        const video = host.querySelector("video")!;

        await act(async () => { video.dispatchEvent(new Event("playing", { bubbles: true })); });
        await act(async () => { video.dispatchEvent(new Event("pause", { bubbles: true })); });
        await act(async () => { video.dispatchEvent(new Event("waiting", { bubbles: true })); });
        await tickSeconds(60);
        expect(host.textContent).not.toContain("Playback interrupted");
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
});

describe("MediaPlayer subtitle cache and session restart (27-12-2026 review)", () => {
    it("a subtitle that finishes loading after the player closed creates no object URL", async () => {
        let resolveLoad!: (value: { data: Blob }) => void;
        apiMocks.get.mockImplementation(() => new Promise(resolve => { resolveLoad = resolve; }));
        const createObjectURL = vi.fn(() => "blob:late");
        const revokeObjectURL = vi.fn();
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        Object.assign(URL, { createObjectURL, revokeObjectURL });
        try {
            apiMocks.details = {
                ...baseFile,
                audio_tracks: [],
                subtitles: [{ id: 7, language: "en", label: "English", source: "sidecar", default: false }],
            };
            await renderPlayer(); // the prefetch for track 7 is now in flight
            expect(apiMocks.get).toHaveBeenCalled();
            await act(async () => { root.render(null); }); // the viewer closes the player
            await act(async () => {
                resolveLoad({ data: new Blob(["cues"]) });
                for (let i = 0; i < 10; i += 1) await Promise.resolve();
            });
            expect(createObjectURL).not.toHaveBeenCalled();
        } finally {
            Object.assign(URL, { createObjectURL: originalCreate, revokeObjectURL: originalRevoke });
        }
    });

    it("a restarted session that stalls still recovers after the ended session's own pause", async () => {
        vi.useFakeTimers();
        let refuseHeartbeat = true;
        apiMocks.post.mockReset().mockImplementation(async (url: string) => {
            if (String(url).includes("heartbeat")) {
                if (refuseHeartbeat) throw { response: { status: 410 } }; // another device took the session
                return { data: {} };
            }
            return { data: { stream_url: "/api/playback/stream?token=test", heartbeat_seconds: 20 } };
        });
        apiMocks.details = { ...baseFile, audio_tracks: [], subtitles: [] };
        await renderPlayer();
        const video = host.querySelector("video")!;
        Object.defineProperty(video, "paused", { configurable: true, get: () => false });
        await act(async () => { video.dispatchEvent(new Event("playing", { bubbles: true })); });

        // The heartbeat is refused: the session ends and the player pauses itself.
        await tickSeconds(20);
        expect(host.textContent).toContain("Watch here again");
        // The browser reports that pause. It is the player's, not the viewer's.
        await act(async () => { video.dispatchEvent(new Event("pause", { bubbles: true })); });

        // The viewer restarts. The new session loads and then stalls before it plays.
        refuseHeartbeat = false;
        const restart = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Watch here again"));
        expect(restart).toBeDefined();
        await act(async () => { restart!.click(); });
        await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
        const restarted = host.querySelector("video")!;
        await act(async () => { restarted.dispatchEvent(new Event("waiting", { bubbles: true })); });

        // A stale pause must not exempt this stall: recovery starts after the first-load limit (45 s).
        await tickSeconds(50);
        expect(host.textContent).toMatch(/Playback interrupted|Reconnecting/);
    });
});

describe("MediaPlayer reconnect popup and pause save (27-12-2026 owner rule)", () => {
    async function startPlaying() {
        apiMocks.details = { ...baseFile, audio_tracks: [], subtitles: [] };
        await renderPlayer();
        const video = host.querySelector("video")!;
        await act(async () => { video.dispatchEvent(new Event("playing", { bubbles: true })); });
        return video;
    }

    async function networkError(video: HTMLVideoElement) {
        // The error handler probes the stream first; an offline probe fails at once, so the reconnect starts in this step.
        vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
        Object.defineProperty(video, "error", { configurable: true, get: () => ({ code: 2 }) });
        await act(async () => { video.dispatchEvent(new Event("error", { bubbles: true })); });
        await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
    }

    it("a short network hiccup that recovers shows no interrupted popup", async () => {
        vi.useFakeTimers();
        const video = await startPlaying();
        await networkError(video);
        // The overlay (popup or "Reconnecting") is absent during the grace period.
        await tickSeconds(2);
        expect(host.querySelector(".hp-reconnect")).toBeNull();
        // Playback resumes inside the grace period: the overlay never appears, so "Back on track" does not either.
        await act(async () => { video.dispatchEvent(new Event("playing", { bubbles: true })); });
        await tickSeconds(5);
        expect(host.querySelector(".hp-reconnect")).toBeNull();
        expect(host.textContent).not.toContain("Back on track");
    });

    it("a reconnect that does not recover still shows the interrupted popup after the grace period", async () => {
        vi.useFakeTimers();
        const video = await startPlaying();
        await networkError(video);
        await tickSeconds(3);
        expect(host.querySelector(".hp-reconnect")).toBeNull();
        await tickSeconds(2);
        expect(host.querySelector(".hp-reconnect")?.textContent).toContain("Playback interrupted");
    });

    it("a viewer's pause saves the position after 60 seconds", async () => {
        vi.useFakeTimers();
        const video = await startPlaying();
        Object.defineProperty(video, "currentTime", { configurable: true, get: () => 42 });
        Object.defineProperty(video, "duration", { configurable: true, get: () => 180 });
        await act(async () => { video.dispatchEvent(new Event("pause", { bubbles: true })); });
        // A pause also saves at once; the 60 s timer then saves the position again for a long pause.
        apiMocks.mutate.mockClear();

        await tickSeconds(59);
        expect(apiMocks.mutate).not.toHaveBeenCalled();
        await tickSeconds(2);
        expect(apiMocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ fileId: 401, position: 42 }));
    });
});

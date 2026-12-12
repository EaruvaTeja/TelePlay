/**
 * Hearth — MediaPlayer (TV-first, remote-first)
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS REVISION (TV / D-pad hardening)
 *  · CENTER CLICK FIX: the full-screen controls wrapper no longer swallows pointer
 *    events. The wrapper is click-through; only real buttons/sliders inside it are
 *    clickable (see PLAYER_CSS [data-hp-wrap]). Clicking the picture, the empty
 *    gradient areas or title text reaches <video onClick>; phone taps toggle controls,
 *    while non-phone surface taps keep toggling playback.
 *  · FOCUS RINGS: rings are drawn only while the user is driving with a remote /
 *    keyboard (root[data-hp-input="key"]). Any mouse/touch interaction flips the root
 *    to "pointer" and every ring disappears instantly. Rings use box-shadow (follows
 *    border-radius on every TV engine, never turns a round button into a square).
 *    After a pointer click on a bar button, focus returns to the player root so a
 *    stale focused button never lingers or steals Space/Enter.
 *  · BUFFERING: spinner only (no text, no "+Xs ahead"). Shown for the initial load,
 *    quality/audio restarts, and real stalls (readyState < HAVE_FUTURE_DATA for 350ms).
 *    `stalled` / `waiting` with a healthy buffer are ignored.
 *  · PERFORMANCE: the per-second clock and the seek flash live in tiny external stores
 *    → the player no longer re-renders on every timeupdate. Hold-to-seek is coalesced
 *    (leading + trailing, 120ms gate). One stable window key listener. Mouse-move
 *    reveal is throttled. Leaf components are memoized; handlers are referentially
 *    stable. Transitions list explicit properties instead of `transition-all`.
 *  · D-PAD: top row is now navigable left/right (it used to seek instead), volume
 *    slider no longer traps focus, no wrap-around on bars, spatial navigation in the
 *    settings panel and dialogs, Down scrolls the panel when no control is below,
 *    OK on the scrubber toggles play, the resume toast's "Start over" is reachable.
 *  · AUTO-HIDE: 3s inactivity timer, paused while settings are open, a dialog is
 *    showing, buffering, or the scrubber is being dragged. When it fires, focus moves
 *    off the hidden controls so OK/Enter toggles playback instead of a hidden button.
 *  · MINIMIZE: the <video> stays mounted (visually collapsed) so playback continues
 *    in the mini bar instead of being torn down.
 *
 * Kept: prewarmPlayback() instant start · settings relayout (Speed → Quality → Audio
 *       → Subtitles → Info) · crop button (key: c) · 480/720/1080 qualities · native /
 *       server audio · honest media errors · deduped progress · signed per-file /
 *       per-device tokens · 410 silent pause-renewal · 409 device-limit dialog ·
 *       full remote key map · minimize bar.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    FocusEvent as ReactFocusEvent,
    MouseEvent as ReactMouseEvent,
    PointerEvent as ReactPointerEvent,
    ReactNode,
    Ref,
    TouchEvent as ReactTouchEvent,
} from 'react';
import {
    ArrowLeft, AlertTriangle, Check, ChevronDown, ChevronRight, ChevronUp, Crop, FastForward,
    Film, Gauge, Info, Layers, Loader2, Maximize, Minimize, Monitor, Music,
    Lock, Minus, Pause, PictureInPicture2, Play, Plus, RectangleHorizontal, Rewind, RotateCcw,
    Settings, Smartphone, Sparkles, StretchHorizontal, Subtitles, Sun, Tablet, Tv, Users,
    Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { TelegramFile, formatDuration, useUpdateProgress, useFile, api } from '../lib/api';
import { useAppStore } from '../lib/store';
import { getDeviceKind } from '../lib/device';
import {
    isPhonePlayer,
    LOCK_HOLD_TO_UNLOCK_MS,
    calculateDragValue,
    classifyLockGesture,
    clampBrightness,
    clampVolume,
    getLockHoldProgress,
    getLockNotice,
    getLockedDragProgress,
    getLockedPlaybackAction,
    resolveSurfaceTap,
    selectDragSide,
    shouldAutoUnlockControlLock,
    shouldClaimVerticalDrag,
    shouldUnlockAfterLockHold,
    shouldUseDeviceVolumeButtons,
    shouldToggleLockedPlayback,
    shouldUseWebkitFullscreenFallback,
    sliderRatio,
    type PlayerDragSide,
    type LockNoticeAction,
} from '../lib/mobilePlayer';

/* ═══════════════════════════ Types & constants ═══════════════════════════ */

interface Rendition { label?: string; height: number; file_id: number }
type WebkitVideoElement = HTMLVideoElement & {
    webkitEnterFullscreen?: () => void;
    webkitExitFullscreen?: () => void;
};
interface AudioTrackMeta { index: number; label?: string; language?: string; codec?: string; default?: boolean }
interface SubtitleTrack { lang: string; label: string; url: string }

type PlayerFile = TelegramFile & {
    mime_type?: string | null;
    completed?: boolean;
    file_size?: number;
    width?: number | null;
    height?: number | null;
    subtitles?: SubtitleTrack[];
    renditions?: Rendition[];
    audio_tracks?: AudioTrackMeta[];
    audio_remux?: boolean;
};
interface ActiveDevice { device_id: string; label: string; file_id: number; role: string }
interface AudioTrackInfo { index: number; label: string; enabled: boolean }
interface InfoItem { k: string; v?: string; live?: () => string }
interface FlashState { dir: 1 | -1; total: number }
type Aspect = 'fit' | 'fill' | 'stretch';
type SessionPhase = 'starting' | 'ready' | 'limited' | 'ended' | 'error';
type ToastKind = 'info' | 'success' | 'error';
type Dir = 'left' | 'right' | 'up' | 'down';
type IconType = typeof Crop;
interface Prefs { volume: number; muted: boolean; brightness: number; rate: number; aspect: Aspect; subtitleLang: string }
interface GestureIndicatorState {
    kind: 'brightness' | 'volume';
    value: number;
    side: PlayerDragSide;
    visible: boolean;
    fadeMs: number;
    hintText?: string;
}
interface SurfaceGesture {
    pointerId: number;
    startX: number;
    startY: number;
    startValue: number;
    stageHeight: number;
    side: PlayerDragSide;
    controlsVisible: boolean;
    claimed: boolean;
    hintText?: string;
}
interface LockHandleGesture {
    pointerId: number;
    startX: number;
    startY: number;
}
type MutableRef<T> = { current: T | null };

const SPEEDS: readonly number[] = [0.5, 0.75, 1, 1.1, 1.2, 1.25, 1.35, 1.5, 1.75, 2];
const ASPECT_ORDER: Aspect[] = ['fit', 'fill', 'stretch'];
const ASPECT_META: Record<Aspect, { label: string; hint: string; icon: IconType }> = {
    fit: { label: 'Fit', hint: 'Whole picture', icon: RectangleHorizontal },
    fill: { label: 'Fill', hint: 'Crop to screen', icon: Crop },
    stretch: { label: 'Stretch', hint: 'Distort to fill', icon: StretchHorizontal },
};
const ASPECT_FIT: Record<Aspect, 'contain' | 'cover' | 'fill'> = { fit: 'contain', fill: 'cover', stretch: 'fill' };
const QUALITIES: { label: string; height: number }[] = [
    { label: '480p', height: 480 },
    { label: '720p', height: 720 },
    { label: '1080p', height: 1080 },
];
const PREFS_KEY = 'hearth_player_prefs';
const DEVICE_KEY = 'hearth_device_id';
const DEFAULT_PREFS: Prefs = { volume: 1, muted: false, brightness: 1, rate: 1, aspect: 'fit', subtitleLang: 'off' };

const HIDE_AFTER_MS = 3000;       // controls auto-hide
const BUFFER_DEBOUNCE_MS = 350;   // a stall must persist this long before the spinner shows
const SEEK_GATE_MS = 120;         // hold-to-seek coalescing window
const MOVE_THROTTLE_MS = 120;     // mouse-move → reveal throttle
const FOCUSABLE = 'button:not([disabled]), [role="slider"][tabindex="0"], a[href]';

const BTN_PRIMARY =
    'hp-focus inline-flex items-center justify-center gap-2 rounded-xl bg-[oklch(82%_0.11_256)] px-5 py-3 text-sm font-bold text-[oklch(17%_0.02_262)] ' +
    'shadow-[0_8px_30px_-6px_color-mix(in_oklab,oklch(60%_0.19_258)_55%,transparent)] transition-[background-color,transform] duration-150 hover:bg-[oklch(90%_0.07_256)] active:scale-[0.98]';
const BTN_GHOST =
    'hp-focus inline-flex items-center justify-center gap-2 rounded-xl border border-[oklch(38%_0.03_260)] bg-[oklch(26%_0.026_262)] px-5 py-3 ' +
    'text-sm font-semibold text-[oklch(96%_0.01_255)] transition-[background-color,border-color,transform] duration-150 hover:border-[color-mix(in_oklab,oklch(60%_0.19_258)_60%,transparent)] hover:bg-[oklch(30%_0.026_262)] active:scale-[0.98]';

const PLAYER_CSS = `
[data-hp-root]{-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;}

/* Focus: never drawn for pointer users. Drawn (box-shadow, radius-aware) only for remote / keyboard. */
[data-hp-root] .hp-focus,[data-hp-root] .hp-focus:focus{outline:none;}
[data-hp-root][data-hp-input="key"] .hp-focus:focus{outline:2px solid transparent;box-shadow:0 0 0 3px oklch(17% 0.02 262),0 0 0 6px oklch(82% 0.11 256);}
[data-hp-root][data-hp-input="key"] .hp-scrub:focus .hp-track{height:10px;}
[data-hp-root][data-hp-input="key"] .hp-scrub:focus .hp-thumb{transform:scale(1.25);}

/* Controls overlay is click-through; only real controls inside it take the pointer. */
[data-hp-root] [data-hp-wrap]{pointer-events:none;}
[data-hp-root] [data-hp-wrap][data-on="1"] button,
[data-hp-root] [data-hp-wrap][data-on="1"] [role="slider"]{pointer-events:auto;}
.hp-scroll{scrollbar-width:thin;scrollbar-color:oklch(38% 0.03 260) oklch(17% 0.02 262);}
.hp-scroll::-webkit-scrollbar{width:10px;}
.hp-scroll::-webkit-scrollbar-track{background:oklch(17% 0.02 262);border-radius:8px;}
.hp-scroll::-webkit-scrollbar-thumb{background:oklch(38% 0.03 260);border-radius:8px;border:2px solid oklch(17% 0.02 262);}
.hp-scroll::-webkit-scrollbar-thumb:hover{background:oklch(42% 0.16 260);}
@keyframes hpSpin{to{transform:rotate(360deg)}}
@keyframes hpFadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes hpScaleIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
@keyframes hpSlideIn{from{opacity:0;transform:translateX(24px)}to{opacity:1;transform:none}}
@keyframes hpGlow{0%,100%{box-shadow:0 0 0 0 color-mix(in oklab, oklch(60% 0.19 258) 30%, transparent)}50%{box-shadow:0 0 36px 6px color-mix(in oklab, oklch(60% 0.19 258) 22%, transparent)}}
.hp-fade-up{animation:hpFadeUp .2s ease-out backwards}
.hp-scale-in{animation:hpScaleIn .16s ease-out backwards}
.hp-slide-in{animation:hpSlideIn .2s ease-out backwards}
.hp-spin{animation:hpSpin .9s linear infinite}
.hp-glow{animation:hpGlow 2.4s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.hp-fade-up,.hp-scale-in,.hp-slide-in,.hp-glow{animation:none}}
`;

/* ═══════════════════════════════ Utilities ═══════════════════════════════ */

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const fmtTime = (s: number) => formatDuration(Number.isFinite(s) && s > 0 ? Math.floor(s) : 0);
const fmtBytes = (b?: number) => {
    if (!b || b <= 0) return '';
    if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
    if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(0)} MB`;
    return `${Math.round(b / 1024)} KB`;
};
const containerOf = (name: string, mime?: string | null) => {
    const m = /\.([a-z0-9]{2,4})$/i.exec(name || '');
    if (m) return m[1].toUpperCase();
    if (mime?.includes('matroska')) return 'MKV';
    if (mime?.startsWith('video/')) return mime.slice(6).toUpperCase();
    return 'MEDIA';
};
const axStatus = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;
const axDetail = (e: unknown) =>
    (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;

const resolveApiUrl = (path: string): string => {
    if (/^https?:\/\//i.test(path)) return path;
    const base = api.defaults.baseURL ?? '/api';
    const origin = /^https?:\/\//i.test(base) ? new URL(base).origin : window.location.origin;
    return new URL(path, origin).href;
};

function getDeviceId(): string {
    try {
        let id = localStorage.getItem(DEVICE_KEY);
        if (!id) {
            id = (crypto as { randomUUID?: () => string })?.randomUUID?.()
                ?? `d-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
            localStorage.setItem(DEVICE_KEY, id);
        }
        return id;
    } catch {
        return `d-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    }
}
function getDeviceLabel(): string {
    const ua = navigator.userAgent;
    if (/Tizen/i.test(ua)) return 'Samsung TV';
    if (/Web0S|webOS/i.test(ua)) return 'LG TV';
    if (/Android.*TV|AFT|BRAVIA|SMART-TV/i.test(ua)) return 'TV';
    if (/iPhone|Android.*Mobile/i.test(ua)) return 'Phone';
    if (/iPad|Tablet/i.test(ua)) return 'Tablet';
    return 'Computer';
}
const isTV = () => typeof navigator !== 'undefined'
    && /SMART-TV|Tizen|Web0S|HbbTV|BRAVIA|AFT|Android.*TV/i.test(navigator.userAgent);
const IS_TV = isTV();
const deviceIcon = (label: string) =>
    /tv|tizen|lg|bravia|fire/i.test(label) ? Tv
        : /phone|iphone|android/i.test(label) ? Smartphone
            : /tablet|ipad/i.test(label) ? Tablet : Monitor;

function loadPrefs(): Prefs {
    try {
        const raw = localStorage.getItem(PREFS_KEY);
        if (raw) {
            const p = JSON.parse(raw) as Partial<Prefs>;
            return {
                volume: clamp(Number(p.volume ?? 1), 0, 1),
                muted: !!p.muted,
                brightness: clampBrightness(Number(p.brightness ?? 1)),
                rate: SPEEDS.includes(Number(p.rate)) ? Number(p.rate) : 1,
                aspect: ASPECT_ORDER.includes(p.aspect as Aspect) ? (p.aspect as Aspect) : 'fit',
                subtitleLang: typeof p.subtitleLang === 'string' ? p.subtitleLang : 'off',
            };
        }
    } catch { /* private mode / old TV */ }
    return { ...DEFAULT_PREFS };
}

let roleCache: string | null = null;
let rolePromise: Promise<string> | null = null;
function fetchRole(): Promise<string> {
    if (roleCache) return Promise.resolve(roleCache);
    if (!rolePromise) {
        rolePromise = api.get('/auth/me')
            .then(({ data }) => {
                const r = (data as { role?: string; user?: { role?: string } })?.role
                    ?? (data as { user?: { role?: string } })?.user?.role ?? 'admin';
                roleCache = r === 'guest' ? 'guest' : 'admin';
                return roleCache;
            })
            .catch(() => { roleCache = 'admin'; return roleCache; });
    }
    return rolePromise;
}

const thumbCache = new Map<number, string>();
const thumbOrder: number[] = [];
function useThumbnail(fileId: number, url?: string | null): string | null {
    const [src, setSrc] = useState<string | null>(() => thumbCache.get(fileId) ?? null);
    useEffect(() => {
        let live = true;
        const cached = thumbCache.get(fileId);
        if (cached) { setSrc(cached); return; }
        if (!url) { setSrc(null); return; }
        api.get(resolveApiUrl(url), { responseType: 'blob' })
            .then(({ data }) => {
                if (!live) return;
                const u = URL.createObjectURL(data as Blob);
                thumbCache.set(fileId, u);
                thumbOrder.push(fileId);
                if (thumbOrder.length > 24) {
                    const old = thumbOrder.shift();
                    if (old !== undefined) {
                        const ou = thumbCache.get(old);
                        if (ou) URL.revokeObjectURL(ou);
                        thumbCache.delete(old);
                    }
                }
                setSrc(u);
            })
            .catch(() => { if (live) setSrc(null); });
        return () => { live = false; };
    }, [fileId, url]);
    return src;
}

function stopPlaybackRequest(deviceId: string) {
    try {
        const token = localStorage.getItem('access_token');
        void fetch(resolveApiUrl('/api/playback/stop'), {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ device_id: deviceId }),
        }).catch(() => { /* best effort */ });
    } catch { /* best effort */ }
}

/** End of the buffered range that contains the playhead (0 when nothing is buffered there). */
function bufferedEndOf(v: HTMLVideoElement): number {
    const b = v.buffered;
    for (let i = 0; i < b.length; i++) {
        if (b.start(i) <= v.currentTime + 0.05 && b.end(i) >= v.currentTime) return b.end(i);
    }
    return 0;
}

/* ── Tiny external store: lets a leaf component tick every second without re-rendering the player ── */

interface Store<T> { get: () => T; set: (v: T) => void; subscribe: (fn: (v: T) => void) => () => void }

function createStore<T>(initial: T): Store<T> {
    let value = initial;
    const subs = new Set<(v: T) => void>();
    return {
        get: () => value,
        set: (v) => {
            if (Object.is(v, value)) return;
            value = v;
            subs.forEach(fn => fn(v));
        },
        subscribe: (fn) => {
            subs.add(fn);
            return () => { subs.delete(fn); };
        },
    };
}

function useStoreValue<T>(store: Store<T>): T {
    const [v, setV] = useState<T>(store.get);
    useEffect(() => {
        setV(store.get());
        return store.subscribe(setV);
    }, [store]);
    return v;
}

/** A callback with a permanent identity that always runs the latest closure. */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    const ref = useRef(fn);
    ref.current = fn;
    return useCallback((...args: A) => ref.current(...args), []);
}

/* ── Remote / D-pad navigation helpers ── */

function dirOf(k: string): Dir | null {
    switch (k) {
        case 'ArrowLeft': return 'left';
        case 'ArrowRight': return 'right';
        case 'ArrowUp': return 'up';
        case 'ArrowDown': return 'down';
        default: return null;
    }
}

function focusablesIn(root: HTMLElement | null): HTMLElement[] {
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.getClientRects().length > 0);
}

/** Linear move that wraps (Tab behaviour inside modal surfaces). */
function stepWrap(root: HTMLElement | null, dir: 1 | -1) {
    const items = focusablesIn(root);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + dir + items.length) % items.length]?.focus();
}

/** Linear move that stops at the ends (bars). */
function stepLinear(root: HTMLElement | null, dir: 1 | -1) {
    const items = focusablesIn(root);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) { items[dir > 0 ? 0 : items.length - 1].focus(); return; }
    items[clamp(i + dir, 0, items.length - 1)].focus();
}

/** Geometric focus move: picks the nearest control in the pressed direction. Returns false if there is none. */
function spatialMove(root: HTMLElement | null, dir: Dir): boolean {
    const items = focusablesIn(root);
    if (!items.length) return false;
    const cur = document.activeElement as HTMLElement | null;
    if (!cur || !items.includes(cur)) { items[0].focus(); return true; }
    const c = cur.getBoundingClientRect();
    const cx = c.left + c.width / 2;
    const cy = c.top + c.height / 2;
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of items) {
        if (el === cur) continue;
        const r = el.getBoundingClientRect();
        const dx = r.left + r.width / 2 - cx;
        const dy = r.top + r.height / 2 - cy;
        let score: number;
        if (dir === 'left' || dir === 'right') {
            if (dir === 'right' ? dx <= 2 : dx >= -2) continue;
            if (Math.abs(dy) > Math.max(c.height, r.height) * 0.6) continue; // stay in the row
            score = Math.abs(dx) + Math.abs(dy) * 3;
        } else {
            if (dir === 'down' ? dy <= 2 : dy >= -2) continue;
            score = Math.abs(dy) + Math.abs(dx) * 1.5;
        }
        if (score < bestScore) { bestScore = score; best = el; }
    }
    if (!best) return false;
    best.focus();
    return true;
}

function scrollPanel(root: HTMLElement | null, dir: 1 | -1) {
    const sc = root?.querySelector<HTMLElement>('.hp-scroll');
    if (sc) sc.scrollTop += dir * 160;
}

/* ═══════════════════ P1 · Pre-warm (import from the grid) ═══════════════════ */

interface PrewarmEntry { src: string; mode: 'signed' | 'legacy'; beatSec: number; at: number }
const PREWARM_TTL = 4 * 60 * 1000;
const prewarmCache = new Map<number, PrewarmEntry>();
let prewarmTimer: ReturnType<typeof setTimeout> | null = null;
let prewarmTarget: number | null = null;

function freshPrewarm(fileId: number): PrewarmEntry | null {
    const hit = prewarmCache.get(fileId);
    if (!hit) return null;
    if (Date.now() - hit.at > PREWARM_TTL) { prewarmCache.delete(fileId); return null; }
    return hit;
}

export function takePrewarm(fileId: number): PrewarmEntry | null {
    const hit = freshPrewarm(fileId);
    if (hit) prewarmCache.delete(fileId);
    return hit;
}

export function clearPrewarm(): void {
    prewarmCache.clear();
    prewarmTarget = null;
    if (prewarmTimer) { clearTimeout(prewarmTimer); prewarmTimer = null; }
}

export function prewarmPlayback(file: TelegramFile): void {
    if (!file?.id || freshPrewarm(file.id)) return;
    prewarmTarget = file.id;
    if (prewarmTimer) clearTimeout(prewarmTimer);
    prewarmTimer = setTimeout(() => {
        prewarmTimer = null;
        void doPrewarm(file);
    }, 220);
}

async function doPrewarm(file: TelegramFile): Promise<void> {
    if (prewarmTarget !== file.id || freshPrewarm(file.id)) return;
    try {
        const { data } = await api.post('/playback/start', {
            file_id: file.id, device_id: getDeviceId(), device_label: getDeviceLabel(),
        });
        const d = data as { stream_url?: string; heartbeat_seconds?: number };
        if (!d?.stream_url || prewarmTarget !== file.id) return;
        const entry: PrewarmEntry = {
            src: resolveApiUrl(d.stream_url),
            mode: 'signed',
            beatSec: clamp(Number(d.heartbeat_seconds) || 20, 5, 60),
            at: Date.now(),
        };
        prewarmCache.set(file.id, entry);
        while (prewarmCache.size > 4) {
            const oldest = prewarmCache.keys().next().value as number | undefined;
            if (oldest === undefined) break;
            prewarmCache.delete(oldest);
        }
        void fetch(entry.src, { headers: { Range: 'bytes=0-1' } }).catch(() => { /* best effort */ });
    } catch {
        /* pre-warm is opportunistic — never surface an error for it */
    }
}

/* ═════════════════ Playback session (start / heartbeat / limit) ═════════════════ */

interface PlaybackSession {
    phase: SessionPhase;
    src: string | null;
    mode: 'signed' | 'legacy';
    active: ActiveDevice[];
    error: string | null;
    deviceId: string;
    retry: () => void;
}

function usePlaybackSession(
    fileId: number,
    legacyUrl: string | null | undefined,
    audioIndex: number | null,
    isPlaying: boolean,
    isPaused: () => boolean,
): PlaybackSession {
    const [attempt, setAttempt] = useState(0);
    const [phase, setPhase] = useState<SessionPhase>('starting');
    const [src, setSrc] = useState<string | null>(null);
    const [mode, setMode] = useState<'signed' | 'legacy'>('signed');
    const [active, setActive] = useState<ActiveDevice[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [beatSec, setBeatSec] = useState(20);
    const deviceId = useRef(getDeviceId()).current;
    const modeRef = useRef(mode);
    modeRef.current = mode;

    useEffect(() => {
        let cancelled = false;
        setError(null);

        const withAudio = (url: string) =>
            audioIndex && audioIndex > 0 ? `${url}${url.includes('?') ? '&' : '?'}audio=${audioIndex}` : url;

        const warm = audioIndex ? null : takePrewarm(fileId);
        if (warm) {
            setMode(warm.mode);
            setBeatSec(warm.beatSec);
            setSrc(warm.src);
            setPhase('ready');
            return () => { cancelled = true; };
        }

        setPhase('starting'); setSrc(null);
        (async () => {
            try {
                const { data } = await api.post('/playback/start', {
                    file_id: fileId, device_id: deviceId, device_label: getDeviceLabel(),
                });
                if (cancelled) return;
                const d = data as { stream_url?: string; heartbeat_seconds?: number };
                if (!d?.stream_url) throw new Error('missing stream_url');
                setMode('signed');
                setBeatSec(clamp(Number(d.heartbeat_seconds) || 20, 5, 60));
                setSrc(withAudio(resolveApiUrl(d.stream_url)));
                setPhase('ready');
            } catch (err) {
                if (cancelled) return;
                const status = axStatus(err);
                const detail = axDetail(err);
                if (status === 409 && typeof detail === 'object' && detail
                    && (detail as { code?: string }).code === 'DEVICE_LIMIT') {
                    setActive(((detail as { active?: ActiveDevice[] }).active) ?? []);
                    setPhase('limited');
                    return;
                }
                const routeMissing = status === 405
                    || (status === 404 && (typeof detail !== 'string' || detail === 'Not Found'));
                if (routeMissing && legacyUrl) {
                    const token = localStorage.getItem('access_token') ?? '';
                    const sep = legacyUrl.includes('?') ? '&' : '?';
                    setMode('legacy');
                    setSrc(withAudio(resolveApiUrl(`${legacyUrl}${sep}token=${encodeURIComponent(token)}`)));
                    setPhase('ready');
                    return;
                }
                if (status === 404) setError('This file is no longer in the library. It may have been deleted from Telegram.');
                else if (status === 401) setError('Your sign-in expired. Close the player and sign in again.');
                else if (status === 503) setError('Telegram is not reachable right now. Nothing was lost — try again in a moment.');
                else setError('Could not start playback. Check your connection and try again.');
                setPhase('error');
            }
        })();
        return () => { cancelled = true; };
    }, [fileId, attempt, deviceId, legacyUrl, audioIndex]);

    useEffect(() => () => {
        if (modeRef.current === 'signed') stopPlaybackRequest(deviceId);
    }, [deviceId]);

    useEffect(() => {
        if (mode !== 'signed' || phase !== 'ready') return;

        // Only heartbeat while actually playing (a paused session is allowed to lapse).
        if (!isPlaying) return;

        const iv = setInterval(async () => {
            try {
                await api.post('/playback/heartbeat', { device_id: deviceId, file_id: fileId });
            } catch (err) {
                if (axStatus(err) === 410) {
                    // If the video is paused, the session just expired naturally:
                    // silently renew it instead of showing the "taken over" card.
                    if (isPaused()) {
                        api.post('/playback/start', {
                            file_id: fileId,
                            device_id: deviceId,
                            device_label: getDeviceLabel(),
                        }).catch(() => { /* fire and forget renewal */ });
                        return;
                    }
                    setPhase('ended');
                }
            }
        }, beatSec * 1000);

        return () => clearInterval(iv);
    }, [mode, phase, beatSec, fileId, deviceId, isPlaying, isPaused]);

    const retry = useCallback(() => setAttempt(a => a + 1), []);
    return { phase, src, mode, active, error, deviceId, retry };
}

/* ═══════════════════════════════ UI atoms ═══════════════════════════════ */

function HearthMark() {
    return (
        <div className="flex items-center gap-2.5">
            <span className="hp-glow relative inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-[oklch(60%_0.19_258)] to-[oklch(42%_0.16_260)]">
                <span className="h-3.5 w-3.5 rounded-full bg-[oklch(17%_0.02_262)]" />
                <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[oklch(82%_0.11_256)]" />
            </span>
            <span className="text-2xl font-black tracking-tight text-[oklch(96%_0.01_255)]">Hearth</span>
        </div>
    );
}

/** Memoized: icon is passed as a component reference so props stay referentially stable between renders. */
const IconBtn = memo(function IconBtn({ label, onClick, icon: Icon, iconClass = 'h-5 w-5', refEl, active = false, badge = false, compact = false, className = '' }: {
    label: string;
    onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
    icon: IconType;
    iconClass?: string;
    refEl?: Ref<HTMLButtonElement>;
    active?: boolean;
    badge?: boolean;
    compact?: boolean;
    className?: string;
}) {
    return (
        <button
            type="button" ref={refEl} aria-label={label} title={label} onClick={onClick}
            className={`hp-focus relative inline-flex ${compact ? 'h-10 w-10 sm:h-11 sm:w-11' : 'h-11 w-11'} shrink-0 items-center justify-center rounded-xl transition-[background-color,color,transform] duration-150 active:scale-90 ${
                active ? 'bg-[color-mix(in_oklab,oklch(60%_0.19_258)_20%,transparent)] text-[oklch(82%_0.11_256)]' : 'text-[color-mix(in_oklab,oklch(96%_0.01_255)_85%,transparent)] hover:bg-white/10 hover:text-white'
            } ${className}`}
        >
            <Icon className={iconClass} />
            {badge && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[oklch(82%_0.11_256)]" />}
        </button>
    );
});

interface GestureIndicatorProps {
    kind: 'brightness' | 'volume';
    value: number;
    side: PlayerDragSide;
    visible: boolean;
    hintText?: string;
    fadeMs: number;
}

function GestureIndicator({ kind, value, side, visible, hintText, fadeMs }: GestureIndicatorProps) {
    const Icon = kind === 'brightness'
        ? Sun
        : value <= 0 ? VolumeX : value < 0.5 ? Volume1 : Volume2;
    const horizontalOffset = Math.max(64, (typeof window === 'undefined' ? 0 : window.innerWidth) * 0.14);
    const sidePosition = side === 'left' ? { left: horizontalOffset } : { right: horizontalOffset };

    return (
        <div
            aria-hidden={!visible}
            className="pointer-events-none absolute top-1/2 z-[60] flex w-12 -translate-y-1/2 flex-col items-center gap-2 rounded-full border px-2.5 py-3 shadow-lg transition-opacity ease-out"
            style={{
                ...sidePosition,
                opacity: visible ? 1 : 0,
                transitionDuration: `${fadeMs}ms`,
                backgroundColor: 'rgba(0,0,0,0.45)',
                borderColor: 'rgba(255,255,255,0.15)',
                color: 'rgba(255,255,255,0.85)',
            }}
        >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            {hintText ? (
                <span className="text-center text-[10px] leading-tight">{hintText}</span>
            ) : (
                <>
                    <div className="relative h-20 w-1.5 overflow-hidden rounded-full bg-white/20">
                        <div
                            className="absolute inset-x-0 bottom-0 rounded-full bg-white/85"
                            style={{ height: `${value * 100}%` }}
                        />
                    </div>
                    <span className="text-[10px] leading-none">{Math.round(value * 100)}%</span>
                </>
            )}
        </div>
    );
}

function Chip({ selected, onClick, children, autofocus = false, disabled = false, title }: {
    selected: boolean; onClick: () => void; children: ReactNode;
    autofocus?: boolean; disabled?: boolean; title?: string;
}) {
    return (
        <button
            type="button" onClick={onClick} aria-pressed={selected} disabled={disabled} title={title}
            data-hp-autofocus={autofocus || undefined}
            className={`hp-focus inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-semibold transition-[background-color,border-color,color] duration-150 ${
                disabled
                    ? 'cursor-not-allowed border-[oklch(26%_0.026_262)] bg-[oklch(17%_0.02_262)] text-[oklch(42%_0.02_258)]'
                    : selected
                        ? 'border-[oklch(60%_0.19_258)] bg-[color-mix(in_oklab,oklch(60%_0.19_258)_15%,transparent)] text-[oklch(82%_0.11_256)]'
                        : 'border-[oklch(38%_0.03_260)] bg-[oklch(21%_0.024_262)] text-[oklch(84%_0.015_256)] hover:border-[color-mix(in_oklab,oklch(60%_0.19_258)_50%,transparent)] hover:text-white'
            }`}
        >
            {children}
        </button>
    );
}

function SectionTitle({ icon: Icon, children }: { icon: typeof Gauge; children: ReactNode }) {
    return (
        <h3 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[oklch(70%_0.02_258)]">
            <Icon className="h-4 w-4 text-[oklch(60%_0.19_258)]" /> {children}
        </h3>
    );
}

/** Value that refreshes once a second on its own (only while mounted) — keeps the player itself idle. */
const LiveValue = memo(function LiveValue({ read }: { read: () => string }) {
    const [v, setV] = useState<string>(read);
    useEffect(() => {
        const id = setInterval(() => setV(read()), 1000);
        return () => clearInterval(id);
    }, [read]);
    return <>{v}</>;
});

function InfoRow({ item }: { item: InfoItem }) {
    return (
        <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
            <dt className="shrink-0 text-[oklch(70%_0.02_258)]">{item.k}</dt>
            <dd className="truncate text-right font-semibold text-[oklch(96%_0.01_255)]">
                {item.live ? <LiveValue read={item.live} /> : item.v}
            </dd>
        </div>
    );
}

function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'warn' }) {
    return (
        <p className={`mt-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
            tone === 'warn'
                ? 'border-[color-mix(in_oklab,oklch(82%_0.12_75)_25%,transparent)] bg-[color-mix(in_oklab,oklch(82%_0.12_75)_10%,transparent)] text-[color-mix(in_oklab,oklch(82%_0.12_75)_90%,transparent)]'
                : 'border-[oklch(26%_0.026_262)] bg-[oklch(21%_0.024_262)] text-[oklch(70%_0.02_258)]'
        }`}>
            {children}
        </p>
    );
}

/** Elapsed-time text. Subscribes to the clock store, so only this node re-renders each second. */
const TimeText = memo(function TimeText({ store }: { store: Store<number> }) {
    const s = useStoreValue(store);
    return <>{fmtTime(s)}</>;
});

/** ±Ns flash while seeking. Own store → hold-to-seek never re-renders the player. */
const SeekFlash = memo(function SeekFlash({ store }: { store: Store<FlashState | null> }) {
    const f = useStoreValue(store);
    if (!f) return null;
    return (
        <div className={`pointer-events-none absolute top-1/2 z-30 -translate-y-1/2 ${f.dir < 0 ? 'left-[10%]' : 'right-[10%]'}`}>
            <div className="hp-scale-in flex flex-col items-center gap-1 rounded-2xl bg-black/65 px-5 py-3">
                {f.dir < 0 ? <Rewind className="h-9 w-9 text-[oklch(82%_0.11_256)]" /> : <FastForward className="h-9 w-9 text-[oklch(82%_0.11_256)]" />}
                <span className="font-mono text-sm font-bold text-[oklch(96%_0.01_255)]">
                    {f.dir < 0 ? '−' : '+'}{f.total}s
                </span>
            </div>
        </div>
    );
});

/* ═══════════════════════════ Scrubber ═══════════════════════════ */

const Scrubber = memo(function Scrubber({ duration, secStore, disabled, fillRef, bufRef, thumbRef, scrubberRef, onSeek, onDragState }: {
    duration: number; secStore: Store<number>; disabled?: boolean;
    fillRef: MutableRef<HTMLDivElement>; bufRef: MutableRef<HTMLDivElement>; thumbRef: MutableRef<HTMLDivElement>;
    scrubberRef: MutableRef<HTMLDivElement>;
    onSeek: (t: number) => void; onDragState: (dragging: boolean) => void;
}) {
    const sec = useStoreValue(secStore);
    const trackRef = useRef<HTMLDivElement>(null);
    const draggingRef = useRef(false);
    const [preview, setPreview] = useState<number | null>(null);

    const ratioAt = (clientX: number, clientY: number) => {
        const r = trackRef.current?.getBoundingClientRect();
        if (!r) return 0;
        return sliderRatio(r, clientX, clientY, false);
    };
    const paint = (t: number) => {
        const r = duration > 0 ? clamp(t / duration, 0, 1) : 0;
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${r})`;
        if (thumbRef.current) thumbRef.current.style.left = `${r * 100}%`;
    };
    const down = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (disabled || duration <= 0) return;
        e.preventDefault();
        scrubberRef.current?.focus();
        draggingRef.current = true;
        onDragState(true);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older WebViews */ }
        const t = ratioAt(e.clientX, e.clientY) * duration;
        setPreview(t); paint(t);
    };
    const move = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current) return;
        const t = ratioAt(e.clientX, e.clientY) * duration;
        setPreview(t); paint(t);
    };
    const up = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        onDragState(false);
        const t = ratioAt(e.clientX, e.clientY) * duration;
        setPreview(null);
        onSeek(t);
    };
    const cancel = () => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        onDragState(false);
        setPreview(null);
    };

    const shown = preview ?? sec;
    const pct = duration > 0 ? clamp(shown / duration, 0, 1) : 0;

    return (
        <div
            ref={scrubberRef} data-hp-scrubber data-hp-controls
            role="slider" tabIndex={disabled ? -1 : 0} aria-label="Seek"
            aria-valuemin={0} aria-valuemax={Math.max(0, Math.floor(duration))}
            aria-valuenow={Math.floor(shown)}
            aria-valuetext={`${fmtTime(shown)} of ${fmtTime(duration)}`}
            className="hp-focus hp-scrub group relative flex-1 cursor-pointer select-none py-3"
            style={{ touchAction: 'none' }}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
        >
            <div ref={trackRef} className="hp-track relative h-1.5 rounded-full bg-white/15 transition-[height] duration-150 group-hover:h-2.5">
                <div ref={bufRef} className="absolute inset-0 origin-left rounded-full bg-white/25" style={{ transform: 'scaleX(0)' }} />
                <div ref={fillRef} className="absolute inset-0 origin-left rounded-full bg-gradient-to-r from-[oklch(42%_0.16_260)] via-[oklch(60%_0.19_258)] to-[oklch(82%_0.11_256)]" style={{ transform: 'scaleX(0)' }} />
                <div ref={thumbRef} className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: '0%' }}>
                    <div className="hp-thumb h-4 w-4 rounded-full bg-white shadow-[0_0_0_4px_color-mix(in_oklab,oklch(60%_0.19_258)_35%,transparent),0_2px_10px_rgba(0,0,0,0.6)] transition-transform duration-150 group-hover:scale-125" />
                </div>
                {preview !== null && (
                    <div
                        className="absolute -top-9 z-20 -translate-x-1/2 rounded-lg border border-[oklch(38%_0.03_260)] bg-[oklch(17%_0.02_262)] px-2.5 py-1 font-mono text-xs font-bold text-[oklch(82%_0.11_256)] shadow-xl"
                        style={{ left: `${clamp(pct * 100, 4, 96)}%` }}
                    >
                        {fmtTime(preview)}
                    </div>
                )}
            </div>
        </div>
    );
});

/* ═══════════════════ Settings: Speed → Quality → Audio → Subs → Info ═══════════════════ */

interface QualityOption { label: string; height: number; fileId: number | null }

const SettingsPanel = memo(function SettingsPanel({
    panelRef, onClose, prefs, onRate,
    qualities, currentQuality, onQuality, canPrepare, onPrepare, preparing,
    nativeAudio, serverAudio, audioRemux, currentAudio, onNativeAudio, onServerAudio,
    subs, onSubtitle, info,
}: {
    panelRef: MutableRef<HTMLDivElement>;
    onClose: () => void;
    prefs: Prefs;
    onRate: (r: number) => void;
    qualities: QualityOption[];
    currentQuality: number;
    onQuality: (height: number, fileId: number | null) => void;
    canPrepare: boolean;
    onPrepare: () => void;
    preparing: boolean;
    nativeAudio: AudioTrackInfo[];
    serverAudio: AudioTrackMeta[];
    audioRemux: boolean;
    currentAudio: number;
    onNativeAudio: (index: number) => void;
    onServerAudio: (index: number) => void;
    subs: SubtitleTrack[];
    onSubtitle: (lang: string) => void;
    info: InfoItem[];
}) {
    const anyLower = qualities.some(q => q.height < 1080 && q.fileId !== null);
    return (
        <div className="absolute inset-0 z-[120]">
            <div className="pointer-events-auto absolute inset-0 bg-black/55" onClick={onClose} aria-hidden="true" />
            <div
                ref={panelRef} role="dialog" aria-modal="true" aria-label="Player settings"
                className="hp-slide-in pointer-events-auto absolute inset-y-0 right-0 flex w-[min(400px,94vw)] flex-col border-l border-[oklch(26%_0.026_262)] bg-[oklch(17%_0.02_262)] shadow-[-30px_0_60px_rgba(0,0,0,0.55)]"
            >
                <div className="flex items-center justify-between border-b border-[oklch(26%_0.026_262)] px-5 py-4">
                    <h2 className="flex items-center gap-2 text-lg font-bold text-[oklch(96%_0.01_255)]">
                        <Settings className="h-5 w-5 text-[oklch(60%_0.19_258)]" /> Settings
                    </h2>
                    <IconBtn label="Close settings" onClick={onClose} icon={X} />
                </div>

                <div className="hp-scroll flex-1 space-y-7 overflow-y-auto px-5 py-5">
                    <section>
                        <SectionTitle icon={Gauge}>Speed</SectionTitle>
                        <div className="flex flex-wrap gap-2">
                            {SPEEDS.map(s => (
                                <Chip key={s} selected={prefs.rate === s} autofocus={prefs.rate === s} onClick={() => onRate(s)}>
                                    {prefs.rate === s && <Check className="h-3.5 w-3.5" />}{s}×
                                </Chip>
                            ))}
                        </div>
                    </section>

                    <section>
                        <SectionTitle icon={Layers}>Quality</SectionTitle>
                        <div className="grid grid-cols-3 gap-2">
                            {qualities.map(q => {
                                const available = q.fileId !== null;
                                const sel = currentQuality === q.height;
                                return (
                                    <button
                                        key={q.height} type="button" disabled={!available}
                                        aria-pressed={sel}
                                        title={available ? `${q.label}${q.height === 1080 ? ' — original' : ''}` : `${q.label} has not been prepared for this video`}
                                        onClick={() => onQuality(q.height, q.fileId)}
                                        className={`hp-focus flex flex-col items-center gap-1 rounded-xl border px-2 py-3 transition-[background-color,border-color,color] duration-150 ${
                                            !available
                                                ? 'cursor-not-allowed border-[oklch(26%_0.026_262)] bg-[oklch(17%_0.02_262)] text-[oklch(42%_0.02_258)]'
                                                : sel
                                                    ? 'border-[oklch(60%_0.19_258)] bg-[color-mix(in_oklab,oklch(60%_0.19_258)_15%,transparent)] text-[oklch(82%_0.11_256)]'
                                                    : 'border-[oklch(38%_0.03_260)] bg-[oklch(21%_0.024_262)] text-[oklch(84%_0.015_256)] hover:border-[color-mix(in_oklab,oklch(60%_0.19_258)_50%,transparent)] hover:text-white'
                                        }`}
                                    >
                                        <span className="text-sm font-bold">{q.label}</span>
                                        <span className="text-[10px] text-[oklch(70%_0.02_258)]">
                                            {q.height === 1080 ? 'Original' : available ? 'Ready' : 'Not prepared'}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        {!anyLower && (
                            <>
                                <Note>
                                    Only the original is stored on Telegram. Lower qualities must be prepared once on the
                                    server — they are never re-encoded on the fly.
                                </Note>
                                {canPrepare && (
                                    <button
                                        type="button" onClick={onPrepare} disabled={preparing}
                                        className="hp-focus mt-2 inline-flex items-center gap-2 rounded-xl border border-[color-mix(in_oklab,oklch(60%_0.19_258)_40%,transparent)] bg-[color-mix(in_oklab,oklch(60%_0.19_258)_10%,transparent)] px-3.5 py-2 text-xs font-bold text-[oklch(82%_0.11_256)] transition-[background-color] duration-150 hover:bg-[color-mix(in_oklab,oklch(60%_0.19_258)_20%,transparent)] disabled:opacity-50"
                                    >
                                        {preparing ? <Loader2 className="hp-spin h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                                        {preparing ? 'Requesting…' : 'Prepare 480p / 720p'}
                                    </button>
                                )}
                            </>
                        )}
                    </section>

                    <section>
                        <SectionTitle icon={Music}>Audio</SectionTitle>
                        {nativeAudio.length > 1 ? (
                            <div className="flex flex-wrap gap-2">
                                {nativeAudio.map(t => (
                                    <Chip key={t.index} selected={t.enabled} onClick={() => onNativeAudio(t.index)}>
                                        {t.enabled && <Check className="h-3.5 w-3.5" />}{t.label}
                                    </Chip>
                                ))}
                            </div>
                        ) : serverAudio.length > 1 ? (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    {serverAudio.map(t => {
                                        const label = t.label || t.language || `Track ${t.index + 1}`;
                                        const sel = currentAudio === t.index;
                                        return (
                                            <Chip
                                                key={t.index} selected={sel} disabled={!audioRemux}
                                                title={audioRemux ? label : 'This browser cannot switch tracks; server remux is not enabled yet'}
                                                onClick={() => onServerAudio(t.index)}
                                            >
                                                {sel && <Check className="h-3.5 w-3.5" />}
                                                {label}{t.codec ? ` · ${t.codec}` : ''}
                                            </Chip>
                                        );
                                    })}
                                </div>
                                {!audioRemux && (
                                    <Note tone="warn">
                                        This browser cannot switch embedded audio tracks itself. Choosing another track needs
                                        the server to remux it (video untouched, audio converted) — that pipeline is not enabled yet.
                                    </Note>
                                )}
                            </>
                        ) : (
                            <Note>This file has a single audio track.</Note>
                        )}
                    </section>

                    <section>
                        <SectionTitle icon={Subtitles}>Subtitles</SectionTitle>
                        {subs.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                                <Chip selected={prefs.subtitleLang === 'off'} onClick={() => onSubtitle('off')}>Off</Chip>
                                {subs.map(s => (
                                    <Chip key={s.lang} selected={prefs.subtitleLang === s.lang} onClick={() => onSubtitle(s.lang)}>
                                        {prefs.subtitleLang === s.lang && <Check className="h-3.5 w-3.5" />}{s.label || s.lang}
                                    </Chip>
                                ))}
                            </div>
                        ) : (
                            <Note>
                                No subtitles for this file. Send a sidecar <span className="font-mono text-[oklch(84%_0.015_256)]">.srt</span> to the bot to add them.
                            </Note>
                        )}
                    </section>

                    <section>
                        <SectionTitle icon={Info}>Info</SectionTitle>
                        <dl className="rounded-xl border border-[oklch(26%_0.026_262)] bg-[oklch(21%_0.024_262)] px-4 py-2">
                            {info.map(r => <InfoRow key={r.k} item={r} />)}
                        </dl>
                        <p className="mt-2 text-xs leading-relaxed text-[oklch(62%_0.02_258)]">
                            Original quality — Hearth relays the file untouched from Telegram. Stuttering usually means the
                            network is slower than the video bitrate, or the codec is heavy for this device.
                        </p>
                    </section>
                </div>
            </div>
        </div>
    );
});

/* ═══════════════════════ Dialogs ═══════════════════════ */

function CardShell({ dialogRef, children }: { dialogRef: MutableRef<HTMLDivElement>; children: ReactNode }) {
    return (
        <div className="pointer-events-auto absolute inset-0 z-[110] flex items-center justify-center bg-black/70 p-6">
            <div
                ref={dialogRef} role="dialog" aria-modal="true"
                className="hp-scale-in w-full max-w-md rounded-2xl border border-[oklch(26%_0.026_262)] bg-[oklch(17%_0.02_262)] p-6 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9),0_0_50px_-18px_color-mix(in_oklab,oklch(60%_0.19_258)_35%,transparent)]"
            >
                {children}
            </div>
        </div>
    );
}

function DeviceLimitDialog({ dialogRef, active, role, busy, onKick, onRetry, onClose }: {
    dialogRef: MutableRef<HTMLDivElement>; active: ActiveDevice[]; role: string; busy: string | null;
    onKick: (d: ActiveDevice) => void; onRetry: () => void; onClose: () => void;
}) {
    return (
        <CardShell dialogRef={dialogRef}>
            <div className="mb-4 flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[color-mix(in_oklab,oklch(60%_0.19_258)_30%,transparent)] bg-[color-mix(in_oklab,oklch(60%_0.19_258)_10%,transparent)]">
                    <Users className="h-6 w-6 text-[oklch(60%_0.19_258)]" />
                </span>
                <div>
                    <h2 className="text-lg font-bold text-[oklch(96%_0.01_255)]">Maximum watch devices reached</h2>
                    <p className="text-sm text-[oklch(70%_0.02_258)]">The maximum number of watch devices is already in use.</p>
                </div>
            </div>
            <ul className="mb-5 space-y-2">
                {active.map(d => {
                    const Icon = deviceIcon(d.label);
                    return (
                        <li key={d.device_id} className="flex items-center gap-3 rounded-xl border border-[oklch(26%_0.026_262)] bg-[oklch(21%_0.024_262)] px-3.5 py-2.5">
                            <Icon className="h-5 w-5 shrink-0 text-[oklch(60%_0.19_258)]" />
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[oklch(96%_0.01_255)]">{d.label || 'Device'}</span>
                            <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                d.role === 'admin' ? 'bg-[color-mix(in_oklab,oklch(60%_0.19_258)_15%,transparent)] text-[oklch(82%_0.11_256)]' : 'bg-[color-mix(in_oklab,oklch(96%_0.01_255)_15%,transparent)] text-[oklch(84%_0.015_256)]'
                            }`}>
                                {d.role === 'admin' ? 'Family' : 'Guest'}
                            </span>
                            {role === 'admin' && (
                                <button
                                    type="button" disabled={busy !== null} onClick={() => onKick(d)}
                                    className="hp-focus inline-flex items-center gap-1.5 rounded-lg border border-[color-mix(in_oklab,oklch(72%_0.17_27)_40%,transparent)] bg-[color-mix(in_oklab,oklch(72%_0.17_27)_10%,transparent)] px-3 py-1.5 text-xs font-bold text-[oklch(84%_0.08_27)] transition-[background-color] duration-150 hover:bg-[color-mix(in_oklab,oklch(72%_0.17_27)_20%,transparent)] disabled:opacity-50"
                                >
                                    {busy === d.device_id ? <Loader2 className="hp-spin h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                                    Stop
                                </button>
                            )}
                        </li>
                    );
                })}
            </ul>
            {role !== 'admin' && (
                <p className="mb-4 text-sm text-[oklch(70%_0.02_258)]">Ask the family account to stop one of them, or try again in a moment.</p>
            )}
            <div className="flex gap-3">
                <button type="button" onClick={onRetry} className={`${BTN_PRIMARY} flex-1`}>
                    <RotateCcw className="h-4 w-4" /> Try again
                </button>
                <button type="button" onClick={onClose} className={BTN_GHOST}>Close</button>
            </div>
        </CardShell>
    );
}

function EndedCard({ dialogRef, onRetry, onClose }: { dialogRef: MutableRef<HTMLDivElement>; onRetry: () => void; onClose: () => void }) {
    return (
        <CardShell dialogRef={dialogRef}>
            <div className="mb-4 flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[color-mix(in_oklab,oklch(60%_0.19_258)_30%,transparent)] bg-[color-mix(in_oklab,oklch(60%_0.19_258)_10%,transparent)]">
                    <Tv className="h-6 w-6 text-[oklch(60%_0.19_258)]" />
                </span>
                <div>
                    <h2 className="text-lg font-bold text-[oklch(96%_0.01_255)]">Playback stopped</h2>
                    <p className="text-sm text-[oklch(70%_0.02_258)]">Another device took over this session.</p>
                </div>
            </div>
            <p className="mb-5 text-sm leading-relaxed text-[oklch(84%_0.015_256)]">
                Your progress was saved. You can take the session back here, or close the player.
            </p>
            <div className="flex gap-3">
                <button type="button" onClick={onRetry} className={`${BTN_PRIMARY} flex-1`}>
                    <Play className="h-4 w-4" /> Watch here again
                </button>
                <button type="button" onClick={onClose} className={BTN_GHOST}>Close</button>
            </div>
        </CardShell>
    );
}

function ErrorCard({ dialogRef, message, onRetry, onClose }: {
    dialogRef: MutableRef<HTMLDivElement>; message: string; onRetry: () => void; onClose: () => void;
}) {
    return (
        <CardShell dialogRef={dialogRef}>
            <div className="mb-4 flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[color-mix(in_oklab,oklch(82%_0.12_75)_30%,transparent)] bg-[color-mix(in_oklab,oklch(82%_0.12_75)_10%,transparent)]">
                    <AlertTriangle className="h-6 w-6 text-[oklch(82%_0.12_75)]" />
                </span>
                <div>
                    <h2 className="text-lg font-bold text-[oklch(96%_0.01_255)]">Playback problem</h2>
                    <p className="text-sm text-[oklch(70%_0.02_258)]">Nothing was lost — your progress is saved.</p>
                </div>
            </div>
            <p className="mb-5 text-sm leading-relaxed text-[oklch(84%_0.015_256)]">{message}</p>
            <div className="flex gap-3">
                <button type="button" onClick={onRetry} className={`${BTN_PRIMARY} flex-1`}>
                    <RotateCcw className="h-4 w-4" /> Try again
                </button>
                <button type="button" onClick={onClose} className={BTN_GHOST}>Close</button>
            </div>
        </CardShell>
    );
}

/* ═══════════════════════════════ Root wrapper ═══════════════════════════════ */

export default function MediaPlayer() {
    const { previewFile, setPreviewFile, isPlayerMinimized, setPlayerMinimized } = useAppStore();
    if (!previewFile) return null;
    return (
        <MediaPlayerContent
            key={previewFile.id}
            file={previewFile as PlayerFile}
            onClose={() => setPreviewFile(null)}
            isMinimized={isPlayerMinimized}
            setMinimized={setPlayerMinimized}
        />
    );
}

interface MediaPlayerContentProps {
    file: PlayerFile;
    onClose: () => void;
    isMinimized: boolean;
    setMinimized: (minimized: boolean) => void;
}

/* ═══════════════════════════════ The player ═══════════════════════════════ */

function MediaPlayerContent({ file, onClose, isMinimized, setMinimized }: MediaPlayerContentProps) {
    const [activeId, setActiveId] = useState(file.id);
    const [audioIndex, setAudioIndex] = useState<number | null>(null);

    const { data: extendedFile } = useFile(activeId);
    const { mutate: updateProgress } = useUpdateProgress();
    const details: PlayerFile = (extendedFile as PlayerFile | undefined) ?? file;

    const isVideo = details.file_type === 'video' || (details.mime_type ?? '').startsWith('video/');
    const phonePlayer = isPhonePlayer();
    const playerKind = getDeviceKind();
    const container = containerOf(details.file_name, details.mime_type);
    const riskyContainer = ['MKV', 'AVI', 'WMV', 'FLV', 'TS'].includes(container)
        || (details.mime_type ?? '').includes('matroska');
    const subs = useMemo<SubtitleTrack[]>(
        () => (Array.isArray(details.subtitles) ? details.subtitles.filter(s => s?.url && s?.lang) : []),
        [details.subtitles],
    );
    const renditions = useMemo<Rendition[]>(
        () => (Array.isArray(details.renditions) ? details.renditions.filter(r => r?.file_id && r?.height) : []),
        [details.renditions],
    );
    const serverAudio = useMemo<AudioTrackMeta[]>(
        () => (Array.isArray(details.audio_tracks) ? details.audio_tracks : []),
        [details.audio_tracks],
    );
    const audioRemux = details.audio_remux === true;
    const thumbSrc = useThumbnail(file.id, details.thumbnail_url);
    const [deviceLabel] = useState(getDeviceLabel);

    /* ── State (anything that ticks lives in a store or a ref, not here) ── */
    const [playing, setPlaying] = useState(false);
    const [duration, setDuration] = useState(0);
    const [buffering, setBuffering] = useState(true);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [finished, setFinished] = useState(false);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [controlsLocked, setControlsLocked] = useState(false);
    const [lockHandleVisible, setLockHandleVisible] = useState(false);
    const [lockHandleHint, setLockHandleHint] = useState<string | null>(null);
    const [lockHandleOffset, setLockHandleOffset] = useState(0);
    const [lockHandleDragging, setLockHandleDragging] = useState(false);
    const [lockHandleDragProgress, setLockHandleDragProgress] = useState(0);
    const [lockHandleThresholdReached, setLockHandleThresholdReached] = useState(false);
    const [lockHoldProgress, setLockHoldProgress] = useState(0);
    const [lockedNoticeVisible, setLockedNoticeVisible] = useState(false);
    const [lockedNoticeAction, setLockedNoticeAction] = useState<LockNoticeAction>('locked');
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [isWebkitFullscreen, setIsWebkitFullscreen] = useState(false);
    const [isPiP, setIsPiP] = useState(false);
    const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
    const [volumeWritable, setVolumeWritable] = useState<boolean | null>(null);
    const [gestureIndicator, setGestureIndicator] = useState<GestureIndicatorState | null>(null);
    const [resumeToast, setResumeToast] = useState(false);
    const [toasts, setToasts] = useState<{ id: number; msg: string; kind: ToastKind }[]>([]);
    const [role, setRole] = useState<string>('admin');
    const [nativeAudio, setNativeAudio] = useState<AudioTrackInfo[]>([]);
    const [kickBusy, setKickBusy] = useState<string | null>(null);
    const [preparing, setPreparing] = useState(false);
    const [fsSupported] = useState(() => typeof document !== 'undefined' && !!document.fullscreenEnabled);
    const [webkitFullscreenSupported, setWebkitFullscreenSupported] = useState(false);
    const [pipSupported] = useState(() => typeof document !== 'undefined' && !!document.pictureInPictureEnabled);
    const [videoMounted, setVideoMounted] = useState(false);
    const [secStore] = useState<Store<number>>(() => createStore(0));
    const [flashStore] = useState<Store<FlashState | null>>(() => createStore<FlashState | null>(null));

    /* ── Refs ── */
    const videoRef = useRef<HTMLVideoElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const ctlWrapRef = useRef<HTMLDivElement>(null);
    const topRef = useRef<HTMLDivElement>(null);
    const barRef = useRef<HTMLDivElement>(null);
    const bottomControlsRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const scrubberRef = useRef<HTMLDivElement>(null);
    const playBtnRef = useRef<HTMLButtonElement>(null);
    const lockHandleRef = useRef<HTMLButtonElement>(null);
    const brightnessClusterRef = useRef<HTMLDivElement>(null);
    const volumeClusterRef = useRef<HTMLDivElement>(null);
    const brightnessPlusRef = useRef<HTMLButtonElement>(null);
    const brightnessMinusRef = useRef<HTMLButtonElement>(null);
    const volumePlusRef = useRef<HTMLButtonElement>(null);
    const volumeMinusRef = useRef<HTMLButtonElement>(null);
    const settingsBtnRef = useRef<HTMLButtonElement>(null);
    const cropBtnRef = useRef<HTMLButtonElement>(null);
    const backBtnRef = useRef<HTMLButtonElement>(null);
    const replayBtnRef = useRef<HTMLButtonElement>(null);
    const resumeBtnRef = useRef<HTMLButtonElement>(null);
    const fillRef = useRef<HTMLDivElement>(null);
    const bufRef = useRef<HTMLDivElement>(null);
    const thumbRef = useRef<HTMLDivElement>(null);
    const miniFillRef = useRef<HTMLDivElement>(null);

    const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isDraggingScrubber = useRef(false);
    const bufTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const seekGateRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const toastTimers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
    const toastId = useRef(0);
    const holdRef = useRef<{ dir: number; start: number; total: number; last: number } | null>(null);
    const dragRef = useRef(false);
    const surfaceGestureRef = useRef<SurfaceGesture | null>(null);
    const lockHandleGestureRef = useRef<LockHandleGesture | null>(null);
    const indicatorFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lockHandleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lockedNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lockHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lockHoldProgressTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const lockHoldStartedAtRef = useRef<number | null>(null);
    const lockHoldPointerIdRef = useRef<number | null>(null);
    const lockHoldCompletedRef = useRef(false);
    const lockedBackAtRef = useRef<number | null>(null);
    const lockActivationKeyRef = useRef<{ key: string; code: number } | null>(null);
    const suppressSurfaceClickUntilRef = useRef(0);
    const volumeWritableRef = useRef<boolean | null>(null);
    const volumeProbeInProgressRef = useRef(false);
    const durationRef = useRef(0);
    const lastPosRef = useRef(0);
    const lastSavedRef = useRef<{ pos: number; dur: number }>({ pos: -1, dur: -1 });
    const resumePointRef = useRef<number | null>(null);
    const resumeAppliedRef = useRef(false);
    const metaLoadedRef = useRef(false);
    const pendingSeekRef = useRef<number | null>(null);
    const seenSrcRef = useRef<string | null>(null);
    const seekAimRef = useRef<number | null>(null);
    const lastCommitRef = useRef(-1);
    const lastMoveRef = useRef(0);
    const playingRef = useRef(false);
    const controlsLockedRef = useRef(false);
    const bufferingRef = useRef(true);
    const settingsOpenRef = useRef(false);
    const dialogOpenRef = useRef(false);
    const prefsRef = useRef(prefs);
    const mediaErrorRef = useRef<string | null>(null);
    const keyHandlerRef = useRef<((e: KeyboardEvent) => void) | null>(null);

    const isPaused = useCallback(() => videoRef.current?.paused ?? true, []);
    const { phase, src, mode, active, error: sessionError, retry } =
        usePlaybackSession(activeId, file.stream_url, audioIndex, playing, isPaused);

    const dialogOpen = phase === 'limited' || phase === 'ended' || !!sessionError || !!mediaError;
    const effectiveShow = controlsVisible || !playing || buffering || settingsOpen || dialogOpen;
    playingRef.current = playing;
    controlsLockedRef.current = controlsLocked;
    bufferingRef.current = buffering;
    settingsOpenRef.current = settingsOpen;
    dialogOpenRef.current = dialogOpen;
    prefsRef.current = prefs;
    mediaErrorRef.current = mediaError;
    durationRef.current = duration || details.duration || 0;

    const computeResume = (f: PlayerFile) => {
        const pos = f.last_pos ?? 0;
        const dur = f.duration ?? 0;
        return !f.completed && pos > 5 && (dur <= 0 || pos < dur * 0.95) ? pos : 0;
    };
    if (resumePointRef.current === null) resumePointRef.current = computeResume(file);
    useEffect(() => {
        if (!resumeAppliedRef.current && extendedFile && pendingSeekRef.current === null) {
            resumePointRef.current = computeResume(extendedFile as PlayerFile);
        }
    }, [extendedFile]);

    useEffect(() => {
        if (src) setVideoMounted(true);
    }, [src]);

    useEffect(() => {
        const video = videoRef.current as WebkitVideoElement | null;
        const supportsFallback = shouldUseWebkitFullscreenFallback(
            isPhonePlayer(),
            fsSupported,
            isVideo && !!video && typeof video.webkitEnterFullscreen === 'function',
        );
        setWebkitFullscreenSupported(supportsFallback);
        if (!supportsFallback || !video) {
            setIsWebkitFullscreen(false);
            return;
        }

        const onBeginFullscreen = () => setIsWebkitFullscreen(true);
        const onEndFullscreen = () => setIsWebkitFullscreen(false);
        video.addEventListener('webkitbeginfullscreen', onBeginFullscreen);
        video.addEventListener('webkitendfullscreen', onEndFullscreen);
        return () => {
            video.removeEventListener('webkitbeginfullscreen', onBeginFullscreen);
            video.removeEventListener('webkitendfullscreen', onEndFullscreen);
        };
    }, [fsSupported, isVideo, videoMounted]);

    /* ── Toasts ── */
    const pushToast = useCallback((msg: string, kind: ToastKind = 'info') => {
        const id = ++toastId.current;
        setToasts(t => [...t.slice(-2), { id, msg, kind }]);
        const tm = setTimeout(() => {
            setToasts(t => t.filter(x => x.id !== id));
            toastTimers.current.delete(id);
        }, 3200);
        toastTimers.current.set(id, tm);
    }, []);

    /* ── Progress (deduped) ── */
    const saveProgress = useCallback((force = false) => {
        const v = videoRef.current;
        if (!v || mediaErrorRef.current) return;
        const pos = Math.floor(v.currentTime || 0);
        if (pos <= 0) return;
        const d = Number.isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : 0;
        const last = lastSavedRef.current;
        if (!force && Math.abs(pos - last.pos) < 1 && d === last.dur) return;
        lastSavedRef.current = { pos, dur: d };
        lastPosRef.current = pos;
        updateProgress({ fileId: file.id, position: pos, duration: d });
    }, [file.id, updateProgress]);
    const saveRef = useRef(saveProgress);
    saveRef.current = saveProgress;

    useEffect(() => {
        const iv = setInterval(() => {
            if (playingRef.current && !mediaErrorRef.current) saveProgress();
        }, 10000);
        return () => clearInterval(iv);
    }, [saveProgress]);

    useEffect(() => () => saveRef.current(true), []);

    useEffect(() => {
        const flush = () => saveRef.current(true);
        const vis = () => { if (document.visibilityState === 'hidden') flush(); };
        window.addEventListener('pagehide', flush);
        document.addEventListener('visibilitychange', vis);
        return () => {
            window.removeEventListener('pagehide', flush);
            document.removeEventListener('visibilitychange', vis);
        };
    }, []);

    /* ── Bars via refs (no React state) ── */
    const syncBars = useCallback(() => {
        const v = videoRef.current;
        if (!v) return;
        const d = v.duration;
        if (!Number.isFinite(d) || d <= 0) return;
        const r = clamp(v.currentTime / d, 0, 1);
        if (!dragRef.current) {
            if (fillRef.current) fillRef.current.style.transform = `scaleX(${r})`;
            if (thumbRef.current) thumbRef.current.style.left = `${(r * 100).toFixed(3)}%`;
        }
        if (bufRef.current) bufRef.current.style.transform = `scaleX(${clamp(bufferedEndOf(v) / d, 0, 1)})`;
        if (miniFillRef.current) miniFillRef.current.style.transform = `scaleX(${r})`;
    }, []);

    /** Optimistic paint of a seek target (bar + clock) before the media element catches up. */
    const paintAt = useCallback((t: number) => {
        const v = videoRef.current;
        const d = v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : durationRef.current;
        if (!(d > 0)) return;
        const r = clamp(t / d, 0, 1);
        if (fillRef.current) fillRef.current.style.transform = `scaleX(${r})`;
        if (thumbRef.current) thumbRef.current.style.left = `${(r * 100).toFixed(3)}%`;
        if (miniFillRef.current) miniFillRef.current.style.transform = `scaleX(${r})`;
        secStore.set(Math.floor(t));
    }, [secStore]);

    /* ── Buffering: spinner only for the initial load or a genuine network stall ── */
    const startBuf = () => {
        if (bufTimer.current) return;
        bufTimer.current = setTimeout(() => {
            bufTimer.current = null;
            const v = videoRef.current;
            if (v && v.readyState >= 3 && !v.seeking) return; // enough data is available — not a stall
            setBuffering(true);
        }, BUFFER_DEBOUNCE_MS);
    };
    const endBuf = () => {
        if (bufTimer.current) { clearTimeout(bufTimer.current); bufTimer.current = null; }
        setBuffering(false);
    };

    const onTimeUpdate = () => {
        const v = videoRef.current;
        if (!v) return;
        lastPosRef.current = v.currentTime;
        if (seekAimRef.current !== null) return; // a seek burst is painting its own target
        syncBars();
        secStore.set(Math.floor(v.currentTime));
        if (bufferingRef.current && v.readyState >= 3 && !v.seeking && !v.paused) endBuf(); // missed-event failsafe
    };

    /* ── Transport ── */
    const togglePlay = useCallback(() => {
        const v = videoRef.current;
        if (!v) return;
        if (v.paused || v.ended) {
            v.play().catch(() => { /* autoplay policy */ });
        }
        else v.pause();
    }, []);
    const playMedia = () => {
        videoRef.current?.play().catch(() => { /* noop */ });
    };
    const pauseMedia = () => { videoRef.current?.pause(); };

    /** Absolute seek (scrubber, number keys, restart). Cancels any in-flight hold-seek burst. */
    const seekTo = useCallback((t: number) => {
        const v = videoRef.current;
        if (!v) return;
        const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : durationRef.current;
        if (!Number.isFinite(d) || d <= 0) return;
        const target = clamp(t, 0, Math.max(0, d - 0.25));
        seekAimRef.current = null;
        lastCommitRef.current = target;
        v.currentTime = target;
        setFinished(false);
        secStore.set(Math.floor(target));
        syncBars();
    }, [syncBars, secStore]);

    const showFlash = (dir: 1 | -1, total: number) => {
        flashStore.set({ dir, total });
        if (flashTimer.current) clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => flashStore.set(null), 800);
    };

    const commitSeek = (t: number) => {
        const v = videoRef.current;
        if (!v) return;
        lastCommitRef.current = t;
        try { v.currentTime = t; } catch { /* not seekable yet */ }
    };
    const releaseSeekGate = () => {
        seekGateRef.current = null;
        const aim = seekAimRef.current;
        if (aim !== null && aim !== lastCommitRef.current) {
            commitSeek(aim);
            seekGateRef.current = setTimeout(releaseSeekGate, SEEK_GATE_MS);
        } else {
            seekAimRef.current = null;
        }
    };

    /** Relative seek. Leading + trailing coalescing: the UI follows every key press, the decoder only gets ~8 seeks/s. */
    const seekBy = (delta: number, flashTotal?: number) => {
        const v = videoRef.current;
        if (!v) return;
        const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : durationRef.current;
        if (!Number.isFinite(d) || d <= 0) return;
        const base = seekAimRef.current ?? v.currentTime;
        const target = clamp(base + delta, 0, Math.max(0, d - 0.25));
        seekAimRef.current = target;
        setFinished(false);
        paintAt(target);
        showFlash(delta < 0 ? -1 : 1, flashTotal ?? Math.abs(delta));
        if (seekGateRef.current === null) {
            commitSeek(target);
            seekGateRef.current = setTimeout(releaseSeekGate, SEEK_GATE_MS);
        }
    };

    const holdSeek = (dir: 1 | -1, repeat: boolean) => {
        const now = performance.now();
        let h = holdRef.current;
        if (!repeat || !h || h.dir !== dir || now - h.last > 900) {
            h = { dir, start: now, total: 0, last: now };
            holdRef.current = h;
        }
        const held = now - h.start;
        const step = held > 1400 ? 60 : held > 600 ? 30 : 10;
        h.total += step;
        h.last = now;
        seekBy(dir * step, h.total);
    };

    /* ── Controls auto-hide (3s inactivity; not while settings / dialog / buffering / scrubbing) ── */
    const hideControlsNow = useCallback(() => {
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        const wrap = ctlWrapRef.current;
        const ae = document.activeElement;
        // Never leave focus on a control that is about to become invisible.
        if (wrap && ae && wrap.contains(ae)) containerRef.current?.focus({ preventScroll: true });
        setControlsVisible(false);
    }, []);

    const clearLockHandleTimer = useCallback(() => {
        if (lockHandleTimer.current) {
            clearTimeout(lockHandleTimer.current);
            lockHandleTimer.current = null;
        }
    }, []);

    const clearLockHold = useCallback(() => {
        if (lockHoldTimer.current) {
            clearTimeout(lockHoldTimer.current);
            lockHoldTimer.current = null;
        }
        if (lockHoldProgressTimer.current) {
            clearInterval(lockHoldProgressTimer.current);
            lockHoldProgressTimer.current = null;
        }
        lockHoldStartedAtRef.current = null;
        lockHoldPointerIdRef.current = null;
        lockHoldCompletedRef.current = false;
        setLockHoldProgress(0);
    }, []);

    const startLockHold = useCallback((pointerId: number) => {
        clearLockHold();
        const startedAt = Date.now();
        lockHoldStartedAtRef.current = startedAt;
        lockHoldPointerIdRef.current = pointerId;
        lockHoldProgressTimer.current = setInterval(() => {
            if (lockHoldStartedAtRef.current !== startedAt) return;
            setLockHoldProgress(getLockHoldProgress(Date.now() - startedAt));
        }, 30);
        lockHoldTimer.current = setTimeout(() => {
            if (lockHoldPointerIdRef.current !== pointerId
                || lockHandleGestureRef.current?.pointerId !== pointerId
                || !controlsLockedRef.current) {
                clearLockHold();
                return;
            }
            lockHoldTimer.current = null;
            lockHoldCompletedRef.current = true;
            if (lockHoldProgressTimer.current) {
                clearInterval(lockHoldProgressTimer.current);
                lockHoldProgressTimer.current = null;
            }
            setLockHoldProgress(1);
        }, LOCK_HOLD_TO_UNLOCK_MS);
    }, [clearLockHold]);

    const hideLockHandle = useCallback(() => {
        lockHandleTimer.current = null;
        if (!controlsLockedRef.current) return;
        if (!playingRef.current) {
            setLockHandleVisible(true);
            return;
        }
        if (document.activeElement === lockHandleRef.current) {
            containerRef.current?.focus({ preventScroll: true });
        }
        setLockHandleVisible(false);
        setLockHandleHint(null);
    }, []);

    const scheduleLockHandleHide = useCallback(() => {
        clearLockHandleTimer();
        if (!controlsLockedRef.current || !playingRef.current) return;
        lockHandleTimer.current = setTimeout(hideLockHandle, HIDE_AFTER_MS);
    }, [clearLockHandleTimer, hideLockHandle]);

    const showLockHandle = useCallback((hint?: string) => {
        if (!controlsLockedRef.current) return;
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        setLockedNoticeVisible(false);
        setLockHandleVisible(true);
        setLockHandleHint(hint || null);
        scheduleLockHandleHide();
        requestAnimationFrame(() => lockHandleRef.current?.focus({ preventScroll: true }));
    }, [scheduleLockHandleHide]);

    const showLockedNotice = useCallback((action: LockNoticeAction = 'locked') => {
        if (lockedNoticeTimer.current) clearTimeout(lockedNoticeTimer.current);
        setLockedNoticeAction(action);
        setLockedNoticeVisible(true);
        lockedNoticeTimer.current = setTimeout(() => {
            lockedNoticeTimer.current = null;
            setLockedNoticeVisible(false);
        }, 1800);
    }, []);

    const revealControls = useCallback(() => {
        if (controlsLockedRef.current) return;
        setControlsVisible(true);
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        const v = videoRef.current;
        const active = document.activeElement;
        const sideButtonFocused = active instanceof Element && !!active.closest('[data-hp-side-cluster]');
        if (v && !v.paused && !settingsOpenRef.current && !dialogOpenRef.current && !isDraggingScrubber.current) {
            if (!sideButtonFocused) {
                hideTimer.current = setTimeout(() => {
                    hideTimer.current = null;
                    const el = videoRef.current;
                    const focused = document.activeElement;
                    const focusedSideButton = focused instanceof Element
                        && !!focused.closest('[data-hp-side-cluster]');
                    if (!el || el.paused || bufferingRef.current || settingsOpenRef.current
                        || dialogOpenRef.current || isDraggingScrubber.current || focusedSideButton) return;
                    hideControlsNow();
                }, HIDE_AFTER_MS);
            }
        }
    }, [hideControlsNow]);

    const lockControls = useCallback(() => {
        if (!phonePlayer || controlsLockedRef.current) return;
        controlsLockedRef.current = true;
        setControlsLocked(true);
        setControlsVisible(false);
        lockedBackAtRef.current = null;
        lockHandleGestureRef.current = null;
        setLockHandleVisible(false);
        setLockHandleHint(null);
        setLockHandleOffset(0);
        setLockHandleDragging(false);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        clearLockHold();
        clearLockHandleTimer();
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        if (indicatorFadeTimer.current) {
            clearTimeout(indicatorFadeTimer.current);
            indicatorFadeTimer.current = null;
        }
        setGestureIndicator(null);
        surfaceGestureRef.current = null;
        suppressSurfaceClickUntilRef.current = 0;
        if (flashTimer.current) {
            clearTimeout(flashTimer.current);
            flashTimer.current = null;
        }
        flashStore.set(null);
        containerRef.current?.focus({ preventScroll: true });
        showLockedNotice();
    }, [clearLockHandleTimer, clearLockHold, flashStore, phonePlayer, showLockedNotice]);

    const unlockControls = useCallback(() => {
        if (!controlsLockedRef.current) return;
        controlsLockedRef.current = false;
        setControlsLocked(false);
        clearLockHandleTimer();
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        lockedBackAtRef.current = null;
        lockHandleGestureRef.current = null;
        setLockHandleVisible(false);
        setLockHandleHint(null);
        setLockHandleOffset(0);
        setLockHandleDragging(false);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        clearLockHold();
        setLockedNoticeVisible(false);
        setLockedNoticeAction('locked');
        containerRef.current?.focus({ preventScroll: true });
        setControlsVisible(true);
        revealControls();
    }, [clearLockHandleTimer, clearLockHold, revealControls]);

    useEffect(() => {
        if (playing && !buffering) revealControls();
        else {
            if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
            setControlsVisible(true);
        }
    }, [playing, buffering, revealControls]);

    useEffect(() => {
        if (!controlsLocked) return;
        if (!playing) {
            clearLockHandleTimer();
            setLockHandleVisible(true);
        } else if (lockHandleVisible) {
            scheduleLockHandleHide();
        }
    }, [controlsLocked, playing, lockHandleVisible, clearLockHandleTimer, scheduleLockHandleHide]);

    useEffect(() => {
        if (controlsLocked && shouldAutoUnlockControlLock(
            finished || phase === 'ended',
            !!mediaError || !!sessionError,
            dialogOpen,
        )) {
            unlockControls();
        }
    }, [controlsLocked, dialogOpen, finished, mediaError, phase, sessionError, unlockControls]);

    useEffect(() => {
        if (settingsOpen) {
            setControlsVisible(true);
            if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        } else if (videoRef.current && !videoRef.current.paused) {
            revealControls();
        }
    }, [settingsOpen, revealControls]);

    const onScrubDrag = useStableCallback((dragging: boolean) => {
        isDraggingScrubber.current = dragging;
        dragRef.current = dragging;
        if (dragging) {
            if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        } else {
            revealControls();
        }
    });

    /* ── Prefs ── */
    const patchPrefs = useCallback((p: Partial<Prefs>) => setPrefs(prev => ({ ...prev, ...p })), []);
    const showSideIndicator = (kind: GestureIndicatorState['kind'], value: number, side: PlayerDragSide) => {
        const fadeMs = 1200;
        if (indicatorFadeTimer.current) clearTimeout(indicatorFadeTimer.current);
        setGestureIndicator({ kind, value, side, visible: true, fadeMs });
        indicatorFadeTimer.current = setTimeout(() => {
            setGestureIndicator(current => current ? { ...current, visible: false } : null);
            indicatorFadeTimer.current = setTimeout(() => {
                setGestureIndicator(null);
                indicatorFadeTimer.current = null;
            }, fadeMs);
        }, fadeMs);
    };
    const adjustBrightness = useStableCallback((direction: 1 | -1) => {
        const value = clampBrightness(prefsRef.current.brightness + direction * 0.1);
        patchPrefs({ brightness: value });
        showSideIndicator('brightness', value, 'left');
    });
    const adjustVolume = useStableCallback((direction: 1 | -1) => {
        const current = prefsRef.current;
        const start = current.muted ? 0 : current.volume;
        const value = clampVolume(start + direction * 0.1);
        patchPrefs({ volume: value, muted: value === 0 });
        showSideIndicator('volume', value, 'right');
    });

    const applySubtitleMode = () => {
        const v = videoRef.current;
        if (!v) return;
        const want = prefsRef.current.subtitleLang;
        const tt = v.textTracks;
        for (let i = 0; i < tt.length; i++) {
            const tr = tt[i];
            if (tr.kind === 'subtitles' || tr.kind === 'captions') {
                tr.mode = want !== 'off' && (tr.language || String(i)) === want ? 'showing' : 'disabled';
            }
        }
    };

    useEffect(() => {
        const v = videoRef.current;
        if (v) {
            v.volume = prefs.volume;
            v.muted = prefs.muted;
            v.playbackRate = prefs.rate;
            v.defaultPlaybackRate = prefs.rate;
        }
        applySubtitleMode();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [prefs]);

    useEffect(() => {
        if (!phonePlayer || !videoMounted || volumeWritableRef.current !== null) return;
        const video = videoRef.current;
        if (!video) return;

        const originalVolume = video.volume;
        const originalMuted = video.muted;
        const probeVolume = originalVolume >= 0.5 ? 0.25 : 0.75;
        let writable = false;
        volumeProbeInProgressRef.current = true;
        try {
            video.volume = probeVolume;
            writable = Math.abs(video.volume - probeVolume) < 0.001;
        } catch {
            writable = false;
        }
        try {
            video.volume = originalVolume;
            if (Math.abs(video.volume - originalVolume) >= 0.001) writable = false;
        } catch {
            writable = false;
        }
        video.muted = originalMuted;
        volumeProbeInProgressRef.current = false;
        volumeWritableRef.current = writable;
        setVolumeWritable(writable);
    }, [phonePlayer, videoMounted]);

    // Persist off the hot path (volume drags change prefs many times a second).
    useEffect(() => {
        const id = setTimeout(() => {
            try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* noop */ }
        }, 300);
        return () => clearTimeout(id);
    }, [prefs]);
    useEffect(() => () => {
        try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefsRef.current)); } catch { /* noop */ }
    }, []);

    const toggleMute = useStableCallback(() => patchPrefs({ muted: !prefsRef.current.muted }));
    const setRate = (r: number) => patchPrefs({ rate: r });
    const stepRate = (d: number) => {
        const i = SPEEDS.indexOf(prefsRef.current.rate);
        const ni = clamp((i < 0 ? 2 : i) + d, 0, SPEEDS.length - 1);
        setRate(SPEEDS[ni]);
        pushToast(`Speed ${SPEEDS[ni]}×`, 'info');
    };

    /* Crop cycler: fit → fill → stretch → fit */
    const cycleAspect = useStableCallback(() => {
        const i = ASPECT_ORDER.indexOf(prefsRef.current.aspect);
        const next = ASPECT_ORDER[(i + 1) % ASPECT_ORDER.length];
        patchPrefs({ aspect: next });
        pushToast(`${ASPECT_META[next].label} — ${ASPECT_META[next].hint}`, 'success');
    });

    /* ── Native audio tracks (Safari exposes them; Chrome does not) ── */
    const collectNativeAudio = () => {
        const v = videoRef.current as (HTMLVideoElement & { audioTracks?: { length: number;[i: number]: { label?: string; language?: string; enabled: boolean } } }) | null;
        const at = v?.audioTracks;
        if (at && at.length) {
            const list: AudioTrackInfo[] = [];
            for (let i = 0; i < at.length; i++) {
                list.push({ index: i, label: at[i].label || at[i].language || `Track ${i + 1}`, enabled: !!at[i].enabled });
            }
            setNativeAudio(list);
        } else setNativeAudio([]);
    };
    const selectNativeAudio = (index: number) => {
        const v = videoRef.current as (HTMLVideoElement & { audioTracks?: { length: number;[i: number]: { enabled: boolean } } }) | null;
        const at = v?.audioTracks;
        if (!at) return;
        for (let i = 0; i < at.length; i++) at[i].enabled = i === index;
        collectNativeAudio();
    };

    /* ── Close / minimize / settings ── */
    const exitFullscreen = useStableCallback(() => {
        if (isPhonePlayer() && !fsSupported) {
            const video = videoRef.current as WebkitVideoElement | null;
            try { video?.webkitExitFullscreen?.(); } catch (error) {
                console.error('WebKit video fullscreen exit failed:', error);
            }
            return;
        }
        try { if (document.fullscreenElement) void document.exitFullscreen().catch(() => { /* noop */ }); } catch { /* noop */ }
    });

    const closePlayer = useStableCallback(() => {
        saveRef.current(true);
        exitFullscreen();
        try { if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => { /* noop */ }); } catch { /* noop */ }
        onClose();
    });

    const minimize = useStableCallback(() => {
        setSettingsOpen(false);
        exitFullscreen();
        setMinimized(true);
    });
    const expand = useStableCallback(() => setMinimized(false));

    const openSettings = useStableCallback(() => setSettingsOpen(true));
    const closeSettings = useStableCallback(() => {
        setSettingsOpen(false);
        settingsBtnRef.current?.focus();
    });

    /* ── Restart helpers that preserve the timestamp ── */
    const restartAt = (pos: number) => {
        pendingSeekRef.current = pos;
        resumeAppliedRef.current = false;
        metaLoadedRef.current = false;
        setBuffering(true);
        setMediaError(null);
        setFinished(false);
    };

    const currentQuality = activeId === file.id
        ? 1080
        : (renditions.find(r => r.file_id === activeId)?.height ?? 1080);

    const qualities = useMemo<QualityOption[]>(() => QUALITIES.map(q => ({
        ...q,
        fileId: q.height === 1080 ? file.id : (renditions.find(r => r.height === q.height)?.file_id ?? null),
    })), [renditions, file.id]);

    const switchQuality = useStableCallback((height: number, fileId: number | null) => {
        if (fileId === null) return;
        if (fileId === activeId) { closeSettings(); return; }
        const pos = videoRef.current?.currentTime ?? lastPosRef.current;
        saveRef.current(true);
        restartAt(pos);
        setActiveId(fileId);
        pushToast(`Quality: ${height === 1080 ? '1080p (Original)' : `${height}p`}`, 'success');
        closeSettings();
    });

    const switchServerAudio = useStableCallback((index: number) => {
        if (!audioRemux) return;
        const pos = videoRef.current?.currentTime ?? lastPosRef.current;
        saveRef.current(true);
        restartAt(pos);
        setAudioIndex(index);
        const t = serverAudio.find(x => x.index === index);
        pushToast(`Audio: ${t?.label || t?.language || `Track ${index + 1}`}`, 'success');
        closeSettings();
    });

    const prepareRenditions = async () => {
        setPreparing(true);
        try {
            await api.post(`/files/${file.id}/prepare`, { heights: [480, 720] });
            pushToast('Preparation started — qualities appear when ready', 'success');
            closeSettings();
        } catch (err) {
            pushToast(
                axStatus(err) === 404 || axStatus(err) === 405
                    ? "Server-side preparation isn't enabled yet."
                    : axStatus(err) === 403
                        ? 'Only the family account can prepare qualities.'
                        : 'Could not start preparation. Try again.',
                'error',
            );
        } finally {
            setPreparing(false);
        }
    };
    const onPrepare = useStableCallback(() => { void prepareRenditions(); });

    /* ── Fullscreen / PiP ── */
    const toggleFullscreen = useStableCallback(() => {
        if (isPhonePlayer() && !fsSupported) {
            const video = videoRef.current as WebkitVideoElement | null;
            if (!video) return;
            if (isWebkitFullscreen) {
                exitFullscreen();
                return;
            }
            try { video.webkitEnterFullscreen?.(); } catch (error) {
                console.error('WebKit video fullscreen entry failed:', error);
            }
            return;
        }
        const el = containerRef.current;
        if (!el) return;
        try {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => { /* noop */ });
            else if (el.requestFullscreen) void el.requestFullscreen().catch(() => { /* noop */ });
        } catch { /* TV browsers without the API */ }
    });

    useEffect(() => {
        const h = () => setIsFullscreen(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', h);
        return () => document.removeEventListener('fullscreenchange', h);
    }, []);

    const togglePiP = useStableCallback(async () => {
        try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else await videoRef.current?.requestPictureInPicture();
        } catch { /* unsupported */ }
    });

    useEffect(() => {
        const v = videoRef.current;
        if (!v) return;
        const on = () => setIsPiP(true);
        const off = () => setIsPiP(false);
        v.addEventListener('enterpictureinpicture', on);
        v.addEventListener('leavepictureinpicture', off);
        return () => {
            v.removeEventListener('enterpictureinpicture', on);
            v.removeEventListener('leavepictureinpicture', off);
        };
    }, [videoMounted]);

    const chooseRate = useStableCallback((r: number) => { setRate(r); pushToast(`Speed ${r}×`, 'success'); closeSettings(); });
    const chooseSubtitle = useStableCallback((lang: string) => {
        patchPrefs({ subtitleLang: lang });
        pushToast(lang === 'off' ? 'Subtitles off' : `Subtitles: ${subs.find(s => s.lang === lang)?.label || lang}`, 'success');
        closeSettings();
    });
    const chooseNativeAudio = useStableCallback((index: number) => {
        selectNativeAudio(index);
        pushToast(`Audio: ${nativeAudio.find(t => t.index === index)?.label ?? `Track ${index + 1}`}`, 'success');
        closeSettings();
    });

    const seekBack10 = useStableCallback(() => seekBy(-10));
    const seekFwd10 = useStableCallback(() => seekBy(10));

    const handleBack = () => {
        if (settingsOpen) { closeSettings(); return; }
        if (dialogOpen) { closePlayer(); return; }
        if (playing && !buffering && effectiveShow) {
            hideControlsNow();
            containerRef.current?.focus({ preventScroll: true });
            return;
        }
        closePlayer();
    };

    /* ── Session reactions ── */
    useEffect(() => {
        if (phase === 'ended') {
            videoRef.current?.pause();
            saveRef.current(true);
            setMinimized(false);
        }
    }, [phase, setMinimized]);

    useEffect(() => { if (dialogOpen) setSettingsOpen(false); }, [dialogOpen]);

    useEffect(() => {
        if (!src) return;
        if (seenSrcRef.current && seenSrcRef.current !== src) {
            if (pendingSeekRef.current === null) {
                resumePointRef.current = lastPosRef.current > 1 ? lastPosRef.current : resumePointRef.current;
            }
            resumeAppliedRef.current = false;
            metaLoadedRef.current = false;
        }
        seenSrcRef.current = src;
    }, [src]);

    const retryAll = () => {
        setFinished(false);
        if (phase !== 'ready') { setMediaError(null); retry(); return; }
        const v = videoRef.current;
        setMediaError(null);
        if (v) {
            restartAt(lastPosRef.current > 1 ? lastPosRef.current : (resumePointRef.current ?? 0));
            v.load();
            v.play().catch(() => { /* noop */ });
        }
    };

    const kickDevice = async (d: ActiveDevice) => {
        setKickBusy(d.device_id);
        try {
            await api.delete(`/playback/${encodeURIComponent(d.device_id)}`);
            pushToast(`Stopped ${d.label || 'device'}`, 'success');
            retry();
        } catch (err) {
            pushToast(axStatus(err) === 403 ? 'Only the family account can stop devices.' : 'Could not stop that device.', 'error');
        } finally {
            setKickBusy(null);
        }
    };

    useEffect(() => {
        let live = true;
        void fetchRole().then(r => { if (live) setRole(r); });
        return () => { live = false; };
    }, []);

    /* ── Resume applied once metadata AND a position are known ── */
    const applyResumeOnce = () => {
        const v = videoRef.current;
        if (!v || resumeAppliedRef.current || !metaLoadedRef.current) return;
        resumeAppliedRef.current = true;
        const forced = pendingSeekRef.current;
        pendingSeekRef.current = null;
        const at = forced ?? resumePointRef.current ?? 0;
        const d = v.duration;
        if (at > 0 && Number.isFinite(d) && at < d - 2) {
            v.currentTime = at;
            secStore.set(Math.floor(at));
            if (forced === null) {
                setResumeToast(true);
                if (resumeTimer.current) clearTimeout(resumeTimer.current);
                resumeTimer.current = setTimeout(() => setResumeToast(false), 6500);
            }
        }
    };

    useEffect(() => { applyResumeOnce(); });

    const onLoadedMetadata = () => {
        const v = videoRef.current;
        if (!v) return;
        metaLoadedRef.current = true;
        if (Number.isFinite(v.duration) && v.duration > 0) {
            setDuration(v.duration);
            durationRef.current = v.duration;
        }
        v.volume = prefsRef.current.volume;
        v.muted = prefsRef.current.muted;
        v.playbackRate = prefsRef.current.rate;
        v.defaultPlaybackRate = prefsRef.current.rate;
        applyResumeOnce();
        applySubtitleMode();
        collectNativeAudio();
        syncBars();
        v.play().catch(() => { /* gesture policy — the big play button shows */ });
    };

    /* Honest errors: ask the server what actually happened before blaming the codec. */
    const onMediaError = async () => {
        const code = videoRef.current?.error?.code ?? 0;
        let serverMsg: string | null = null;
        if (src && (code === 4 || code === 2)) {
            try {
                const r = await fetch(src, { headers: { Range: 'bytes=0-1' } });
                if (!r.ok) {
                    if (r.status >= 500) serverMsg = `The server could not read this file from Telegram (HTTP ${r.status}). Your device is fine — try again in a moment.`;
                    else if (r.status === 404) serverMsg = 'This file is no longer available on the server. It may have been deleted from Telegram.';
                    else if (r.status === 401 || r.status === 403) serverMsg = 'The stream token expired or another screen took the slot. Try again.';
                    else if (r.status === 416) serverMsg = 'The server could not serve that part of the file. Try again.';
                    else serverMsg = `The server refused the stream (HTTP ${r.status}).`;
                }
            } catch { /* offline — fall through to the network message */ }
        }
        if (!videoRef.current) return;

        let msg: string;
        if (serverMsg) msg = serverMsg;
        else if (code === 4 && riskyContainer) {
            msg = `This device can't decode ${container} (often HEVC video or AC3 audio inside). Try a phone or PC, or ask for an MP4 (H.264 + AAC) version.`;
        } else if (code === 4) {
            msg = "This device can't decode this file's format.";
        } else if (code === 3) {
            msg = "Playback failed while decoding. The file may be corrupted or use a codec this device can't handle.";
        } else if (code === 2) {
            msg = 'The network dropped while streaming. Check the connection and try again.';
        } else {
            msg = 'Something went wrong while playing this file.';
        }
        if (controlsLockedRef.current) unlockControls();
        setMediaError(msg);
        setBuffering(false);
        setPlaying(false);
    };

    const onEnded = () => {
        if (controlsLockedRef.current) unlockControls();
        setPlaying(false);
        setFinished(true);
        const v = videoRef.current;
        if (v && Number.isFinite(v.duration)) {
            lastSavedRef.current = { pos: Math.floor(v.duration), dur: Math.floor(v.duration) };
            updateProgress({ fileId: file.id, position: Math.floor(v.duration), duration: Math.floor(v.duration) });
        }
    };

    const onVolumeChange = () => {
        const v = videoRef.current;
        if (!v || volumeProbeInProgressRef.current) return;
        const p = prefsRef.current;
        const volume = volumeWritableRef.current === false ? p.volume : v.volume;
        if (Math.abs(volume - p.volume) > 0.001 || v.muted !== p.muted) {
            setPrefs(prev => ({ ...prev, volume, muted: v.muted }));
        }
    };
    const onRateChange = () => {
        const v = videoRef.current;
        if (v && v.playbackRate !== prefsRef.current.rate) patchPrefs({ rate: v.playbackRate });
    };

    /* ── Focus ── */
    useEffect(() => {
        if (!isMinimized) containerRef.current?.focus({ preventScroll: true });
    }, [isMinimized, videoMounted]);

    useEffect(() => {
        if (!settingsOpen) return;
        const id = requestAnimationFrame(() => {
            const el = panelRef.current?.querySelector<HTMLElement>('[data-hp-autofocus]')
                ?? panelRef.current?.querySelector<HTMLElement>('button:not([disabled])');
            el?.focus();
        });
        return () => cancelAnimationFrame(id);
    }, [settingsOpen]);

    useEffect(() => {
        if (!dialogOpen) return;
        const id = requestAnimationFrame(() => {
            dialogRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
        });
        return () => cancelAnimationFrame(id);
    }, [dialogOpen, phase, mediaError, sessionError]);

    useEffect(() => {
        if (!finished) return;
        const id = requestAnimationFrame(() => replayBtnRef.current?.focus());
        return () => cancelAnimationFrame(id);
    }, [finished]);

    const onFocusCapture = (e: ReactFocusEvent<HTMLDivElement>) => {
        // Focus landing on the root itself (hideControlsNow / pointer click) must not pop the controls back up.
        if (e.target === containerRef.current) return;
        revealControls();
    };

    /* Input modality: rings only for remote / keyboard. Pure DOM — never triggers a React render. */
    useEffect(() => {
        const root = containerRef.current;
        if (!root) return;
        const setMode = (m: 'key' | 'pointer') => { if (root.dataset.hpInput !== m) root.dataset.hpInput = m; };
        setMode(IS_TV ? 'key' : 'pointer');
        let ax = -1;
        let ay = -1;
        const onKey = () => { ax = -1; setMode('key'); };
        const onPointer = () => setMode('pointer');
        const onMove = (e: MouseEvent) => {
            // A magic-remote pointer jitters; only a real sweep counts as "the user switched to pointing".
            if (ax < 0) { ax = e.clientX; ay = e.clientY; return; }
            if (Math.abs(e.clientX - ax) + Math.abs(e.clientY - ay) > 24) { setMode('pointer'); ax = e.clientX; ay = e.clientY; }
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('mousedown', onPointer, true);
        window.addEventListener('pointerdown', onPointer, true);
        window.addEventListener('touchstart', onPointer, true);
        window.addEventListener('mousemove', onMove, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('mousedown', onPointer, true);
            window.removeEventListener('pointerdown', onPointer, true);
            window.removeEventListener('touchstart', onPointer, true);
            window.removeEventListener('mousemove', onMove, true);
        };
    }, []);

    useEffect(() => {
        const tz = (window as unknown as { tizen?: { tvinputdevice?: { registerKey?: (k: string) => void; unregisterKey?: (k: string) => void } } }).tizen;
        const keys = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward'];
        try { keys.forEach(k => tz?.tvinputdevice?.registerKey?.(k)); } catch { /* not Tizen */ }
        return () => { try { keys.forEach(k => tz?.tvinputdevice?.unregisterKey?.(k)); } catch { /* noop */ } };
    }, []);

    /* ── Remote / keyboard (one stable window listener → always the latest handler) ── */
    const handleLockedBack = useCallback(() => {
        const now = Date.now();
        const previous = lockedBackAtRef.current;
        if (previous !== null && now - previous <= 2000) {
            lockedBackAtRef.current = null;
            closePlayer();
            return;
        }
        lockedBackAtRef.current = now;
        showLockHandle('Hold lock to unlock');
    }, [closePlayer, showLockHandle]);

    const onKeyDown = (e: KeyboardEvent) => {
        const k = e.key;
        const code = e.keyCode;
        const activationKey = lockActivationKeyRef.current;
        if (activationKey && activationKey.key === k && activationKey.code === code) {
            e.preventDefault();
            return;
        }

        const isBackKey = k === 'Escape' || k === 'Backspace' || k === 'BrowserBack'
            || k === 'GoBack' || code === 461 || code === 10009;
        if (phonePlayer && controlsLockedRef.current) {
            if (isBackKey) {
                e.preventDefault();
                handleLockedBack();
                return;
            }
            if (k === 'Tab') {
                if (!lockHandleVisible) {
                    e.preventDefault();
                    showLockHandle();
                }
                return;
            }
            if (document.activeElement === lockHandleRef.current
                && (k === 'Enter' || k === ' ' || k === 'OK' || code === 13 || code === 23)) {
                e.preventDefault();
                if (!e.repeat) {
                    lockActivationKeyRef.current = { key: k, code };
                    unlockControls();
                }
                return;
            }
            e.preventDefault();
            return;
        }

        if (k === 'MediaPlayPause' || k === 'MediaTogglePlayPause' || code === 179) { e.preventDefault(); togglePlay(); return; }
        if (k === 'MediaPlay' || code === 415) { e.preventDefault(); playMedia(); return; }
        if (k === 'MediaPause' || code === 19) { e.preventDefault(); pauseMedia(); return; }
        if (k === 'MediaStop' || code === 413) { e.preventDefault(); closePlayer(); return; }
        if (k === 'MediaFastForward' || code === 417) { e.preventDefault(); seekBy(30); return; }
        if (k === 'MediaRewind' || code === 412) { e.preventDefault(); seekBy(-30); return; }

        if (isMinimized) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return; // never hijack browser shortcuts
        revealControls();

        const t = e.target as HTMLElement | null;
        const nativeActivates = !!t?.closest?.('button, a, input, select, textarea');
        const interactive = nativeActivates || !!t?.closest?.('[role="slider"]');
        const dir = dirOf(k);

        if (isBackKey) {
            e.preventDefault();
            handleBack();
            return;
        }

        if (dialogOpen) {
            if (k === 'Tab') { e.preventDefault(); stepWrap(dialogRef.current, e.shiftKey ? -1 : 1); return; }
            if (dir) { e.preventDefault(); spatialMove(dialogRef.current, dir); return; }
            if ((k === 'Enter' || k === ' ') && nativeActivates) return;
            if (k === ' ') e.preventDefault();
            return;
        }

        if (settingsOpen) {
            if (k === 'Tab') { e.preventDefault(); stepWrap(panelRef.current, e.shiftKey ? -1 : 1); return; }
            if (dir) {
                e.preventDefault();
                // Nothing focusable below/above (e.g. the Info block) → scroll the panel instead of getting stuck.
                if (!spatialMove(panelRef.current, dir) && (dir === 'down' || dir === 'up')) {
                    scrollPanel(panelRef.current, dir === 'down' ? 1 : -1);
                }
                return;
            }
            if ((k === 'Enter' || k === ' ') && nativeActivates) return;
            if (k === ' ') e.preventDefault();
            return;
        }

        const activeElement = document.activeElement;
        const sideCluster = t?.closest?.('[data-hp-side-cluster]')
            ?? (activeElement instanceof Element ? activeElement.closest('[data-hp-side-cluster]') : null);
        const sideKind = sideCluster?.getAttribute('data-hp-side-cluster');
        const sideButtonTarget = t?.closest?.('[data-hp-side-control]')
            ?? (activeElement instanceof Element ? activeElement.closest('[data-hp-side-control]') : null);
        const sideButton = sideButtonTarget instanceof HTMLButtonElement ? sideButtonTarget : null;
        const sideActivation = k === 'Enter' || k === 'OK' || k === ' ' || code === 13 || code === 23;

        if (sideKind && sideButton && sideActivation) {
            e.preventDefault();
            sideButton.click();
            return;
        }
        if ((sideKind === 'brightness' || sideKind === 'volume') && (k === 'ArrowUp' || k === 'ArrowDown')) {
            e.preventDefault();
            stepLinear(
                sideKind === 'brightness' ? brightnessClusterRef.current : volumeClusterRef.current,
                k === 'ArrowDown' ? 1 : -1,
            );
            return;
        }
        if ((sideKind === 'brightness' && k === 'ArrowRight')
            || (sideKind === 'volume' && k === 'ArrowLeft')) {
            e.preventDefault();
            const items = focusablesIn(barRef.current);
            (sideKind === 'brightness' ? items[0] : items[items.length - 1])?.focus();
            return;
        }

        if (nativeActivates && (k === 'Enter' || k === ' ')) return; // the focused button handles its own activation

        const inTop = !!t?.closest?.('[data-hp-top]');
        const inBar = !!t?.closest?.('[data-hp-bar]');
        const onScrub = !!t?.closest?.('[data-hp-scrubber]');
        const onToast = !!t?.closest?.('[data-hp-toast]');
        const arrow = dir !== null;

        switch (k) {
            case ' ': case 'k': case 'K': case 'Enter':
                e.preventDefault();
                togglePlay(); // OK on the picture, the scrubber or the root → instant play/pause
                break;
            case 'ArrowLeft': case 'j': case 'J':
                e.preventDefault();
                if (arrow) {
                    if (inTop) { stepLinear(topRef.current, -1); break; }
                    if (!phonePlayer && (inBar || barRef.current?.contains(activeElement))) {
                        const items = focusablesIn(barRef.current);
                        if (items[0] === activeElement && brightnessPlusRef.current) {
                            brightnessPlusRef.current.focus();
                            break;
                        }
                    }
                    if (inBar) { stepLinear(barRef.current, -1); break; }
                }
                holdSeek(-1, e.repeat);
                break;
            case 'ArrowRight': case 'l': case 'L':
                e.preventDefault();
                if (arrow) {
                    if (inTop) { stepLinear(topRef.current, 1); break; }
                    if (!phonePlayer && (inBar || barRef.current?.contains(activeElement))) {
                        const items = focusablesIn(barRef.current);
                        if (items[items.length - 1] === activeElement && volumePlusRef.current) {
                            volumePlusRef.current.focus();
                            break;
                        }
                    }
                    if (inBar) { stepLinear(barRef.current, 1); break; }
                }
                holdSeek(1, e.repeat);
                break;
            case 'ArrowUp':
                e.preventDefault();
                if (inBar) scrubberRef.current?.focus();
                else if (onScrub) (resumeBtnRef.current ?? backBtnRef.current)?.focus();
                else if (onToast) backBtnRef.current?.focus();
                else if (!inTop) { revealControls(); playBtnRef.current?.focus(); }
                break;
            case 'ArrowDown':
                e.preventDefault();
                if (inTop || onToast) scrubberRef.current?.focus();
                else if (onScrub) playBtnRef.current?.focus();
                else {
                    if (inBar) containerRef.current?.focus({ preventScroll: true });
                    if (playingRef.current && !bufferingRef.current) hideControlsNow();
                }
                break;
            case 'Home': if (onScrub) { e.preventDefault(); seekTo(0); } break;
            case 'End': if (onScrub) { e.preventDefault(); seekTo(durationRef.current); } break;
            case 'm': case 'M': toggleMute(); break;
            case 'f': case 'F': toggleFullscreen(); break;
            case 'c': case 'C': cycleAspect(); break;
            case '<': case ',': if (k === '<' || e.shiftKey) stepRate(-1); break;
            case '>': case '.': if (k === '>' || e.shiftKey) stepRate(1); break;
            default:
                if (/^[0-9]$/.test(k) && !interactive && durationRef.current > 0) {
                    e.preventDefault();
                    seekTo(durationRef.current * Number(k) / 10);
                }
        }
    };
    keyHandlerRef.current = onKeyDown;

    useEffect(() => {
        const down = (e: KeyboardEvent) => keyHandlerRef.current?.(e);
        const up = (e: KeyboardEvent) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'j' || e.key === 'l') holdRef.current = null;
            const activationKey = lockActivationKeyRef.current;
            if (activationKey && (activationKey.key === e.key || activationKey.code === e.keyCode)) {
                lockActivationKeyRef.current = null;
            }
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
        };
    }, []);

    useEffect(() => () => {
        [hideTimer, bufTimer, flashTimer, resumeTimer, seekGateRef].forEach(r => { if (r.current) clearTimeout(r.current); });
        toastTimers.current.forEach(t => clearTimeout(t));
        toastTimers.current.clear();
        if (indicatorFadeTimer.current) clearTimeout(indicatorFadeTimer.current);
        if (lockHandleTimer.current) clearTimeout(lockHandleTimer.current);
        if (lockedNoticeTimer.current) clearTimeout(lockedNoticeTimer.current);
        if (lockHoldTimer.current) clearTimeout(lockHoldTimer.current);
        if (lockHoldProgressTimer.current) clearInterval(lockHoldProgressTimer.current);
    }, []);

    const onVideoPointerDown = (e: ReactPointerEvent<HTMLVideoElement>) => {
        const video = videoRef.current;
        if (!phonePlayer || controlsLockedRef.current || e.target !== video || !video || !e.isPrimary || e.button !== 0
            || !isVideo || !src || phase !== 'ready' || video.readyState < 2
            || buffering || finished || isMinimized || dialogOpen || settingsOpen) return;

        const isInside = (element: HTMLDivElement | null) => {
            const rect = element?.getBoundingClientRect();
            return !!rect && e.clientX >= rect.left && e.clientX <= rect.right
                && e.clientY >= rect.top && e.clientY <= rect.bottom;
        };
        if (isInside(topRef.current) || isInside(bottomControlsRef.current)
            || isInside(barRef.current) || isInside(scrubberRef.current)) return;

        const rect = video.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const side = selectDragSide(e.clientX, rect.left, rect.width);
        const startValue = side === 'left'
            ? prefsRef.current.brightness
            : prefsRef.current.muted ? 0 : prefsRef.current.volume;
        surfaceGestureRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startValue,
            stageHeight: rect.height,
            side,
            controlsVisible,
            claimed: false,
        };
    };

    const finishSurfaceGesture = (pointerId: number, suppressClick: boolean) => {
        const gesture = surfaceGestureRef.current;
        if (!gesture || gesture.pointerId !== pointerId) return;
        surfaceGestureRef.current = null;
        if (!gesture.claimed) return;

        if (suppressClick) suppressSurfaceClickUntilRef.current = Date.now() + 300;
        if (gesture.controlsVisible) revealControls();
        setGestureIndicator(current => current ? { ...current, visible: false } : null);
        if (indicatorFadeTimer.current) clearTimeout(indicatorFadeTimer.current);
        indicatorFadeTimer.current = setTimeout(() => {
            setGestureIndicator(null);
            indicatorFadeTimer.current = null;
        }, 800);
    };

    const onSurfacePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        const gesture = surfaceGestureRef.current;
        if (!gesture || gesture.pointerId !== e.pointerId) return;
        if (controlsLockedRef.current || !phonePlayer || !isVideo || !src || phase !== 'ready' || buffering || finished
            || isMinimized || dialogOpen || settingsOpen) {
            finishSurfaceGesture(e.pointerId, true);
            return;
        }

        const deltaX = e.clientX - gesture.startX;
        const deltaY = e.clientY - gesture.startY;
        if (!gesture.claimed) {
            if (!shouldClaimVerticalDrag(deltaX, deltaY)) return;
            gesture.claimed = true;
            if (gesture.side === 'right'
                && shouldUseDeviceVolumeButtons(phonePlayer, volumeWritable)) {
                gesture.hintText = 'Use device volume buttons';
            }
            if (gesture.controlsVisible && hideTimer.current) {
                clearTimeout(hideTimer.current);
                hideTimer.current = null;
            }
            if (indicatorFadeTimer.current) clearTimeout(indicatorFadeTimer.current);
            try { videoRef.current?.setPointerCapture(e.pointerId); } catch { /* older WebViews */ }
        }

        const value = gesture.hintText
            ? gesture.startValue
            : gesture.side === 'left'
                ? clampBrightness(calculateDragValue(gesture.startValue, gesture.startY, e.clientY, gesture.stageHeight))
                : clampVolume(calculateDragValue(gesture.startValue, gesture.startY, e.clientY, gesture.stageHeight));

        if (!gesture.hintText) {
            if (gesture.side === 'left') {
                if (Math.abs(value - prefsRef.current.brightness) > 0.001) patchPrefs({ brightness: value });
            } else {
                const muted = value === 0;
                if (Math.abs(value - prefsRef.current.volume) > 0.001 || muted !== prefsRef.current.muted) {
                    patchPrefs({ volume: value, muted });
                }
            }
        }
        setGestureIndicator({
            kind: gesture.side === 'left' ? 'brightness' : 'volume',
            value,
            side: gesture.side,
            visible: true,
            fadeMs: 800,
            hintText: gesture.hintText,
        });
        e.preventDefault();
    };

    const onSurfacePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => finishSurfaceGesture(e.pointerId, true);
    const onSurfacePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => finishSurfaceGesture(e.pointerId, false);

    const onLockHandlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
        if (!controlsLockedRef.current || !e.isPrimary || e.button !== 0) return;
        clearLockHandleTimer();
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        setLockedNoticeVisible(false);
        lockHandleGestureRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
        };
        setLockHandleDragging(true);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        startLockHold(e.pointerId);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older WebViews */ }
    };

    const onLockHandlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const gesture = lockHandleGestureRef.current;
        if (!gesture || gesture.pointerId !== e.pointerId) return;
        const deltaX = e.clientX - gesture.startX;
        const deltaY = e.clientY - gesture.startY;
        const classification = classifyLockGesture(deltaX, deltaY);
        if (classification !== 'tap' && lockHoldStartedAtRef.current !== null) clearLockHold();
        setLockHandleOffset(Math.max(0, Math.min(56, deltaX)));
        setLockHandleDragProgress(
            classification === 'drag' ? getLockedDragProgress(deltaX) : 0,
        );
        setLockHandleThresholdReached(
            classification === 'drag' && shouldToggleLockedPlayback(deltaX),
        );
        e.preventDefault();
    };

    const onLockHandlePointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const gesture = lockHandleGestureRef.current;
        if (!gesture || gesture.pointerId !== e.pointerId) return;
        const startedAt = lockHoldStartedAtRef.current;
        const holdCompleted = lockHoldCompletedRef.current
            || (startedAt !== null && shouldUnlockAfterLockHold(Date.now() - startedAt));
        const deltaX = e.clientX - gesture.startX;
        const deltaY = e.clientY - gesture.startY;
        const classification = classifyLockGesture(deltaX, deltaY);
        lockHandleGestureRef.current = null;
        setLockHandleDragging(false);
        setLockHandleOffset(0);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        clearLockHold();
        e.preventDefault();

        if (holdCompleted) {
            unlockControls();
            return;
        }
        if (classification === 'tap') {
            showLockedNotice();
            scheduleLockHandleHide();
            return;
        }
        if (classification === 'drag' && shouldToggleLockedPlayback(deltaX)) {
            const video = videoRef.current;
            if (video) {
                const action = getLockedPlaybackAction(playing);
                if (action === 'pause') pauseMedia();
                else playMedia();
                showLockedNotice(action === 'pause' ? 'paused' : 'playing');
            }
        }
        scheduleLockHandleHide();
    };

    const onLockHandlePointerCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const gesture = lockHandleGestureRef.current;
        if (!gesture || gesture.pointerId !== e.pointerId) return;
        lockHandleGestureRef.current = null;
        setLockHandleDragging(false);
        setLockHandleOffset(0);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        clearLockHold();
        scheduleLockHandleHide();
    };

    const onLockHandleLostPointerCapture = (e: ReactPointerEvent<HTMLButtonElement>) => {
        onLockHandlePointerCancel(e);
    };

    /* ── Root pointer handlers ── */
    const isPhoneVideoSurface = (target: EventTarget | null) =>
        phonePlayer && target instanceof Element && !!target.closest('video');
    const onRootTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
        if (!isPhoneVideoSurface(e.target)) revealControls();
    };
    const onRootMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
        if (isPhoneVideoSurface(e.target)) return;
        const now = performance.now();
        if (now - lastMoveRef.current < MOVE_THROTTLE_MS) return;
        lastMoveRef.current = now;
        revealControls();
    };
    const onRootClick = (e: ReactMouseEvent<HTMLDivElement>) => {
        if (!isPhoneVideoSurface(e.target)) revealControls();
        const root = containerRef.current;
        if (root && root.dataset.hpInput === 'pointer') {
            // A mouse/touch click must not leave a focused control behind (no lingering highlight, Space keeps toggling playback).
            const btn = (e.target as HTMLElement).closest?.('button');
            if (btn && btn.closest('[data-hp-bar], [data-hp-top]')) root.focus({ preventScroll: true });
        }
    };
    const onVideoSurfaceClick = () => {
        if (controlsLockedRef.current) {
            showLockHandle();
            showLockedNotice();
            return;
        }
        if (suppressSurfaceClickUntilRef.current > Date.now()) {
            suppressSurfaceClickUntilRef.current = 0;
            return;
        }
        suppressSurfaceClickUntilRef.current = 0;
        if (resolveSurfaceTap(playerKind) === 'toggle-controls') {
            if (controlsVisible) hideControlsNow();
            else revealControls();
            return;
        }
        togglePlay();
    };

    /* ── Derived ── */
    const volEff = prefs.muted ? 0 : prefs.volume;
    const VolIcon = prefs.muted || volEff === 0 ? VolumeX : volEff < 0.5 ? Volume1 : Volume2;
    const lockedNoticeCopy = getLockNotice(lockedNoticeAction);
    const lockedPlaybackAction = getLockedPlaybackAction(playing);
    const lockHandleRightDragging = lockHandleDragging && lockHandleDragProgress > 0;
    const AspectIcon = ASPECT_META[prefs.aspect].icon;
    const preparingStream = phase === 'starting' || (phase === 'ready' && !src);
    const errorMessage = mediaError ?? sessionError;
    const streamToken = useMemo(() => {
        if (!src) return null;
        try { return new URL(src).searchParams.get('t'); } catch { return null; }
    }, [src]);
    const trackSrcs = useMemo(() => {
        const legacyToken = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') : null;
        return subs.map(s => resolveApiUrl(`${s.url}${s.url.includes('?') ? '&' : '?'}${
            mode === 'signed' ? `t=${encodeURIComponent(streamToken ?? '')}` : `token=${encodeURIComponent(legacyToken ?? '')}`
        }`));
    }, [subs, mode, streamToken]);
    const audioLabel = nativeAudio.length > 1
        ? (nativeAudio.find(t => t.enabled)?.label ?? 'Default')
        : serverAudio.length > 1
            ? (serverAudio.find(t => t.index === (audioIndex ?? 0))?.label
                ?? serverAudio.find(t => t.default)?.label ?? 'Default')
            : 'Single track';

    const readBufferedAhead = useCallback(() => {
        const v = videoRef.current;
        if (!v) return '0s';
        return `${Math.max(0, Math.floor(bufferedEndOf(v) - v.currentTime))}s`;
    }, []);

    const infoRows = useMemo<InfoItem[]>(() => [
        { k: 'Container', v: container },
        { k: 'MIME', v: details.mime_type || 'unknown' },
        { k: 'Size', v: fmtBytes(details.file_size) || '—' },
        { k: 'Resolution', v: details.width && details.height ? `${details.width}×${details.height}` : '—' },
        { k: 'Quality', v: currentQuality === 1080 ? '1080p (Original)' : `${currentQuality}p` },
        { k: 'Audio', v: audioLabel },
        { k: 'Buffered ahead', live: readBufferedAhead },
        { k: 'Speed', v: `${prefs.rate}×` },
        { k: 'Aspect', v: ASPECT_META[prefs.aspect].label },
        { k: 'Device', v: deviceLabel },
        { k: 'Stream', v: mode === 'signed' ? 'Signed (per-file, per-device)' : 'Legacy' },
    ], [container, details.mime_type, details.file_size, details.width, details.height,
        currentQuality, audioLabel, readBufferedAhead, prefs.rate, prefs.aspect, deviceLabel, mode]);

    const currentAudio = audioIndex ?? (serverAudio.find(t => t.default)?.index ?? 0);
    const showCtl = effectiveShow;
    const phoneWebkitFullscreen = !fsSupported && webkitFullscreenSupported && isPhonePlayer();

    /* ═══════════════════════════════ Render ═══════════════════════════════ */

    return (
        <div
            ref={containerRef}
            data-hp-root
            role="region"
            aria-label={`Playing ${file.file_name}`}
            tabIndex={-1}
            className={`fixed z-[100] font-sans outline-none ${
                isMinimized
                    ? 'inset-x-0 bottom-0 border-t border-[oklch(26%_0.026_262)] bg-[oklch(17%_0.02_262)] shadow-[0_-12px_40px_rgba(0,0,0,0.6)]'
                    : 'inset-0 bg-black'
            }`}
            style={isMinimized
                ? { height: 'calc(5rem + env(safe-area-inset-bottom))', paddingBottom: 'env(safe-area-inset-bottom)' }
                : { cursor: playing && !controlsVisible ? 'none' : 'default' }}
            onMouseMove={!isMinimized ? onRootMouseMove : undefined}
            onTouchStart={!isMinimized ? onRootTouchStart : undefined}
            onPointerMove={!isMinimized && phonePlayer && isVideo ? onSurfacePointerMove : undefined}
            onPointerUp={!isMinimized && phonePlayer && isVideo ? onSurfacePointerUp : undefined}
            onPointerCancel={!isMinimized && phonePlayer && isVideo ? onSurfacePointerCancel : undefined}
            onClick={!isMinimized ? onRootClick : undefined}
            onFocusCapture={onFocusCapture}
            onContextMenu={(e) => e.preventDefault()}
        >
            <style>{PLAYER_CSS}</style>

            {/* The stage stays mounted while minimized (collapsed to 1px) so the <video> keeps playing in the mini bar. */}
            <div
                className={isMinimized ? 'pointer-events-none absolute left-0 top-0 h-px w-px overflow-hidden opacity-0' : 'absolute inset-0'}
                aria-hidden={isMinimized || undefined}
            >
                {videoMounted && (
                    <video
                        ref={videoRef}
                        src={src ?? undefined}
                        className="h-full w-full"
                        style={{
                            objectFit: ASPECT_FIT[prefs.aspect],
                            touchAction: phonePlayer && isVideo ? 'none' : undefined,
                        }}
                        playsInline
                        preload="auto"
                        crossOrigin={subs.length > 0 ? 'anonymous' : undefined}
                        controls={false}
                        onPointerDown={phonePlayer && isVideo ? onVideoPointerDown : undefined}
                        onClick={onVideoSurfaceClick}
                        onDoubleClick={fsSupported && !phonePlayer ? toggleFullscreen : undefined}
                        onPlay={() => {
                            setPlaying(true);
                            setFinished(false);
                            revealControls();
                        }}
                        onPause={() => {
                            setPlaying(false);
                            setControlsVisible(true);
                            if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
                            saveProgress();
                        }}
                        onTimeUpdate={onTimeUpdate}
                        onProgress={syncBars}
                        onLoadedMetadata={onLoadedMetadata}
                        onDurationChange={() => {
                            const v = videoRef.current;
                            if (v && Number.isFinite(v.duration) && v.duration > 0) {
                                setDuration(v.duration); durationRef.current = v.duration; syncBars();
                            }
                        }}
                        onWaiting={startBuf}
                        onStalled={startBuf}
                        onSeeking={startBuf}
                        onSeeked={endBuf}
                        onPlaying={() => {
                            endBuf();
                            setPlaying(true);
                            revealControls();
                        }}
                        onCanPlay={endBuf}
                        onError={() => { void onMediaError(); }}
                        onEnded={onEnded}
                        onVolumeChange={onVolumeChange}
                        onRateChange={onRateChange}
                    >
                        {subs.map((s, i) => (
                            <track
                                key={s.lang}
                                kind="subtitles"
                                src={trackSrcs[i]}
                                srcLang={s.lang}
                                label={s.label || s.lang}
                            />
                        ))}
                    </video>
                )}

                {videoMounted && prefs.brightness < 1 && (
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-[12] bg-black"
                        style={{ opacity: 1 - prefs.brightness }}
                    />
                )}
                {gestureIndicator && !controlsLocked && !isMinimized && (
                    <GestureIndicator {...gestureIndicator} />
                )}
                {controlsLocked && lockedNoticeVisible && !isMinimized && (
                    <div className="pointer-events-none absolute left-1/2 top-16 z-[140] -translate-x-1/2 rounded-xl border border-white/15 bg-black/55 px-4 py-2 text-center text-[13px] font-semibold leading-tight text-white/85 shadow-xl" role="status" aria-live="polite">
                        <span className="block">{lockedNoticeCopy.title}</span>
                        {lockedNoticeCopy.subtitle && (
                            <span className="mt-1 block text-[11px] font-medium text-white/70">
                                {lockedNoticeCopy.subtitle}
                            </span>
                        )}
                    </div>
                )}
                {controlsLocked && lockHandleVisible && !isMinimized && (
                    <div
                        className={`pointer-events-none absolute left-3 top-1/2 z-50 flex flex-col items-start gap-1 ${lockHandleDragging ? 'transition-none' : 'transition-transform duration-150 ease-out'}`}
                        style={{ transform: `translate3d(${lockHandleOffset}px, -50%, 0)` }}
                    >
                        <span
                            aria-hidden="true"
                            className="pointer-events-none absolute left-8 top-1/2 z-0 h-1 w-14 -translate-y-1/2 rounded-full bg-white/10"
                            style={{
                                opacity: lockHandleDragging ? 0.25 + lockHandleDragProgress * 0.65 : 0.2,
                                transform: `translate3d(0, -50%, 0) scaleX(${Math.max(lockHandleDragProgress, 0.12)})`,
                                transformOrigin: 'left center',
                            }}
                        />
                        <div className="relative z-10 flex items-center gap-2">
                            <button
                                ref={lockHandleRef}
                                type="button"
                                data-hp-lock-handle
                                aria-label="Unlock controls"
                                aria-pressed="true"
                                aria-describedby={`hp-lock-unlock-hint hp-lock-playback-description${lockHandleHint ? ' hp-lock-handle-hint' : ''}`}
                                onClick={(e) => { if (e.detail === 0) unlockControls(); }}
                                onPointerDown={onLockHandlePointerDown}
                                onPointerMove={onLockHandlePointerMove}
                                onPointerUp={onLockHandlePointerUp}
                                onPointerCancel={onLockHandlePointerCancel}
                                onLostPointerCapture={onLockHandleLostPointerCapture}
                                className={`hp-focus pointer-events-auto relative flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 shadow-lg transition-opacity duration-100 ${lockHandleThresholdReached ? 'hp-lock-drag-confirm' : ''}`}
                                style={{
                                    touchAction: 'none',
                                    backgroundColor: lockHandleDragging
                                        ? `rgba(255,255,255,${0.1 + lockHandleDragProgress * 0.16})`
                                        : undefined,
                                    borderColor: lockHandleDragging
                                        ? `rgba(255,255,255,${0.15 + lockHandleDragProgress * 0.3})`
                                        : undefined,
                                }}
                            >
                                <Lock className="h-4 w-4" aria-hidden="true" />
                                <svg
                                    aria-hidden="true"
                                    className="pointer-events-none absolute -inset-1 h-12 w-12"
                                    viewBox="0 0 48 48"
                                    style={{ opacity: lockHoldProgress > 0 ? 1 : 0, transform: 'rotate(-90deg)' }}
                                >
                                    <circle cx="24" cy="24" r="21" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="2" />
                                    <circle
                                        cx="24"
                                        cy="24"
                                        r="21"
                                        fill="none"
                                        stroke="color-mix(in oklab, oklch(82% 0.11 256) 95%, transparent)"
                                        strokeWidth="2"
                                        strokeDasharray="132"
                                        strokeDashoffset={132 * (1 - lockHoldProgress)}
                                    />
                                </svg>
                            </button>
                            {lockHandleRightDragging ? (
                                <span aria-hidden="true" className="relative block h-4 w-7">
                                    <span
                                        className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-white/70 transition-opacity duration-75"
                                        style={{ opacity: 0.2 + lockHandleDragProgress * 0.65 }}
                                    />
                                    <span
                                        className="absolute left-0 top-1/2 transition-transform duration-75 ease-out"
                                        style={{ transform: `translate(${lockHandleDragProgress * 22}px, -50%)` }}
                                    >
                                        <span className={`block h-1.5 w-1.5 rounded-full bg-white/90 shadow-sm ${lockHandleThresholdReached ? 'hp-lock-drag-confirm' : ''}`} />
                                    </span>
                                </span>
                            ) : (
                                <>
                                    <ChevronRight
                                        aria-hidden="true"
                                        className="hp-lock-arrow-cue h-4 w-4 text-white/70"
                                    />
                                    {lockedPlaybackAction === 'pause'
                                        ? <Pause className="h-3.5 w-3.5 text-white/75" aria-hidden="true" />
                                        : <Play className="h-3.5 w-3.5 text-white/75" aria-hidden="true" />}
                                </>
                            )}
                        </div>
                        {lockHandleHint && (
                            <span id="hp-lock-handle-hint" className="pointer-events-none ml-1 rounded-full border border-white/15 bg-black/55 px-3 py-2 text-xs font-medium text-white/85 shadow-lg">
                                {lockHandleHint}
                            </span>
                        )}
                        <span id="hp-lock-unlock-hint" className="sr-only">
                            Touch and hold the lock for one second to unlock. Keyboard activation also unlocks controls.
                        </span>
                        <span id="hp-lock-playback-description" className="sr-only">
                            {lockedPlaybackAction === 'pause'
                                ? 'Drag right to pause playback while controls remain locked.'
                                : 'Drag right to resume playback while controls remain locked.'}
                        </span>
                    </div>
                )}

                {videoMounted && !isVideo && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                        <div
                            className="absolute inset-0"
                            style={{
                                background:
                                    'radial-gradient(60% 50% at 30% 20%, color-mix(in oklab, oklch(60% 0.19 258) 16%, transparent), transparent 70%),' +
                                    'radial-gradient(50% 40% at 75% 75%, color-mix(in oklab, oklch(60% 0.19 258) 10%, transparent), transparent 70%)',
                            }}
                        />
                        <div className="hp-scale-in relative flex flex-col items-center px-8 text-center">
                            <div className="mb-6 flex h-52 w-52 items-center justify-center overflow-hidden rounded-3xl border border-[color-mix(in_oklab,oklch(60%_0.19_258)_25%,transparent)] bg-[oklch(17%_0.02_262)] shadow-[0_25px_70px_-20px_color-mix(in_oklab,oklch(60%_0.19_258)_45%,transparent)] sm:h-64 sm:w-64">
                                {thumbSrc
                                    ? <img src={thumbSrc} alt="" className="h-full w-full object-cover" />
                                    : <Music className="h-20 w-20 text-[oklch(60%_0.19_258)]" />}
                            </div>
                            <p className="max-w-xl truncate text-xl font-bold text-[oklch(96%_0.01_255)] sm:text-2xl">{file.file_name}</p>
                            <p className="mt-1 font-mono text-sm font-semibold text-[oklch(82%_0.11_256)]">
                                <TimeText store={secStore} /> / {fmtTime(duration)}
                            </p>
                        </div>
                    </div>
                )}

                {preparingStream && !errorMessage && phase !== ('limited' as SessionPhase) && (
                    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-5">
                        <HearthMark />
                        <div className="flex items-center gap-3 text-[oklch(70%_0.02_258)]">
                            <Loader2 className="hp-spin h-5 w-5 text-[oklch(60%_0.19_258)]" />
                            <span className="text-sm font-semibold">Preparing your stream…</span>
                        </div>
                        <span className="text-xs text-[oklch(62%_0.02_258)]">{deviceLabel} · signed for this device only</span>
                    </div>
                )}

                {/* Buffering: a bare spinner. Initial load, quality/audio restarts and genuine stalls only. */}
                {videoMounted && buffering && !errorMessage && !finished && phase === 'ready' && (
                    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center" role="status">
                        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-black/45">
                            <Loader2 className="hp-spin h-9 w-9 text-[oklch(60%_0.19_258)]" />
                        </div>
                        <span className="sr-only">Buffering</span>
                    </div>
                )}

                {!controlsLocked && <SeekFlash store={flashStore} />}

                {videoMounted && phase === 'ready' && !playing && !buffering && !finished && !errorMessage && !controlsLocked && (
                    <div className="absolute left-1/2 top-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-6 sm:gap-8">
                        <button
                            type="button" aria-label="Back 10 seconds" onClick={seekBack10}
                            className="hp-focus hidden h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white/80 transition-[background-color,color] duration-150 hover:bg-white/20 hover:text-white [@media(pointer:coarse)]:flex"
                        >
                            <Rewind className="h-7 w-7" />
                        </button>
                        <button
                            type="button" aria-label="Play" onClick={togglePlay}
                            className="hp-focus flex h-20 w-20 items-center justify-center rounded-full border border-[color-mix(in_oklab,oklch(82%_0.11_256)_30%,transparent)] bg-[color-mix(in_oklab,oklch(82%_0.11_256)_16%,transparent)] text-[oklch(96%_0.01_255)] transition-[background-color,transform] duration-150 hover:scale-105 hover:bg-[color-mix(in_oklab,oklch(82%_0.11_256)_24%,transparent)] active:scale-95"
                        >
                            <Play className="ml-1 h-10 w-10 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]" />
                        </button>
                        <button
                            type="button" aria-label="Forward 10 seconds" onClick={seekFwd10}
                            className="hp-focus hidden h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white/80 transition-[background-color,color] duration-150 hover:bg-white/20 hover:text-white [@media(pointer:coarse)]:flex"
                        >
                            <FastForward className="h-7 w-7" />
                        </button>
                    </div>
                )}

                {phonePlayer && isVideo && videoMounted && phase === 'ready' && playing
                    && showCtl && !buffering && !dialogOpen && !finished && !isMinimized && !controlsLocked && (
                        <div className="absolute left-1/2 top-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-6 sm:gap-8">
                            <button
                                type="button" aria-label="Back 10 seconds" onClick={seekBack10}
                                className="hp-focus flex h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white/80 transition-[background-color,color] duration-150 hover:bg-white/20 hover:text-white"
                            >
                                <Rewind className="h-7 w-7" />
                            </button>
                            <button
                                type="button" aria-label="Pause" onClick={togglePlay}
                                className="hp-focus flex h-20 w-20 items-center justify-center rounded-full border border-[color-mix(in_oklab,oklch(82%_0.11_256)_30%,transparent)] bg-[color-mix(in_oklab,oklch(82%_0.11_256)_16%,transparent)] text-[oklch(96%_0.01_255)] transition-[background-color,transform] duration-150 hover:scale-105 hover:bg-[color-mix(in_oklab,oklch(82%_0.11_256)_24%,transparent)] active:scale-95"
                            >
                                <Pause className="h-10 w-10 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]" />
                            </button>
                            <button
                                type="button" aria-label="Forward 10 seconds" onClick={seekFwd10}
                                className="hp-focus flex h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white/80 transition-[background-color,color] duration-150 hover:bg-white/20 hover:text-white"
                            >
                                <FastForward className="h-7 w-7" />
                            </button>
                        </div>
                    )}

                {finished && !errorMessage && (
                    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/55 p-6">
                        <div className="hp-scale-in w-full max-w-sm rounded-2xl border border-[oklch(26%_0.026_262)] bg-[oklch(17%_0.02_262)] p-6 text-center shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
                            <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-[color-mix(in_oklab,oklch(60%_0.19_258)_40%,transparent)] bg-[color-mix(in_oklab,oklch(60%_0.19_258)_15%,transparent)]">
                                <Check className="h-7 w-7 text-[oklch(60%_0.19_258)]" />
                            </span>
                            <h2 className="text-lg font-bold text-[oklch(96%_0.01_255)]">Finished</h2>
                            <p className="mb-5 mt-1 text-sm text-[oklch(70%_0.02_258)]">Marked as watched — it won't linger in Continue Watching.</p>
                            <div className="flex gap-3">
                                <button
                                    type="button" ref={replayBtnRef}
                                    onClick={() => { setFinished(false); seekTo(0); playMedia(); }}
                                    className={`${BTN_PRIMARY} flex-1`}
                                >
                                    <RotateCcw className="h-4 w-4" /> Watch again
                                </button>
                                <button type="button" onClick={closePlayer} className={BTN_GHOST}>Close</button>
                            </div>
                        </div>
                    </div>
                )}

                {resumeToast && !controlsLocked && !settingsOpen && !dialogOpen && phase === 'ready' && (
                    <div
                        data-hp-controls data-hp-toast
                        className="hp-fade-up absolute bottom-32 left-[3.5%] z-40 flex items-center gap-3 rounded-xl border border-[color-mix(in_oklab,oklch(60%_0.19_258)_35%,transparent)] bg-[color-mix(in_oklab,oklch(17%_0.02_262)_95%,transparent)] px-4 py-2.5 shadow-xl"
                    >
                        <RotateCcw className="h-4 w-4 shrink-0 text-[oklch(60%_0.19_258)]" />
                        <span className="text-sm font-semibold text-[oklch(96%_0.01_255)]">
                            Resumed from <span className="font-mono text-[oklch(82%_0.11_256)]">{fmtTime(resumePointRef.current ?? 0)}</span>
                        </span>
                        <button
                            type="button" ref={resumeBtnRef}
                            onClick={() => { seekTo(0); setResumeToast(false); playMedia(); }}
                            className="hp-focus rounded-lg border border-[oklch(38%_0.03_260)] bg-[oklch(26%_0.026_262)] px-3 py-1.5 text-xs font-bold text-[oklch(82%_0.11_256)] transition-[border-color] duration-150 hover:border-[color-mix(in_oklab,oklch(60%_0.19_258)_60%,transparent)]"
                        >
                            Start over
                        </button>
                    </div>
                )}

                {/* Controls overlay. Click-through by design (see PLAYER_CSS [data-hp-wrap]): only real buttons and
                    sliders capture the pointer; other taps reach the device-specific <video> surface handler. */}
                {videoMounted && phase === 'ready' && !dialogOpen && !finished && !controlsLocked && (
                    <div
                        ref={ctlWrapRef}
                        data-hp-controls data-hp-wrap data-on={showCtl ? '1' : '0'}
                        className={`absolute inset-0 z-30 transition-opacity duration-300 ${showCtl ? 'opacity-100' : 'opacity-0'}`}
                    >
                        <div
                            ref={topRef} data-hp-top
                            className="absolute inset-x-0 top-0 flex items-start justify-between gap-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent px-[3.5%] pb-12"
                            style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
                        >
                            <div className="flex min-w-0 items-center gap-3">
                                <IconBtn label="Back to library" refEl={backBtnRef} onClick={closePlayer} icon={ArrowLeft} iconClass="h-6 w-6" />
                                <div className="min-w-0">
                                    <h1 className="truncate text-lg font-bold text-white md:text-xl">{file.file_name}</h1>
                                    <p className="truncate text-xs font-medium text-[oklch(70%_0.02_258)]">
                                        {deviceLabel} · {container}{details.file_size ? ` · ${fmtBytes(details.file_size)}` : ''}
                                        {currentQuality !== 1080 && ` · ${currentQuality}p`}
                                    </p>
                                </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                                <IconBtn label={prefs.muted ? 'Unmute' : 'Mute'} onClick={toggleMute} active={prefs.muted} icon={VolIcon} />
                                <IconBtn label="Minimize" onClick={minimize} icon={ChevronDown} iconClass="h-6 w-6" />
                                <IconBtn label="Close player" onClick={closePlayer} icon={X} iconClass="h-6 w-6" />
                            </div>
                        </div>

                        <div
                            ref={bottomControlsRef}
                            className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-[3.5%] pt-12"
                            style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
                        >
                            <div className={phonePlayer ? 'flex min-w-0 items-center gap-1 sm:gap-4' : 'flex items-center gap-3 sm:gap-4'}>
                                <span className={phonePlayer
                                    ? 'min-w-[44px] font-mono text-xs font-semibold text-white/90 sm:min-w-[52px] sm:text-sm'
                                    : 'min-w-[52px] font-mono text-sm font-semibold text-white/90'}>
                                    <TimeText store={secStore} />
                                </span>
                                <Scrubber
                                    duration={duration} secStore={secStore}
                                    fillRef={fillRef} bufRef={bufRef} thumbRef={thumbRef} scrubberRef={scrubberRef}
                                    onSeek={seekTo} onDragState={onScrubDrag}
                                />
                                <span className={phonePlayer
                                    ? 'min-w-[44px] text-right font-mono text-xs font-semibold text-white/90 sm:min-w-[52px] sm:text-sm'
                                    : 'min-w-[52px] text-right font-mono text-sm font-semibold text-white/90'}>
                                    {fmtTime(duration)}
                                </span>
                            </div>

                            <div
                                ref={barRef}
                                data-hp-bar
                                className={phonePlayer
                                    ? 'mt-1 flex min-w-0 flex-nowrap items-center justify-between gap-1 sm:gap-2'
                                    : 'mt-1 flex items-center justify-between gap-2'}
                            >
                                <div className={phonePlayer
                                    ? 'flex min-w-0 flex-nowrap items-center gap-0 sm:gap-1.5'
                                    : 'flex items-center gap-1 sm:gap-1.5'}>
                                    <IconBtn
                                        label={playing ? 'Pause' : 'Play'} refEl={playBtnRef} onClick={togglePlay}
                                        icon={playing ? Pause : Play}
                                        iconClass={phonePlayer ? 'h-5 w-5 sm:h-6 sm:w-6' : 'h-6 w-6'}
                                        compact={phonePlayer}
                                    />
                                    <IconBtn label="Back 10 seconds" onClick={seekBack10} icon={Rewind} compact={phonePlayer} />
                                    <IconBtn label="Forward 10 seconds" onClick={seekFwd10} icon={FastForward} compact={phonePlayer} />
                                </div>

                                <div className={phonePlayer
                                    ? 'flex min-w-0 flex-nowrap items-center gap-0 sm:gap-1.5'
                                    : 'flex items-center gap-1 sm:gap-1.5'}>
                                    {/* CROP — cycles fit → fill → stretch, sits left of the gear */}
                                    <IconBtn
                                        label={`Crop / aspect: ${ASPECT_META[prefs.aspect].label} — click to change`}
                                        refEl={cropBtnRef} onClick={cycleAspect} active={prefs.aspect !== 'fit'} icon={AspectIcon}
                                        compact={phonePlayer}
                                    />
                                    <IconBtn
                                        label="Settings" refEl={settingsBtnRef} onClick={openSettings}
                                        active={settingsOpen || prefs.rate !== 1} badge={prefs.rate !== 1} icon={Settings}
                                        compact={phonePlayer}
                                    />
                                    {pipSupported && isVideo && !IS_TV && (
                                        <IconBtn
                                            label="Picture in picture" onClick={togglePiP} active={isPiP} icon={PictureInPicture2}
                                            compact={phonePlayer}
                                        />
                                    )}
                                    {(fsSupported || phoneWebkitFullscreen) && (
                                        <IconBtn
                                            label={isFullscreen || isWebkitFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                                            onClick={toggleFullscreen}
                                            icon={isFullscreen || isWebkitFullscreen ? Minimize : Maximize}
                                            compact={phonePlayer}
                                        />
                                    )}
                                </div>
                            </div>
                        </div>
                        {phonePlayer && !isMinimized && (
                            <button
                                type="button"
                                aria-label="Lock controls"
                                title="Lock controls"
                                onClick={lockControls}
                                className="hp-focus absolute left-3 top-1/2 z-40 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85"
                            >
                                <Lock className="h-4 w-4" aria-hidden="true" />
                            </button>
                        )}
                        {!phonePlayer && (
                            <>
                                <div
                                    ref={brightnessClusterRef}
                                    data-hp-side-cluster="brightness"
                                    role="group"
                                    aria-label="Brightness controls"
                                    className="absolute left-[3.5%] top-1/2 z-40 flex -translate-y-1/2 flex-col gap-2"
                                >
                                    <button
                                        type="button" ref={brightnessPlusRef} data-hp-side-control
                                        aria-label="Increase brightness" title="Increase brightness"
                                        onClick={() => adjustBrightness(1)}
                                        className="hp-focus flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 transition-[background-color,transform] duration-150 hover:bg-white/20 active:scale-95"
                                    >
                                        <Plus className="h-5 w-5" />
                                    </button>
                                    <button
                                        type="button" ref={brightnessMinusRef} data-hp-side-control
                                        aria-label="Decrease brightness" title="Decrease brightness"
                                        onClick={() => adjustBrightness(-1)}
                                        className="hp-focus flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 transition-[background-color,transform] duration-150 hover:bg-white/20 active:scale-95"
                                    >
                                        <Minus className="h-5 w-5" />
                                    </button>
                                </div>
                                <div
                                    ref={volumeClusterRef}
                                    data-hp-side-cluster="volume"
                                    role="group"
                                    aria-label="Volume controls"
                                    className="absolute right-[3.5%] top-1/2 z-40 flex -translate-y-1/2 flex-col gap-2"
                                >
                                    <button
                                        type="button" ref={volumePlusRef} data-hp-side-control
                                        aria-label="Increase volume" title="Increase volume"
                                        onClick={() => adjustVolume(1)}
                                        className="hp-focus flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 transition-[background-color,transform] duration-150 hover:bg-white/20 active:scale-95"
                                    >
                                        <Plus className="h-5 w-5" />
                                    </button>
                                    <button
                                        type="button" ref={volumeMinusRef} data-hp-side-control
                                        aria-label="Decrease volume" title="Decrease volume"
                                        onClick={() => adjustVolume(-1)}
                                        className="hp-focus flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 transition-[background-color,transform] duration-150 hover:bg-white/20 active:scale-95"
                                    >
                                        <Minus className="h-5 w-5" />
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {settingsOpen && !dialogOpen && (
                    <SettingsPanel
                        panelRef={panelRef}
                        onClose={closeSettings}
                        prefs={prefs}
                        onRate={chooseRate}
                        qualities={qualities}
                        currentQuality={currentQuality}
                        onQuality={switchQuality}
                        canPrepare={role === 'admin'}
                        onPrepare={onPrepare}
                        preparing={preparing}
                        nativeAudio={nativeAudio}
                        serverAudio={serverAudio}
                        audioRemux={audioRemux}
                        currentAudio={currentAudio}
                        onNativeAudio={chooseNativeAudio}
                        onServerAudio={switchServerAudio}
                        subs={subs}
                        onSubtitle={chooseSubtitle}
                        info={infoRows}
                    />
                )}

                {phase === 'limited' && (
                    <DeviceLimitDialog
                        dialogRef={dialogRef} active={active} role={role} busy={kickBusy}
                        onKick={(d) => { void kickDevice(d); }} onRetry={retryAll} onClose={closePlayer}
                    />
                )}
                {phase === 'ended' && !mediaError && (
                    <EndedCard dialogRef={dialogRef} onRetry={retryAll} onClose={closePlayer} />
                )}
                {errorMessage && phase !== 'limited' && (
                    <ErrorCard dialogRef={dialogRef} message={errorMessage} onRetry={retryAll} onClose={closePlayer} />
                )}
            </div>

            {isMinimized && (
                <div className="relative flex h-full items-center gap-2 px-3 sm:gap-3 sm:px-6">
                    <div className="absolute inset-x-0 top-0 h-0.5 bg-white/10">
                        <div ref={miniFillRef} className="h-full origin-left bg-gradient-to-r from-[oklch(42%_0.16_260)] to-[oklch(82%_0.11_256)]" style={{ transform: 'scaleX(0)' }} />
                    </div>
                    <button
                        type="button" onClick={expand} aria-label="Expand player"
                        className="hp-focus flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1.5 text-left"
                    >
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[oklch(26%_0.026_262)] bg-[oklch(21%_0.024_262)]">
                            {thumbSrc
                                ? <img src={thumbSrc} alt="" className="h-full w-full object-cover" />
                                : isVideo ? <Film className="h-5 w-5 text-[oklch(60%_0.19_258)]" /> : <Music className="h-5 w-5 text-[oklch(60%_0.19_258)]" />}
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold text-[oklch(96%_0.01_255)]">{file.file_name}</span>
                            <span className="block font-mono text-xs text-[oklch(70%_0.02_258)]"><TimeText store={secStore} /> / {fmtTime(duration)}</span>
                        </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                        <IconBtn label="Back 10 seconds" onClick={seekBack10} icon={Rewind} />
                        <button
                            type="button" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay}
                            className="hp-focus flex h-11 w-11 items-center justify-center rounded-full bg-[oklch(82%_0.11_256)] text-[oklch(17%_0.02_262)] shadow-[0_6px_20px_-4px_color-mix(in_oklab,oklch(60%_0.19_258)_60%,transparent)] transition-[background-color,transform] duration-150 hover:bg-[oklch(90%_0.07_256)] active:scale-90"
                        >
                            {playing ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
                        </button>
                        <IconBtn label="Forward 10 seconds" onClick={seekFwd10} icon={FastForward} />
                        <span className="mx-1 h-6 w-px bg-white/10" />
                        <IconBtn label="Crop / aspect" onClick={cycleAspect} active={prefs.aspect !== 'fit'} icon={AspectIcon} />
                        <IconBtn label="Expand" onClick={expand} icon={ChevronUp} />
                        <IconBtn label="Close player" onClick={closePlayer} icon={X} />
                    </div>
                </div>
            )}

            <div className="pointer-events-none absolute left-1/2 top-16 z-[140] flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
                {!controlsLocked && toasts.map(t => (
                    <div
                        key={t.id}
                        className={`hp-fade-up rounded-xl border px-4 py-2 text-sm font-semibold shadow-xl ${
                            t.kind === 'success' ? 'border-[color-mix(in_oklab,oklch(60%_0.19_258)_50%,transparent)] bg-[color-mix(in_oklab,oklch(17%_0.02_262)_95%,transparent)] text-[oklch(82%_0.11_256)]'
                                : t.kind === 'error' ? 'border-[color-mix(in_oklab,oklch(72%_0.17_27)_50%,transparent)] bg-[color-mix(in_oklab,oklch(17%_0.02_262)_95%,transparent)] text-[oklch(84%_0.08_27)]'
                                    : 'border-[color-mix(in_oklab,oklch(60%_0.19_258)_40%,transparent)] bg-[color-mix(in_oklab,oklch(17%_0.02_262)_95%,transparent)] text-[oklch(82%_0.11_256)]'
                        }`}
                    >
                        {t.msg}
                    </div>
                ))}
            </div>
        </div>
    );
}

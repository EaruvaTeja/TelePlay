/**
 * Hearth — MediaPlayer (TV-first, remote-first)
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS REVISION (TV / D-pad hardening)
 *  · V8 DESIGN (final): Cobalt palette tokens, v8 speed list (0.5–2×), v8 scrub tooltip,
 *    flash messages anchored at 22% from the top, v8 fonts / easing. Behaviour unchanged.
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
 *    audio restarts, and real stalls (readyState < HAVE_FUTURE_DATA for 350ms).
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
 *
 * Kept: settings (Speed → Audio → Subtitles → Picture size
 *       → Info) · read-only server audio tracks · authenticated
 *       subtitle tracks · honest media errors · deduped progress · signed per-file /
 *       per-device tokens · 410 silent pause-renewal · 409 device-limit dialog ·
 *       full remote key map · minimize bar.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PLAYBACK_SPEEDS } from "../lib/playbackSpeeds";
import type {
    FocusEvent as ReactFocusEvent,
    MouseEvent as ReactMouseEvent,
    PointerEvent as ReactPointerEvent,
    ReactNode,
    Ref,
    TouchEvent as ReactTouchEvent,
    CSSProperties,
    ComponentType,
} from 'react';
import {
    AlertTriangle, Check, ChevronDown, FastForward,
    Loader2, Monitor, Music,
    Lock, Pause, Play, Rewind, RotateCcw,
    Smartphone, Tablet, Tv, Users, X,
} from 'lucide-react';
import { ACCESS_KEY, TelegramFile, formatDuration, useUpdateProgress, useFile, api, getAuthSession, isCurrentAuthSession } from '../lib/api';
import { useAppStore } from '../lib/store';
import { getDeviceId, getDeviceKind } from '../lib/device';
import {
    isPhonePlayer,
    calculateDragValue,
    classifyLockGesture,
    clampBrightness,
    clampVolume,
    getLockNotice,
    getLockedDragProgress,
    getLockedPlaybackAction,
    nextSeekCounterTotal,
    nextPlaybackRate,
    phoneDoubleTapDirection,
    resolveSurfaceTap,
    selectDragSide,
    shouldAutoUnlockControlLock,
    shouldClaimVerticalDrag,
    shouldUseDeviceVolumeButtons,
    shouldToggleLockedPlayback,
    shouldUseWebkitFullscreenFallback,
    sliderRatio,
    stepGestureLevel,
    type PlayerDragSide,
    type LockNoticeAction,
    type SeekCounterState,
    type SeekDirection,
} from '../lib/mobilePlayer';
import { captionTextFromCues } from '../lib/captionText';
import { directPlaybackFits, selectAudioOptions } from '../lib/audioTracks';
import { RemuxEngine } from '../lib/remuxEngine';
import { RemuxError, isFileLevelRemuxFailure } from '../lib/remuxPlayback';
import { useThumbnail } from '../lib/useThumbnail';

/* ═══════════════════════════ Types & constants ═══════════════════════════ */

type WebkitVideoElement = HTMLVideoElement & {
    webkitEnterFullscreen?: () => void;
    webkitExitFullscreen?: () => void;
};
type AudioTrackListElement = HTMLVideoElement & {
    audioTracks?: {
        length: number;
        [index: number]: { index?: number; enabled?: boolean; language?: string; label?: string };
    };
};
interface AudioTrackMeta {
    index: number;
    label?: string | null;
    language?: string | null;
    codec?: string | null;
    channels?: number | null;
    default?: boolean;
}
interface SubtitleTrackMeta {
    id: number;
    label: string;
    language?: string | null;
    source: string;
    default?: boolean;
}
interface SubtitleTrack extends SubtitleTrackMeta { lang: string }

type PlayerFile = Omit<TelegramFile, 'subtitles'> & {
    mime_type?: string | null;
    completed?: boolean;
    file_size?: number;
    width?: number | null;
    height?: number | null;
    subtitles?: SubtitleTrackMeta[];
    audio_tracks?: AudioTrackMeta[];
};
interface ActiveDevice { device_id: string; label: string; file_id: number; role: string }
interface InfoItem { k: string; v?: string; live?: () => string }
interface FlashState { dir: 1 | -1; total: number }
type Aspect = 'fill' | 'wide' | 'cinema' | 'standard' | 'original';
type SessionPhase = 'starting' | 'ready' | 'limited' | 'ended' | 'error';
type ReconnectPhase = 'interrupted' | 'restoring' | 'ok';
type ToastKind = 'info' | 'success' | 'error';
type Dir = 'left' | 'right' | 'up' | 'down';
type IconType = typeof Monitor | ComponentType<{ className?: string }>;
interface Prefs {
    volume: number;
    muted: boolean;
    brightness: number;
    rate: number;
    aspect: Aspect;
    subtitleLang: string;
    audioIndex: number | null;
}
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
    fastHoldTimer: ReturnType<typeof setTimeout> | null;
    fastActive: boolean;
}
interface LockHandleGesture {
    pointerId: number;
    startX: number;
    startY: number;
    startCenterY: number;
    midpointY: number;
    toggled: boolean;
}
type MutableRef<T> = { current: T | null };


const PipDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <rect x="12" y="11.5" width="6.5" height="4.5" rx="1" fill="currentColor" stroke="none" />
    </svg>
);
const SubtitleDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <rect x="3" y="5" width="18" height="14" rx="3" />
        <path d="M10.2 10.2a2 2 0 1 0 0 3.6M16.2 10.2a2 2 0 1 0 0 3.6" />
    </svg>
);
const FullscreenDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4" />
    </svg>
);
const MinimizeDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </svg>
);
const FillScreenDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
    </svg>
);
const WideDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden={ariaHidden}>
        <rect x="2.5" y="7" width="19" height="10" rx="2" />
    </svg>
);
const CinemaDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden={ariaHidden}>
        <rect x="2" y="7.5" width="20" height="9" rx="2" />
    </svg>
);
const StandardDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden={ariaHidden}>
        <rect x="4.5" y="5" width="15" height="14" rx="2" />
    </svg>
);
const OriginalDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden={ariaHidden}>
        <rect x="3" y="5" width="18" height="14" rx="2" strokeDasharray="3 2" />
        <rect x="7.5" y="8.5" width="9" height="7" rx="1" />
    </svg>
);
const PlusDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden={ariaHidden}>
        <path d="M12 5v14M5 12h14" />
    </svg>
);
const MinusDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden={ariaHidden}>
        <path d="M5 12h14" />
    </svg>
);
const PlayDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={ariaHidden}>
        <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
    </svg>
);
const PauseDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={ariaHidden}>
        <rect x="6" y="5" width="4.2" height="14" rx="1.6" />
        <rect x="13.8" y="5" width="4.2" height="14" rx="1.6" />
    </svg>
);
const RewindDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={ariaHidden}>
        <path d="M11.5 6.5V17.5L4 12ZM20 6.5V17.5L12.5 12Z" />
    </svg>
);
const FastForwardDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden={ariaHidden}>
        <path d="M12.5 6.5V17.5L20 12ZM4 6.5V17.5L11.5 12Z" />
    </svg>
);
const VolumeDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a9 9 0 0 1 0 12" />
    </svg>
);
const MuteDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6" />
    </svg>
);
const BackDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <path d="M15 18l-6-6 6-6" />
    </svg>
);
const InfoDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.8h.01" />
    </svg>
);
const SettingsDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden={ariaHidden}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
);
const CloseDesignIcon = ({ className, 'aria-hidden': ariaHidden }: { className?: string; 'aria-hidden'?: boolean }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden={ariaHidden}>
        <path d="M6 6l12 12M18 6L6 18" />
    </svg>
);
const ASPECT_ORDER: Aspect[] = ['fill', 'wide', 'cinema', 'standard', 'original'];
const ASPECT_META: Record<Aspect, { label: string; hint: string; icon: IconType }> = {
    fill: { label: 'Fill screen', hint: 'Fill the screen', icon: FillScreenDesignIcon },
    wide: { label: '16:9', hint: 'Wide frame', icon: WideDesignIcon },
    cinema: { label: '21:9', hint: 'Cinema frame', icon: CinemaDesignIcon },
    standard: { label: '4:3', hint: 'Standard frame', icon: StandardDesignIcon },
    original: { label: 'Original', hint: 'Keep source proportions', icon: OriginalDesignIcon },
};
/** Frame ratio (width ÷ height). `null` = fill the stage; 'original' uses the source's own ratio. */
const ASPECT_RATIO: Record<Aspect, number | null> = {
    fill: null, wide: 16 / 9, cinema: 21 / 9, standard: 4 / 3, original: null,
};
const PREFS_KEY = 'hearth_player_prefs';
const DEFAULT_PREFS: Prefs = {
    volume: 0.68,
    muted: false,
    brightness: 1,
    rate: 1,
    aspect: 'fill',
    subtitleLang: 'off',
    audioIndex: null,
};

const HIDE_AFTER_MS = 2500;       // playing controls auto-hide
const HIDE_PAUSED_MS = 3000;      // paused controls auto-hide
const BUFFER_DEBOUNCE_MS = 350;   // a stall must persist this long before the spinner shows
const SEEK_GATE_MS = 120;         // hold-to-seek coalescing window
const SEEK_COUNTER_RESET_MS = 1000;
const PHONE_DOUBLE_TAP_MS = 320;
const LEVEL_INDICATOR_HIDE_MS = 1200;
const LEVEL_INDICATOR_FADE_MS = 250;
const MOVE_THROTTLE_MS = 120;     // mouse-move → reveal throttle
const LOCK_HANDLE_HIDE_MS = 2000;
const LOCK_HINT_MS = 5000;
/* Reconnect / recovery policy: most failures reconnect automatically; the error card is for what cannot recover. */
const SESSION_RETRY_MS = [1500, 3000, 6000, 10000, 15000];   // failed session starts (server asleep, 5xx, network)
const RECONNECT_SHOW_MS = 1800;                               // "Reconnecting / restoring" appears after this
const POPUP_GRACE_MS = 4000;                                  // a reconnect popup waits this long: a hiccup that recovers on its own shows nothing
const RECONNECT_BACKOFF_MS = [2500, 5000, 9000, 15000, 25000]; // wait before each stream retry
const RECONNECT_WATCHDOG_MS = 15000;                          // a retry that does not start playing in time counts as failed
const RECONNECT_MAX_TRIES = 5;                                // after this many, the playback error card is shown
const STABLE_PLAY_MS = 15000;                                 // playback must run this long before the retry budget refills
const STALL_RECONNECT_MS = 20000;                             // after playback has started: no data for this long = a dropped stream
const INITIAL_LOAD_MAX_MS = 45000;                            // before the first frame: no data for this long = a failed start (spinner otherwise)
const SUBTITLE_PREFETCH_MAX = 8;                              // subtitle tracks fetched ahead of time per file (small text files; bounded bandwidth)
const REMUX_BUSY_RETRY_MS = 2000;                            // a switch that finds the server busy is retried after this long
const REMUX_BUSY_RETRY_MAX = 2;                              // ...at most this many times for one choice, then the default track plays
const PAUSE_SAVE_MS = 60000;                                  // paused for exactly this long → progress is saved
const RESUME_KEY = 'hearth_resume_v1';
/* Browser PiP cannot be sized by the app; in-app PiP (TV, laptop) uses this bottom-right box. */
const PIP_BOX_STYLE: CSSProperties = {
    left: 'auto', top: 'auto',
    right: 'max(24px, env(safe-area-inset-right))', bottom: 'max(24px, env(safe-area-inset-bottom))',
    width: 'min(30vw, 480px)', height: 'auto', aspectRatio: '16 / 9', overflow: 'hidden',
    borderRadius: 14, background: '#000', border: '1px solid rgba(255,255,255,.14)',
    boxShadow: '0 18px 48px -12px rgba(0,0,0,.75)', cursor: 'default',
};
type LocalResume = { pos: number; dur: number; at: number };
/** Last known position per file, kept on this device. Survives a server that is asleep or unreachable. */
function readLocalResume(fileId: number): LocalResume | null {
    try {
        const map = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, LocalResume>;
        const entry = map[String(fileId)];
        return entry && Number.isFinite(entry.pos) ? entry : null;
    } catch { return null; }
}
function writeLocalResume(fileId: number, pos: number, dur: number) {
    try {
        const map = JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') as Record<string, LocalResume>;
        map[String(fileId)] = { pos, dur, at: Date.now() };
        const keep = Object.keys(map).sort((a, b) => map[b].at - map[a].at).slice(0, 60);
        const pruned: Record<string, LocalResume> = {};
        keep.forEach(k => { pruned[k] = map[k]; });
        localStorage.setItem(RESUME_KEY, JSON.stringify(pruned));
    } catch { /* storage full or disabled: the server copy still applies */ }
}
const PHONE_HOLD_FAST_MS = 350;
const PHONE_FAST_RATE = 2;
const FOCUSABLE = 'button:not([disabled]), [role="slider"][tabindex="0"], a[href]';

const BTN_PRIMARY =
    'hp-focus inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-[var(--accent-ink)] ' +
    'shadow-[0_8px_30px_-6px_rgba(var(--accent-rgb),0.55)] transition-[background-color,transform] duration-150 hover:bg-[var(--accent-2)] active:scale-[0.98]';
const BTN_GHOST =
    'hp-focus inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--rule-2)] bg-[var(--paper-2)] px-5 py-3 ' +
    'text-sm font-semibold text-[var(--ink)] transition-[background-color,border-color,transform] duration-150 hover:border-[var(--accent)]/60 hover:bg-[var(--paper-3)] active:scale-[0.98]';
const PLAYER_CSS = `
[data-hp-root]{
    color-scheme:dark;
    --paper:#0b0f18;--paper-2:#121823;--paper-3:#1d2431;--card:#121823;
    --ink:#edf2f9;--ink-2:#c4cbd4;--muted:#979fab;
    --rule:#252c38;--rule-2:#394353;
    --accent:#297cef;--accent-2:#c0e1ff;--accent-deep:#95c7ff;--accent-wash:#112548;--accent-ink:#04112a;
    --accent-grad:linear-gradient(135deg,#95c7ff 0%,#4a8fe8 55%,#297cef 100%);
    --warn:#ffd27a;--warn-wash:#3a2c0c;--error:#fd7468;--error-wash:#3d1714;
    --ok:#7fe0a8;--ok-wash:#123524;--focus:#67abff;
    --success:#61da92;--success-wash:#0f3424;--warning:#ffc463;--warning-wash:#3a2a0a;--danger:#fd7468;--danger-wash:#3f1714;
    --glass:rgba(255,255,255,.06);--shadow:0 1px 2px rgba(0,0,0,.4),0 14px 36px -18px rgba(0,0,0,.8);
    --shadow-lg:0 2px 4px rgba(0,0,0,.4),0 30px 64px -24px rgba(0,0,0,.9);--menu-shadow:0 26px 60px -20px rgba(0,0,0,.85);
    --paper-rgb:11,15,24;--ink-rgb:237,242,249;--accent-rgb:41,124,239;--accent-2-rgb:149,199,255;--danger-rgb:253,116,104;
    --ease:cubic-bezier(.16,1,.3,1);
    --font-display:'Bricolage Grotesque',system-ui,sans-serif;
    --font-body:'IBM Plex Sans',system-ui,sans-serif;
    -webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;
}

/* Focus: never drawn for pointer users. Drawn (box-shadow, radius-aware) only for remote / keyboard. */
[data-hp-root] .hp-focus,[data-hp-root] .hp-focus:focus{outline:none;}
[data-hp-root][data-hp-input="key"] .hp-focus:focus{outline:2px solid transparent;box-shadow:0 0 0 3px var(--paper),0 0 0 6px var(--focus);}
[data-hp-root][data-hp-input="key"] .hp-scrub:focus .hp-track{height:10px;}
[data-hp-root][data-hp-input="key"] .hp-scrub:focus .hp-thumb{transform:scale(1.25);}

/* Controls overlay is click-through; only real controls inside it take the pointer. */
[data-hp-root] [data-hp-wrap]{pointer-events:none;}
[data-hp-root] [data-hp-wrap][data-on="1"] button,
[data-hp-root] [data-hp-wrap][data-on="1"] [role="slider"]{pointer-events:auto;}
.hp-scroll{scrollbar-width:thin;scrollbar-color:var(--rule-2) var(--paper);}
.hp-scroll::-webkit-scrollbar{width:10px;}
.hp-scroll::-webkit-scrollbar-track{background:var(--paper);border-radius:8px;}
.hp-scroll::-webkit-scrollbar-thumb{background:var(--rule-2);border-radius:8px;border:2px solid var(--paper);}
.hp-scroll::-webkit-scrollbar-thumb:hover{background:var(--accent);}
.hp-settings-sheet{
    position:absolute;inset:0 0 0 auto;z-index:120;display:flex;width:min(380px,90%);flex-direction:column;
    border-left:1px solid var(--rule);background:rgba(6,14,29,.94);-webkit-backdrop-filter:blur(14px);
    backdrop-filter:blur(14px);pointer-events:auto;animation:hpSheetIn .35s cubic-bezier(.16,1,.3,1) both;
}
.hp-settings-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:calc(var(--hp-control-size,44px)*.25) calc(var(--hp-control-size,44px)*.35);border-bottom:1px solid var(--rule);}
.hp-settings-header h2{margin:0;font-size:1.2em;font-weight:650;}
.hp-settings-body{min-height:0;flex:1;overflow:auto;padding:12px 18px;}
.hp-settings-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-content:start;gap:12px 14px;}
.hp-settings-group{min-width:0;}
.hp-settings-group h3{display:flex;align-items:baseline;gap:10px;margin:0 0 6px;color:var(--muted);font:600 12px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;}
.hp-settings-group h3 small{color:var(--ink-2);font:500 12px ui-monospace,monospace;letter-spacing:0;text-transform:none;}
.hp-settings-options{display:flex;flex-wrap:wrap;gap:6px;}
.hp-settings-option{display:inline-flex;min-width:76px;min-height:42px;align-items:center;justify-content:center;gap:6px;border:1px solid var(--rule-2);border-radius:11px;background:var(--paper-2);padding:0 10px;color:var(--ink-2);font-size:15px;font-weight:600;transition:background-color .15s,border-color .15s,color .15s;}
.hp-settings-option:hover{border-color:rgba(var(--accent-rgb),.55);color:var(--ink);}
.hp-settings-option[aria-checked="true"]{border-color:var(--accent);background:var(--accent-wash);color:var(--ink);box-shadow:inset 0 0 0 1px var(--accent);}
.hp-settings-option[aria-checked="true"]::before{width:7px;height:7px;border-radius:50%;background:var(--accent-deep);content:"";}
.hp-settings-option[data-hp-normal-speed="true"][aria-checked="true"]{border-color:var(--rule-2);background:var(--paper-2);color:var(--ink-2);box-shadow:none;}
.hp-settings-option[data-hp-normal-speed="true"][aria-checked="true"]::before{display:none;}
.hp-settings-audio{display:grid;gap:6px;}
.hp-settings-audio-row{display:flex;min-height:42px;align-items:center;justify-content:space-between;gap:10px;border:1px solid var(--rule);border-radius:11px;background:var(--paper-2);padding:8px 10px;}
.hp-settings-info{display:grid;width:100%;grid-template-columns:minmax(92px,.34fr) minmax(0,.66fr);gap:10px 14px;margin:0;border:1px solid var(--rule);border-radius:12px;background:var(--paper-2);padding:14px;box-sizing:border-box;}
.hp-settings-info dt{color:var(--muted);}
.hp-settings-info dt,.hp-settings-info dd{min-width:0;}
.hp-settings-info dd{overflow-wrap:anywhere;margin:0;text-align:right;white-space:normal;font-family:ui-monospace,monospace;font-weight:600;}
.hp-settings-note{margin:6px 0 0;color:var(--muted);font-size:13px;line-height:1.4;}
@keyframes hpSheetIn{from{opacity:0;transform:translateX(104%)}to{opacity:1;transform:translateX(0)}}
@keyframes hpSheetInBottom{from{opacity:0;transform:translateY(104%)}to{opacity:1;transform:translateY(0)}}
[data-hp-device="tv"] .hp-settings-sheet,[data-hp-device="laptop"] .hp-settings-sheet{width:62%;}
[data-hp-settings-device="tv"] .hp-settings-sheet[data-hp-info="1"],
[data-hp-settings-device="laptop"] .hp-settings-sheet[data-hp-info="1"]{width:min(520px,72%);}
[data-hp-settings-device="phone"] .hp-settings-sheet[data-hp-info="1"]{height:auto;max-height:72%;overflow:hidden;}
[data-hp-settings-device="phone"] .hp-settings-sheet[data-hp-info="1"] .hp-settings-info{margin:12px 18px;}
[data-hp-settings-device="phone"] .hp-settings-info{grid-template-columns:minmax(0,1fr);gap:8px 0;}
[data-hp-settings-device="phone"] .hp-settings-info dt{font-size:11px;}
[data-hp-settings-device="phone"] .hp-settings-info dd{text-align:left;overflow-wrap:break-word;word-break:normal;padding-bottom:4px;}
[data-hp-device="phone"] .hp-settings-sheet{
    inset:auto 0 0;width:100%;height:72%;border-top:1px solid var(--rule);border-right:0;border-bottom:0;border-left:0;
    border-radius:18px 18px 0 0;animation-name:hpSheetInBottom;
}
[data-hp-device="phone"] .hp-settings-grid{grid-template-columns:1fr;}
@media (orientation:landscape){
    [data-hp-device="phone"] .hp-settings-grid{grid-template-columns:repeat(2,minmax(0,1fr));}
}
[data-hp-device="tv"]{--hp-b:62px;--hp-play:84px;--hp-ic:26px;--hp-fs:17px;--hp-thumb:24px;}
[data-hp-device="laptop"]{--hp-b:46px;--hp-play:64px;--hp-ic:22px;--hp-fs:14px;--hp-thumb:18px;}
[data-hp-device="phone"]{--hp-b:42px;--hp-play:62px;--hp-ic:20px;--hp-fs:12px;--hp-thumb:16px;}
@media (orientation:landscape){[data-hp-device="phone"]{--hp-b:40px;--hp-play:58px;--hp-ic:20px;--hp-fs:12px;--hp-thumb:15px;}}
/* U3.2.4.2 caption line (design .caption). Size per device from --hp-fs; above the bottom bar while
   the controls show, lower when they hide; hidden in picture-in-picture. */
[data-hp-root] .hp-caption{position:absolute;left:50%;bottom:calc(var(--hp-b)*.6);transform:translateX(-50%);z-index:2;max-width:86%;padding:4px 12px;border-radius:8px;background:rgba(0,0,0,.5);color:#fff;font-family:var(--font-body,system-ui),sans-serif;font-weight:600;font-size:calc(var(--hp-fs)*1.1);line-height:1.35;text-align:center;white-space:pre-line;text-shadow:0 1px 2px rgba(0,0,0,.8);pointer-events:none;}
[data-hp-root] .hp-caption[data-lift="1"]{bottom:calc(var(--hp-bar,calc(var(--hp-b)*2.7)) + var(--hp-b)*.25);}
[data-hp-root][data-hp-pip="1"] .hp-caption{display:none;}
/* U3.2.5.2 silent-audio note: under the top bar, readable on every device, never an error card. */
[data-hp-root] .hp-audio-note{position:absolute;left:50%;top:calc(var(--hp-b)*2.6);transform:translateX(-50%);z-index:4;max-width:86%;padding:6px 14px;border-radius:8px;background:rgba(0,0,0,.72);color:#fff;font-family:var(--font-body,system-ui),sans-serif;font-weight:600;font-size:var(--hp-fs);text-align:center;pointer-events:none;}
[data-hp-root] .hp-top-bar{
    position:absolute;inset:0 0 auto;display:flex;align-items:flex-start;justify-content:space-between;
    z-index:35;gap:12px;padding:calc(var(--hp-b)*.25) calc(var(--hp-b)*.35) calc(var(--hp-b)*.9);
    background:linear-gradient(to bottom,rgba(0,0,0,.45),transparent);pointer-events:none;
}
[data-hp-root] .hp-top-bar>*{pointer-events:auto;}
[data-hp-root] .hp-bottom-panel{
    position:absolute;inset:auto 0 0;z-index:35;padding:calc(var(--hp-b)*1) calc(var(--hp-b)*.35) calc(var(--hp-b)*.3);
    background:linear-gradient(to top,rgba(0,0,0,.55),rgba(0,0,0,.2) 60%,transparent);pointer-events:none;
}
[data-hp-root] .hp-bottom-panel>*{pointer-events:auto;}
[data-hp-root] .hp-bottom-row{display:flex;min-width:0;align-items:center;gap:calc(var(--hp-b)*.2);}
[data-hp-root] .hp-bottom-actions{display:flex;min-width:0;align-items:center;gap:calc(var(--hp-b)*.2);}
[data-hp-root] .hp-bottom-primary{flex:1 1 auto;}
[data-hp-root] .hp-bottom-secondary{flex:none;}
[data-hp-root] .hp-control-icon{
    width:var(--hp-b);height:var(--hp-b);aspect-ratio:1;flex:none;border:1px solid transparent;border-radius:999px!important;
    display:inline-flex;align-items:center;justify-content:center;overflow:hidden;background:transparent;color:rgba(255,255,255,.92);
    transition:background-color .15s,border-color .15s;
}
[data-hp-root] [data-hp-root] .hp-control-icon:hover{background:rgba(255,255,255,.14);}
[data-hp-root] .hp-control-icon:active{background:rgba(255,255,255,.18);}
[data-hp-root] .hp-control-icon svg{width:var(--hp-ic);height:var(--hp-ic);}
[data-hp-root] .hp-mute-button{
    width:calc(var(--hp-b)*.8)!important;height:calc(var(--hp-b)*.8)!important;
}
[data-hp-root] .hp-mute-button svg{width:calc(var(--hp-ic)*.9);height:calc(var(--hp-ic)*.9);}
[data-hp-root] .hp-subtitle-button{
    width:var(--hp-b)!important;height:var(--hp-b)!important;
}
[data-hp-root] .hp-subtitle-button svg{width:calc(var(--hp-ic)*1.05);height:calc(var(--hp-ic)*1.05);}
[data-hp-root] .hp-subtitle-button.hp-glass-button,
[data-hp-root] .hp-picture-button.hp-glass-button,
[data-hp-root] .hp-fullscreen-button.hp-glass-button{
    border-color:transparent!important;background:transparent!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;
}
[data-hp-root] .hp-subtitle-button.hp-glass-button:hover,
[data-hp-root] .hp-picture-button.hp-glass-button:hover,
[data-hp-root] .hp-fullscreen-button.hp-glass-button:hover{background:rgba(255,255,255,.14)!important;}
[data-hp-root] .hp-control-active{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.2);}
[data-hp-root] .hp-pip-button.hp-glass-button,[data-hp-root] .hp-pip-button.hp-glass-button:hover,[data-hp-root] .hp-pip-button.hp-control-active{border-color:transparent!important;background:transparent!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;}
[data-hp-root] .hp-pip-button.hp-glass-button:hover{background:rgba(255,255,255,.14)!important;}
[data-hp-root][data-hp-pip="1"] [data-hp-wrap],[data-hp-root][data-hp-pip="1"] .hp-level-panel,[data-hp-root][data-hp-pip="1"] .hp-seek-anchor,[data-hp-root][data-hp-pip="1"] .hp-phone-seek,[data-hp-root][data-hp-pip="1"] .hp-lockfx{display:none!important;}
[data-hp-root] .hp-pip-exit{position:absolute;top:8px;right:8px;z-index:60;display:none;align-items:center;justify-content:center;width:34px;height:34px;padding:0;border:0;border-radius:50%;background:transparent;color:#fff;cursor:pointer;filter:drop-shadow(0 1px 4px rgba(0,0,0,.75));}
[data-hp-root] .hp-pip-exit svg{width:20px;height:20px;}
[data-hp-root][data-hp-pip="1"] .hp-pip-exit{display:flex;}
[data-hp-root] .hp-glass-button{
    border-color:rgba(255,255,255,.2);background:rgba(255,255,255,.06);
    -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
}
[data-hp-root] .hp-play-button{width:var(--hp-play);height:var(--hp-play);}
[data-hp-root] .hp-play-button svg{width:calc(var(--hp-play)*.4);height:calc(var(--hp-play)*.4);}
[data-hp-root] .hp-play-button{
    width:var(--hp-play);height:var(--hp-play);border:1px solid rgba(var(--accent-2-rgb),.34);
    background:rgba(255,255,255,.04);box-shadow:0 0 0 5px rgba(var(--accent-2-rgb),.04);
}
[data-hp-root] .hp-play-button:hover{background:rgba(var(--accent-2-rgb),.14);}
[data-hp-root] .hp-center-seek{
    border-color:transparent!important;background:transparent!important;
    -webkit-backdrop-filter:none!important;backdrop-filter:none!important;
}
[data-hp-root] .hp-center-seek:hover{background:rgba(255,255,255,.04)!important;}
[data-hp-root] .hp-center-play svg{
    display:block;margin:auto;
}
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="1"] .hp-top-bar,
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="1"] .hp-bottom-panel,
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="1"] [data-hp-side-cluster],
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="1"] .hp-center-seek,
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="1"] .hp-level-panel{opacity:1!important;visibility:visible!important;}
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="0"] .hp-top-bar,
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="0"] .hp-bottom-panel,
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="0"] [data-hp-side-cluster],
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="0"] .hp-center-seek,
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="0"] .hp-level-panel{opacity:0!important;visibility:hidden!important;pointer-events:none!important;}
[data-hp-root][data-hp-paused="1"] [data-hp-wrap][data-on="0"]{opacity:1!important;}
[data-hp-root] .hp-bottom-play{
    width:calc(var(--hp-b)*1.3)!important;height:calc(var(--hp-b)*1.3)!important;
}
[data-hp-root] .hp-center-controls{
    z-index:32;display:flex;align-items:center;justify-content:center;gap:calc(var(--hp-b)*.9);
    pointer-events:none;transition:opacity .3s,visibility .3s;
}
[data-hp-root] .hp-center-controls>*{pointer-events:auto;}
[data-hp-root] .hp-time{
    flex:none;padding:0 6px;color:#fff;font:600 var(--hp-fs) ui-monospace,monospace;white-space:nowrap;
    text-shadow:0 1px 3px rgba(0,0,0,.6);
}
[data-hp-root] .hp-time em{color:rgba(255,255,255,.6);font-style:normal;}
[data-hp-root] .hp-volume-group{display:inline-flex;align-items:center;gap:0;}
[data-hp-root] .hp-volume-slider{
    display:inline-flex!important;align-items:center;width:0;height:var(--hp-b);margin-left:0;
    overflow:hidden;opacity:0;pointer-events:none;
    transition:width .3s cubic-bezier(.16,1,.3,1),opacity .25s,margin .25s;
}
[data-hp-root] .hp-volume-group:hover .hp-volume-slider,
[data-hp-root] .hp-volume-group:focus-within .hp-volume-slider{width:100px;margin-left:6px;opacity:1;pointer-events:auto;}
[data-hp-root] .hp-progress-fill{
    background:linear-gradient(90deg,oklch(42% 0.16 260),var(--accent),var(--accent-deep));
}
[data-hp-root] .hp-track{
    width:100%;height:calc(var(--hp-thumb)*.3)!important;overflow:visible;background:rgba(255,255,255,.18)!important;
    box-shadow:0 0 0 1px rgba(255,255,255,.12),0 2px 8px rgba(0,0,0,.32);
}
[data-hp-root] .hp-scrub:hover .hp-track,
[data-hp-root][data-hp-scrubbing="1"] .hp-track{height:calc(var(--hp-thumb)*.42)!important;}
[data-hp-device="laptop"] .hp-volume-group:hover .hp-volume-slider,
[data-hp-device="laptop"] .hp-volume-group:focus-within .hp-volume-slider{width:150px;}
[data-hp-root] .hp-laptop-volume{
    display:inline-flex!important;align-items:center;height:var(--hp-b);overflow:hidden;touch-action:none;
}
[data-hp-root] .hp-laptop-volume .hp-htrack{
    position:relative;width:112px;height:var(--hp-b);display:flex;align-items:center;flex:none;padding:0 6px;box-sizing:border-box;
}
[data-hp-root] .hp-laptop-volume .hp-htrack::before{
    content:"";position:absolute;left:6px;right:6px;height:5px;border-radius:999px;background:rgba(255,255,255,.22);
}
[data-hp-root] .hp-laptop-volume .hp-hfill{
    position:absolute;left:6px;height:5px;border-radius:999px;background:#fff;
}
[data-hp-root] .hp-laptop-volume .hp-hknob{
    position:absolute;top:50%;width:12px;height:12px;border-radius:50%;background:#fff;
    transform:translate(-50%,-50%);box-shadow:0 0 0 3px rgba(0,0,0,.25);
}
[data-hp-root] .hp-laptop-volume .hp-hnum{
    min-width:3ch;margin-left:10px;text-align:right;color:#fff;font:600 var(--hp-fs) ui-monospace,monospace;
}
[data-hp-device="phone"] .hp-volume-slider{display:none;}
[data-hp-root] .hp-side-button{
    display:flex;width:calc(var(--hp-b)*.9);height:calc(var(--hp-b)*.9);align-items:center;justify-content:center;
    border:1px solid rgba(255,255,255,.2);border-radius:999px;background:rgba(255,255,255,.06);color:white;
    -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
}
[data-hp-root] .hp-side-button:hover{background:rgba(255,255,255,.14);}
[data-hp-root] .hp-level-panel{
    position:absolute;top:50%;z-index:34;display:flex;flex-direction:column;align-items:center;gap:6px;
    color:white;pointer-events:none;background:none!important;border:0!important;padding:0!important;
    box-shadow:none!important;transform:translateY(-50%);transition:opacity .25s,visibility .25s;
}
[data-hp-root] .hp-level-panel[data-kind="brightness"][data-side="left"]{
    left:calc(3.5% + var(--hp-b)*.9 + 10px);
}
[data-hp-root] .hp-level-panel[data-kind="volume"][data-side="right"]{
    right:calc(3.5% + var(--hp-b)*.9 + 10px);
}
[data-hp-root] .hp-level-number{
    min-width:3ch;min-height:1em;text-align:center;opacity:.95;
    font:700 calc(var(--hp-fs)*.85) ui-monospace,monospace;color:#fff;
    border:0;border-radius:0;background:transparent;padding:0;box-shadow:none;
}
[data-hp-root] .hp-level-bubble{display:inline-block;transform-origin:center;animation:hpLevelBubble .22s cubic-bezier(.16,1,.3,1);}
@keyframes hpLevelBubble{0%{opacity:.45;transform:scale(.72)}55%{opacity:1;transform:scale(1.12)}100%{opacity:.95;transform:scale(1)}}
[data-hp-root] .hp-level-meter{display:flex;width:8px;height:calc(var(--hp-b)*1.55);flex-direction:column-reverse;gap:2px;opacity:.92;}
[data-hp-root] .hp-level-meter i{display:block;flex:1;border-radius:3px;background:rgba(116,174,236,.22);}
[data-hp-root] .hp-level-meter i.on{background:#74aee6;}
[data-hp-root] .hp-side-button{
    width:calc(var(--hp-b)*.9);height:calc(var(--hp-b)*.9);aspect-ratio:1;border-radius:999px!important;
}
[data-hp-root] .hp-buffer-layer{
    position:absolute;inset:0;z-index:25;display:flex;align-items:center;justify-content:center;
    background:none;pointer-events:none;
}
[data-hp-root] .hp-buffer-disc{position:relative;width:calc(var(--hp-b)*1.2);height:calc(var(--hp-b)*1.2);border-radius:50%;animation:hpLoaderIn .45s var(--ease) both}
[data-hp-root] .hp-buffer-track{position:absolute;inset:0;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)}
[data-hp-root] .hp-buffer-ring{
    position:absolute;inset:-1px;border-radius:50%;
    background:conic-gradient(from 0deg,transparent 0deg,transparent 150deg,rgba(var(--accent-2-rgb),.30) 262deg,rgba(var(--accent-2-rgb),.80) 326deg,#fff 360deg);
    -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 1.5px));
    mask:radial-gradient(farthest-side,transparent calc(100% - 2.5px),#000 calc(100% - 1.5px));
    animation:hpSpin 1.2s linear infinite,hpLoaderGlow 2.4s ease-in-out infinite;
}
@keyframes hpLoaderIn{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
@keyframes hpLoaderGlow{0%,100%{filter:drop-shadow(0 0 4px rgba(120,180,255,.5))}50%{filter:drop-shadow(0 0 9px rgba(120,180,255,.9))}}
[data-hp-root] .hp-lockfx{
    position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:140;
    display:flex;flex-direction:column;align-items:center;gap:calc(var(--hp-b)*.18);color:#fff;opacity:0;
}
[data-hp-root] .hp-lockfx-on{animation:hpLockFall .9s ease-out forwards;}
[data-hp-root] .hp-lockfx-drag{transition:none;}
[data-hp-root] .hp-lockfx-icon{
    width:calc(var(--hp-b)*1.1);height:calc(var(--hp-b)*1.1);border-radius:50%;
    display:flex;align-items:center;justify-content:center;background:var(--glass);border:1px solid rgba(255,255,255,.20);
}
[data-hp-root] .hp-lockfx-chev{display:flex;animation:hpLockBob 1s ease-in-out infinite;}
[data-hp-root] .hp-lockfx-on .hp-lockfx-chev{animation:none;}
@keyframes hpLockFall{0%{opacity:0;margin-top:-30px}25%{opacity:1}100%{opacity:0;margin-top:50px}}
@keyframes hpLockBob{0%,100%{transform:translateY(0)}50%{transform:translateY(4px)}}
[data-hp-root] .hp-seek-anchor{
    position:absolute;left:0;right:0;top:18%;z-index:80;display:flex;justify-content:center;pointer-events:none;
}
[data-hp-root] .hp-seek-pill{
    display:flex;align-items:center;gap:6px;padding:5px 12px 5px 9px;border-radius:999px;
    border:1px solid rgba(255,255,255,.20);background:rgba(10,15,18,.46);
    -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);
    color:#fff;font:700 var(--hp-fs) ui-monospace,monospace;white-space:nowrap;
    animation:hpSeekPop .22s cubic-bezier(.16,1,.3,1) both;
}
[data-hp-root] .hp-seek-pill svg{width:calc(var(--hp-ic)*.7);height:calc(var(--hp-ic)*.7);}
[data-hp-root] .hp-seek-num{display:inline-block;min-width:3ch;text-align:left;font-variant-numeric:tabular-nums;}
@keyframes hpSeekPop{from{opacity:0;transform:translateY(-6px) scale(.92)}to{opacity:1;transform:none}}
[data-hp-root] .hp-seek-num.hp-seek-pop{animation:hpLevelBubble .24s cubic-bezier(.16,1,.3,1);}
[data-hp-root] .hp-retry-button,
[data-hp-root] .hp-close-button{
    display:inline-flex;height:calc(var(--hp-b)*.8);align-items:center;justify-content:center;gap:8px;
    border-radius:999px;padding:0 calc(var(--hp-b)*.45);font:600 var(--hp-fs) var(--font-body,system-ui);cursor:pointer;
    transition:border-color .2s ease,color .2s ease,background .2s ease,transform .2s var(--ease);
}
[data-hp-root] .hp-retry-button{
    border:1px solid rgba(255,255,255,.4);background:transparent;color:#fff;
}
[data-hp-root] .hp-retry-button:hover{border-color:var(--accent-2);color:var(--accent-2);background:rgba(255,255,255,.06)}
[data-hp-root] .hp-retry-button:active,[data-hp-root] .hp-close-button:active{transform:scale(.97)}
[data-hp-root] .hp-retry-button svg{transition:transform .5s var(--ease)}
[data-hp-root] .hp-retry-button:hover svg{transform:rotate(-180deg)}
[data-hp-root] .hp-close-button{
    border:1px solid rgba(255,255,255,.20);background:rgba(255,255,255,.06);color:#fff;
}
[data-hp-root] .hp-close-button:hover{background:rgba(255,255,255,.14)}
[data-hp-root] .hp-phone-seek{position:absolute;inset:0;z-index:28;pointer-events:none;}
[data-hp-root] .hp-phone-fly{position:absolute;top:50%;left:var(--hp-seek-x);display:flex;opacity:0;color:rgba(255,255,255,.92);text-shadow:0 1px 4px rgba(0,0,0,.5);}
[data-hp-root] .hp-phone-fly svg{width:calc(var(--hp-b)*.42);height:calc(var(--hp-b)*.42);fill:rgba(255,255,255,.75);}
[data-hp-root] .hp-phone-seek.right .hp-phone-fly{animation:hpFlyRight .5s cubic-bezier(.2,.7,.3,1) both;}
[data-hp-root] .hp-phone-seek.left .hp-phone-fly{animation:hpFlyLeft .5s cubic-bezier(.2,.7,.3,1) both;}
@keyframes hpFlyRight{0%{opacity:0;transform:translate(-50%,-50%)}25%{opacity:.95}100%{opacity:0;transform:translate(calc(-50% + var(--hp-seek-travel)),-50%)}}
@keyframes hpFlyLeft{0%{opacity:0;transform:translate(-50%,-50%)}25%{opacity:.95}100%{opacity:0;transform:translate(calc(-50% - var(--hp-seek-travel)),-50%)}}
[data-hp-root] .hp-reconnect{
    position:absolute;inset:0;z-index:110;display:flex;flex-direction:column;align-items:center;justify-content:center;
    gap:calc(var(--hp-b)*.2);text-align:center;padding:calc(var(--hp-b)*.6);pointer-events:none;
}
[data-hp-root] .hp-reconnect-stage{position:relative;width:calc(var(--hp-b)*1.25);height:calc(var(--hp-b)*1.25);display:grid;place-items:center;margin-bottom:calc(var(--hp-b)*.1)}
[data-hp-root] .hp-reconnect-ring{position:absolute;inset:0;border-radius:50%;border:1.5px solid rgba(255,255,255,.26)}
[data-hp-root] .hp-reconnect[data-phase="interrupted"] .hp-reconnect-ring{border-color:rgba(255,141,130,.75)}
[data-hp-root] .hp-reconnect[data-phase="ok"] .hp-reconnect-ring{border-color:rgba(127,224,168,.8)}
[data-hp-root] .hp-reconnect-arc{
    position:absolute;inset:-1px;border-radius:50%;
    background:conic-gradient(from 0deg,transparent 0 60%,var(--accent-2) 85%,#fff 100%);
    -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2px),#000 calc(100% - 1px));
    mask:radial-gradient(farthest-side,transparent calc(100% - 2px),#000 calc(100% - 1px));
    animation:hpSpin 1s linear infinite;
}
[data-hp-root] .hp-reconnect-icon{position:absolute;width:calc(var(--hp-ic)*1.5)!important;height:calc(var(--hp-ic)*1.5)!important;animation:hpReconnectIcon .45s cubic-bezier(.2,.8,.2,1) both}
[data-hp-root] .hp-reconnect-error{color:var(--danger)}
[data-hp-root] .hp-reconnect-ok{color:var(--success)}
@keyframes hpReconnectIcon{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
[data-hp-root] .hp-reconnect-title{
    margin:0;font-family:var(--font-display,system-ui);font-weight:600;font-size:calc(var(--hp-fs)*1.4);color:#fff;
    text-shadow:0 1px 3px rgba(0,0,0,.85),0 0 16px rgba(0,0,0,.5);
}
[data-hp-root] .hp-reconnect-sub{
    margin:0;max-width:32ch;color:var(--ink-2);font-size:var(--hp-fs);line-height:1.45;
    text-shadow:0 1px 3px rgba(0,0,0,.85),0 0 14px rgba(0,0,0,.5);
}
[data-hp-root] .hp-reconnect-progress{position:relative;width:calc(var(--hp-b)*2.2);max-width:60%;height:2px;overflow:hidden;border-radius:99px;background:rgba(255,255,255,.16)}
[data-hp-root] .hp-reconnect-progress i{position:absolute;inset:0 auto 0 0;width:40%;border-radius:inherit;background:linear-gradient(90deg,transparent,var(--accent-2),#fff);animation:hpReconnectSlide 1.4s ease-in-out infinite}
@keyframes hpReconnectSlide{0%{transform:translateX(-120%)}100%{transform:translateX(280%)}}
[data-hp-root] .hp-fast-indicator{
    position:absolute;top:calc(var(--hp-b)*.9);left:50%;z-index:28;display:flex;align-items:center;gap:6px;
    transform:translateX(-50%);border:1px solid rgba(255,255,255,.14);border-radius:999px;
    background:rgba(12,18,22,.55);padding:calc(var(--hp-b)*.1) calc(var(--hp-b)*.3);
    color:rgba(255,255,255,.9);font:600 var(--hp-fs) ui-monospace,monospace;
    -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);
}
[data-hp-root] .hp-fast-indicator svg{width:calc(var(--hp-b)*.34);height:calc(var(--hp-b)*.34);fill:rgba(255,255,255,.7);}
[data-hp-root] .hp-center-controls{
    position:absolute;inset:0;
}
[data-hp-root] .hp-center-play{width:var(--hp-play);height:var(--hp-play);}
[data-hp-device="phone"] .hp-center-seek{display:none;}
[data-hp-root] .hp-center-seek{width:var(--hp-b);height:var(--hp-b);}
[data-hp-root] .hp-center-seek svg{width:calc(var(--hp-ic)*1.05);height:calc(var(--hp-ic)*1.05);}
[data-hp-device="phone"] .hp-bottom-row .hp-play-button svg{width:calc(var(--hp-b)*.38);height:calc(var(--hp-b)*.38);}
[data-hp-root] .hp-time-portrait{display:none;flex-direction:row;align-items:baseline;gap:4px;padding:0 4px;color:#fff;font:700 calc(var(--hp-fs)*1.05) ui-monospace,monospace;white-space:nowrap;}
[data-hp-root] .hp-time-portrait em{color:rgba(255,255,255,.6);font-size:calc(var(--hp-fs)*.85);font-style:normal;}
[data-hp-root] .hp-time-landscape{display:none;flex:none;padding:0 6px;color:#fff;font:600 var(--hp-fs) ui-monospace,monospace;white-space:nowrap;}
[data-hp-root] .hp-time-landscape em{color:rgba(255,255,255,.6);font-style:normal;}
[data-hp-root] .hp-time-wide{display:inline-flex;flex:none;padding:0 6px;color:#fff;font:600 var(--hp-fs) ui-monospace,monospace;white-space:nowrap;}
[data-hp-root] .hp-time-wide em{color:rgba(255,255,255,.6);font-style:normal;}
[data-hp-root] .hp-speed-chip{
    min-width:var(--hp-b);height:calc(var(--hp-b)*.78);padding:0 calc(var(--hp-b)*.3);
    border:1px solid transparent;border-radius:999px;background:transparent;
    color:white;font:600 var(--hp-fs) ui-monospace,monospace;
}
[data-hp-root] .hp-speed-chip:hover{background:rgba(255,255,255,.14);}
[data-hp-root] .hp-speed-chip-selected{
    border-color:rgba(255,255,255,.20);background:rgba(255,255,255,.10);color:#fff;
}
[data-hp-device="phone"] .hp-top-bar{padding-bottom:calc(var(--hp-b)*.55);}
[data-hp-device="phone"] .hp-bottom-row .hp-bottom-play{width:calc(var(--hp-b)*1.05)!important;height:calc(var(--hp-b)*1.05)!important;}
[data-hp-device="phone"] .hp-top-bar .hp-control-icon{width:calc(var(--hp-b)*.85);height:calc(var(--hp-b)*.85);}
[data-hp-device="phone"] .hp-bottom-row{gap:2px;}
[data-hp-device="phone"] .hp-bottom-actions{gap:0;}
[data-hp-device="phone"] .hp-bottom-row .hp-control-icon{width:calc(var(--hp-b)*.78);height:calc(var(--hp-b)*.78);}
[data-hp-device="phone"] .hp-bottom-row .hp-play-button{width:calc(var(--hp-b)*.95);height:calc(var(--hp-b)*.95);}
[data-hp-device="phone"] .hp-bottom-row .hp-bottom-play{width:calc(var(--hp-b)*.95)!important;height:calc(var(--hp-b)*.95)!important;}
[data-hp-device="phone"] .hp-subtitle-button{display:none;}
[data-hp-device="phone"] .hp-bottom-panel{padding-bottom:max(8px,env(safe-area-inset-bottom));}
[data-hp-device="phone"] .hp-bottom-panel .hp-scrub{padding-top:calc(var(--hp-b)*.2);padding-bottom:calc(var(--hp-b)*.2);}
[data-hp-device="phone"] .hp-top-title{font-size:calc(var(--hp-fs)*1.2);}
[data-hp-device="phone"] .hp-top-meta{font-size:calc(var(--hp-fs)*.85);}
[data-hp-device="laptop"] .hp-bottom-actions{gap:calc(var(--hp-b)*.14);}
[data-hp-device="tv"] .hp-top-title{font-size:calc(var(--hp-fs)*1.2);}
[data-hp-device="tv"] .hp-top-meta{font-size:calc(var(--hp-fs)*.85);}
[data-hp-device="tv"] .hp-bottom-row{gap:calc(var(--hp-b)*.15);}
[data-hp-device="tv"] .hp-bottom-actions{gap:calc(var(--hp-b)*.12);}
[data-hp-root] .hp-top-bar .hp-top-title{font-weight:600;letter-spacing:-.02em;}
[data-hp-root] .hp-top-bar .hp-top-meta{margin-top:3px;color:rgba(255,255,255,.7);font-family:ui-monospace,monospace;white-space:nowrap;}
[data-hp-device="tv"] .hp-time-portrait,[data-hp-device="laptop"] .hp-time-portrait{display:none;}
@media (prefers-reduced-motion:reduce){
    [data-hp-root] .hp-buffer-ring,[data-hp-root] .hp-buffer-core{animation:none;}
}
[data-hp-root] .hp-scrubber-thumb{
    display:flex;width:var(--hp-thumb);height:var(--hp-thumb);align-items:center;justify-content:center;
    border-radius:7px;background:transparent;box-shadow:none;
}
[data-hp-root] .hp-scrubber-thumb svg{width:100%;height:100%;}
[data-hp-root] .hp-scrub-tip{
    position:absolute;top:-2.4em;transform:translateX(-50%);padding:4px 10px;border-radius:999px;
    background:rgba(10,15,18,.85);border:1px solid rgba(255,255,255,.14);color:#fff;
    font:700 var(--hp-fs) ui-monospace,monospace;white-space:nowrap;pointer-events:none;
    box-shadow:0 6px 18px -8px rgba(0,0,0,.7);
}
[data-hp-device="phone"] .hp-settings-sheet{max-height:86%;}
@media (orientation:landscape){
    [data-hp-device="phone"] .hp-bottom-panel{padding-bottom:max(8px,env(safe-area-inset-bottom));}
    [data-hp-device="phone"] .hp-bottom-actions{gap:2px;}
    [data-hp-device="phone"] .hp-time-portrait{display:none;}
    [data-hp-device="phone"] .hp-time-landscape{display:inline;}
    [data-hp-device="phone"] .hp-subtitle-button{display:inline-flex;}
    [data-hp-device="phone"] .hp-top-bar{padding-bottom:calc(var(--hp-b)*.55);}
}
@media (orientation:portrait){
    [data-hp-device="phone"] .hp-time-portrait{display:inline-flex;gap:5px;}
    [data-hp-device="phone"] .hp-time-landscape{display:none;}
    [data-hp-device="phone"] .hp-bottom-row{gap:2px;}
    [data-hp-device="phone"] .hp-bottom-actions{gap:0;}
    [data-hp-device="phone"] .hp-bottom-row .hp-bottom-play{width:calc(var(--hp-b)*.95)!important;height:calc(var(--hp-b)*.95)!important;}
}
@media (orientation:landscape){
    [data-hp-device="phone"] .hp-bottom-row .hp-bottom-play{width:calc(var(--hp-b)*1.05)!important;height:calc(var(--hp-b)*1.05)!important;}
}
@keyframes hpSpin{to{transform:rotate(360deg)}}
@keyframes hpFadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes hpScaleIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
@keyframes hpSlideIn{from{opacity:0;transform:translateX(24px)}to{opacity:1;transform:none}}
@keyframes hpGlow{0%,100%{box-shadow:0 0 0 0 rgba(var(--accent-rgb),.30)}50%{box-shadow:0 0 36px 6px rgba(var(--accent-rgb),.22)}}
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
                rate: PLAYBACK_SPEEDS.includes(Number(p.rate)) ? Number(p.rate) : 1,
                aspect: ASPECT_ORDER.includes(p.aspect as Aspect) ? (p.aspect as Aspect) : 'fill',
                subtitleLang: typeof p.subtitleLang === 'string' ? p.subtitleLang : 'off',
                audioIndex: Number.isInteger(p.audioIndex) ? Number(p.audioIndex) : null,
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

function stopPlaybackRequest(deviceId: string) {
    try {
        const token = localStorage.getItem(ACCESS_KEY);
        void fetch(resolveApiUrl('/api/playback/stop'), {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ device_id: deviceId }),
        }).catch(() => { /* best effort */ });
    } catch { /* best effort */ }
}

interface PlaybackStartResponse {
    stream_url?: string;
    heartbeat_seconds?: number;
}
type PlaybackAuthSession = ReturnType<typeof getAuthSession>;
const playbackStartRequests = new WeakMap<PlaybackAuthSession, Map<string, Promise<{ data: PlaybackStartResponse }>>>();

async function startPlaybackRequest(session: PlaybackAuthSession, fileId: number, deviceId: string, audioIndex: number | null) {
    let requests = playbackStartRequests.get(session);
    if (!requests) {
        requests = new Map();
        playbackStartRequests.set(session, requests);
    }
    const key = `${fileId}:${deviceId}:${audioIndex ?? 0}`;
    const pending = requests.get(key);
    if (pending) return pending;

    const request = api.post('/playback/start', {
        file_id: fileId,
        device_id: deviceId,
        device_label: getDeviceLabel(),
    }, { signal: session.controller?.signal }).finally(() => {
        requests.delete(key);
    });
    requests.set(key, request);
    return request;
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

/* ═════════════════ Playback session (start / heartbeat / limit) ═════════════════ */

/** Object URLs of one open file's subtitles. `open` turns false when the file closes. */
interface SubtitleCache {
    open: boolean;
    urls: Map<number, string>;
    inflight: Map<number, Promise<string>>;
}

interface PlaybackSession {
    phase: SessionPhase;
    src: string | null;
    mode: 'signed' | 'legacy';
    active: ActiveDevice[];
    error: string | null;
    deviceId: string;
    retry: () => void;
    recovering: boolean;
    /** False when the server cannot switch audio tracks (no ffmpeg/ffprobe). Other tracks are then shown but not selectable. */
    audioSwitchAvailable: boolean;
}

function usePlaybackSession(
    fileId: number,
    legacyUrl: string | null | undefined,
    audioIndex: number | null,
    isPlaying: boolean,
    isPaused: () => boolean,
): PlaybackSession {
    const [authSession] = useState(getAuthSession);
    const [attempt, setAttempt] = useState(0);
    const [phase, setPhase] = useState<SessionPhase>('starting');
    const [src, setSrc] = useState<string | null>(null);
    const [mode, setMode] = useState<'signed' | 'legacy'>('signed');
    const [audioSwitchAvailable, setAudioSwitchAvailable] = useState(true);
    const [active, setActive] = useState<ActiveDevice[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [beatSec, setBeatSec] = useState(20);
    const [recovering, setRecovering] = useState(false);
    const recoveryTries = useRef(0);
    const recoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (recoveryTimer.current) clearTimeout(recoveryTimer.current); }, []);
    const deviceId = useRef(getDeviceId()).current;
    const modeRef = useRef(mode);
    modeRef.current = mode;
    // U3.4.7: the session this player holds open, if any. Only the unmount stops it.
    const activeSession = useRef<{ key: string; deviceId: string } | null>(null);

    useEffect(() => {
        if (!isCurrentAuthSession(authSession)) return;
        let cancelled = false;
        setError(null);

        // U3.4.7.1: a reconnect (attempt change) reuses the session and sends no stop. A new file or audio track
        // stops the previous session first.
        const sessionKey = `${fileId}|${legacyUrl ?? ''}|${audioIndex ?? ''}`;
        if (activeSession.current && activeSession.current.key !== sessionKey) {
            stopPlaybackRequest(activeSession.current.deviceId);
        }
        activeSession.current = { key: sessionKey, deviceId };

        const withAudio = (url: string) =>
            audioIndex && audioIndex > 0 ? `${url}${url.includes('?') ? '&' : '?'}audio=${audioIndex}` : url;

        setPhase('starting'); setSrc(null);
        (async () => {
            try {
                const { data } = await startPlaybackRequest(authSession, fileId, deviceId, audioIndex);
                if (cancelled || !isCurrentAuthSession(authSession)) return;
                const d = data as { stream_url?: string; heartbeat_seconds?: number; audio_switch_available?: boolean };
                if (!d?.stream_url) throw new Error('missing stream_url');
                setMode('signed');
                setAudioSwitchAvailable(d.audio_switch_available !== false);
                setBeatSec(clamp(Number(d.heartbeat_seconds) || 20, 5, 60));
                setSrc(withAudio(resolveApiUrl(d.stream_url)));
                recoveryTries.current = 0; setRecovering(false);
                setPhase('ready');
            } catch (err) {
                if (cancelled || !isCurrentAuthSession(authSession)) return;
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
                    const token = localStorage.getItem(ACCESS_KEY) ?? '';
                    const sep = legacyUrl.includes('?') ? '&' : '?';
                    setMode('legacy');
                    setSrc(withAudio(resolveApiUrl(`${legacyUrl}${sep}token=${encodeURIComponent(token)}`)));
                    setPhase('ready');
                    return;
                }
                // Transient (server asleep, 5xx, network, throttled): reconnect with backoff before giving up.
                const transient = status === undefined || status >= 500 || status === 408 || status === 429;
                if (transient && recoveryTries.current < SESSION_RETRY_MS.length) {
                    const delay = SESSION_RETRY_MS[recoveryTries.current];
                    recoveryTries.current += 1;
                    setRecovering(true);
                    recoveryTimer.current = setTimeout(() => setAttempt(a => a + 1), delay);
                    return;
                }
                setRecovering(false);
                if (status === 404) setError('This file is no longer in the library. It may have been deleted from Telegram.');
                else if (status === 401) setError('Your sign-in expired. Close the player and sign in again.');
                else if (status === 503) setError('Telegram is not reachable right now. Nothing was lost — try again in a moment.');
                else setError('Could not start playback. Check your connection and try again.');
                setPhase('error');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [fileId, attempt, deviceId, legacyUrl, audioIndex, authSession]);

    // U3.4.7.2: one stop per close. The unmount is the only place that stops the current session.
    useEffect(() => () => {
        const active = activeSession.current;
        activeSession.current = null;
        if (active && isCurrentAuthSession(authSession)) stopPlaybackRequest(active.deviceId);
    }, [authSession]);

    useEffect(() => {
        if (mode !== 'signed' || phase !== 'ready') return;

        // Only heartbeat while actually playing (a paused session is allowed to lapse).
        if (!isPlaying) return;

        const iv = setInterval(async () => {
            if (!isCurrentAuthSession(authSession)) return;
            try {
                await api.post('/playback/heartbeat', { device_id: deviceId, file_id: fileId }, { signal: authSession.controller?.signal });
            } catch (err) {
                if (isCurrentAuthSession(authSession) && axStatus(err) === 410) {
                    // If the video is paused, the session just expired naturally:
                    // silently renew it instead of showing the "taken over" card.
                    if (isPaused()) {
                        api.post('/playback/start', {
                            file_id: fileId,
                            device_id: deviceId,
                            device_label: getDeviceLabel(),
                        }, { signal: authSession.controller?.signal }).catch(() => { /* fire and forget renewal */ });
                        return;
                    }
                    setPhase('ended');
                }
            }
        }, beatSec * 1000);

        return () => clearInterval(iv);
    }, [mode, phase, beatSec, fileId, deviceId, isPlaying, isPaused, authSession]);

    const retry = useCallback(() => { recoveryTries.current = 0; setAttempt(a => a + 1); }, []);
    return { phase, src, mode, active, error, deviceId, retry, recovering, audioSwitchAvailable };
}

/* ═══════════════════════════════ UI atoms ═══════════════════════════════ */

/** Counts active press-and-hold gestures. While > 0 the controls must stay visible: auto-hide would make them
 *  click-through and silently end the hold (this is what broke hold-to-seek / hold-to-adjust in fullscreen). */
const HOLD_GUARD = { depth: 0 };
const HOLD_EVENT_START = 'hp-hold-start';
const HOLD_EVENT_END = 'hp-hold-end';

/** Memoized: icon is passed as a component reference so props stay referentially stable between renders. */
const IconBtn = memo(function IconBtn({ label, onClick, icon: Icon, iconClass = '', refEl, active = false, badge = false, compact = false, className = '', holdAction, seekDirection }: {
    label: string;
    onClick: (e: ReactMouseEvent<HTMLButtonElement>) => void;
    icon: IconType;
    iconClass?: string;
    refEl?: Ref<HTMLButtonElement>;
    active?: boolean;
    badge?: boolean;
    compact?: boolean;
    className?: string;
    holdAction?: () => void;
    seekDirection?: -1 | 1;
}) {
    const holdDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const holdRepeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const holdingRef = useRef(false);
    const endHold = () => {
        if (!holdingRef.current) return;
        holdingRef.current = false;
        HOLD_GUARD.depth = Math.max(0, HOLD_GUARD.depth - 1);
        window.dispatchEvent(new Event(HOLD_EVENT_END));
    };
    const stopHold = () => {
        if (holdDelayRef.current) clearTimeout(holdDelayRef.current);
        if (holdRepeatRef.current) clearInterval(holdRepeatRef.current);
        holdDelayRef.current = null;
        holdRepeatRef.current = null;
        endHold();
    };
    useEffect(() => () => {
        if (holdDelayRef.current) clearTimeout(holdDelayRef.current);
        if (holdRepeatRef.current) clearInterval(holdRepeatRef.current);
        endHold();
    }, []);
    return (
        <button
            type="button" ref={refEl} aria-label={label} title={label}
            onClick={(event) => {
                if (holdAction && event.detail !== 0) return;
                onClick(event);
            }}
            data-hp-seek-direction={seekDirection}
            onPointerDown={holdAction ? (event) => {
                stopHold();
                if (!holdingRef.current) {
                    holdingRef.current = true;
                    HOLD_GUARD.depth += 1;
                    window.dispatchEvent(new Event(HOLD_EVENT_START));
                }
                try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* older WebViews */ }
                holdAction();
                holdDelayRef.current = setTimeout(() => {
                    holdRepeatRef.current = setInterval(holdAction, 160);
                }, 450);
            } : undefined}
            onPointerUp={holdAction ? stopHold : undefined}
            onPointerCancel={holdAction ? stopHold : undefined}
            onLostPointerCapture={holdAction ? stopHold : undefined}
            onPointerLeave={holdAction ? stopHold : undefined}
            onKeyDown={holdAction ? (event) => {
                if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) holdAction();
            } : undefined}
            aria-pressed={active || undefined}
            className={`hp-focus hp-control-icon relative shrink-0 text-[var(--ink)]/90 ${active ? 'hp-control-active text-white' : ''} ${
                compact ? 'hp-compact' : ''
            } ${className}`}
        >
            <Icon className={iconClass} />
            {badge && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--accent)]" />}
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
    return (
        <div
            aria-hidden={!visible}
            className="hp-level-panel"
            data-side={side}
            data-kind={kind}
            style={{
                opacity: visible ? 1 : 0,
                visibility: visible ? 'visible' : 'hidden',
                transitionDuration: `${fadeMs}ms`,
            }}
        >
            {hintText ? (
                <span className="text-center text-[10px] leading-tight text-white">{hintText}</span>
            ) : (
                <div className="flex flex-col items-center gap-1">
                    <span key={Math.round(value * 100)} className="hp-level-number hp-level-bubble">
                        {Math.round(value * 100)}
                    </span>
                    <div className="hp-level-meter" aria-hidden="true">
                        {Array.from({ length: 10 }, (_, index) => (
                            <i key={index} className={index < Math.round(value * 10) ? 'on' : undefined} />
                        ))}
                    </div>
                </div>
            )}
        </div>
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
            <dt className="shrink-0 text-[var(--muted)]">{item.k}</dt>
            <dd className="truncate text-right font-semibold text-[var(--ink)]">
                {item.live ? <LiveValue read={item.live} /> : item.v}
            </dd>
        </div>
    );
}

/** Elapsed-time text. Subscribes to the clock store, so only this node re-renders each second. */
const TimeText = memo(function TimeText({ store }: { store: Store<number> }) {
    const s = useStoreValue(store);
    return <>{fmtTime(s)}</>;
});

/** ±Ns flash while seeking. One card for the whole hold/double-tap run: it stays mounted and only the number pops. */
const SeekFlash = memo(function SeekFlash({ store }: { store: Store<FlashState | null> }) {
    const f = useStoreValue(store);
    if (!f) return null;
    return (
        <div className="hp-seek-anchor" aria-hidden="true">
            <div className="hp-seek-pill">
                {f.dir < 0
                    ? <RewindDesignIcon className="h-4 w-4" aria-hidden={true} />
                    : <FastForwardDesignIcon className="h-4 w-4" aria-hidden={true} />}
                <span key={`${f.dir}-${f.total}`} className="hp-seek-num hp-seek-pop">{f.dir < 0 ? '−' : '+'}{f.total}</span>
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
        if (!draggingRef.current) {
            setPreview(ratioAt(e.clientX, e.clientY) * duration);
            return;
        }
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
            onPointerLeave={() => { if (!draggingRef.current) setPreview(null); }}
        >
            <div ref={trackRef} className="hp-track relative h-1.5 rounded-full bg-[var(--ink)]/15 transition-[height] duration-150 group-hover:h-2.5">
                <div ref={bufRef} className="absolute inset-0 origin-left rounded-full bg-[var(--ink)]/25" style={{ transform: 'scaleX(0)' }} />
                <div
                    ref={fillRef}
                    className="hp-progress-fill absolute inset-0 origin-left rounded-full"
                    style={{ transform: 'scaleX(0)' }}
                />
                <div ref={thumbRef} className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: '0%' }}>
                    <div className="hp-thumb hp-scrubber-thumb transition-transform duration-150 group-hover:scale-110" aria-hidden="true">
                        <svg viewBox="0 0 34 34">
                            <path d="M11 9L15 3M23 9L19 3" stroke="#f4f7ff" strokeWidth="2.4" strokeLinecap="round" fill="none" />
                            <rect x="4" y="8" width="26" height="22" rx="7" fill="#11191f" stroke="#f4f7ff" strokeWidth="2.6" />
                            <rect x="10" y="15" width="4" height="8" rx="2" fill="#f4f7ff" />
                            <rect x="20" y="15" width="4" height="8" rx="2" fill="#f4f7ff" />
                        </svg>
                    </div>
                </div>
                {preview !== null && (
                    <div
                        className="hp-scrub-tip z-20"
                        style={{ left: `${clamp(pct * 100, 4, 96)}%` }}
                    >
                        {fmtTime(preview)}
                    </div>
                )}
            </div>
        </div>
    );
});

/* ═══════════════════ Settings: Speed → Audio → Subs → Info ═══════════════════ */

const SettingsPanel = memo(function SettingsPanel({
    panelRef, onClose, prefs, onRate, view, device,
    serverAudio, onAudio, audioBroken, audioSwitchAvailable,
    subs, onSubtitle, onAspectChange, info,
}: {
    panelRef: MutableRef<HTMLDivElement>;
    onClose: () => void;
    prefs: Prefs;
    onRate: (r: number) => void;
    view: 'settings' | 'info';
    device: 'tv' | 'laptop' | 'phone';
    serverAudio: AudioTrackMeta[];
    onAudio: (index: number | null) => void;
    audioBroken: boolean;
    audioSwitchAvailable: boolean;
    subs: SubtitleTrack[];
    onSubtitle: (lang: string) => void;
    onAspectChange: (aspect: Aspect) => void;
    info: InfoItem[];
}) {
    const audioSel = useMemo(() => selectAudioOptions(serverAudio), [serverAudio]);
    const audioOptions = audioBroken ? [] : audioSel.options;
    const effectiveAudioIndex = audioSwitchAvailable && prefs.audioIndex !== null && audioOptions.some(o => o.index === prefs.audioIndex)
        ? prefs.audioIndex : audioSel.defaultIndex;
    const activeSubtitle = subs.find(track => track.lang === prefs.subtitleLang);
    const subtitleSummary = prefs.subtitleLang === 'off'
        ? 'Off'
        : activeSubtitle?.label || activeSubtitle?.lang || prefs.subtitleLang;
    return (
        <div className="pointer-events-none absolute inset-0 z-[120]" data-hp-settings data-hp-settings-device={device}>
            <div
                ref={panelRef} role="dialog" aria-modal="true"
                aria-label={view === 'settings' ? 'Player settings' : 'File info'}
                className="hp-settings-sheet"
                data-hp-info={view === 'info' ? '1' : '0'}
            >
                <div className="hp-settings-header">
                    <h2>{view === 'settings' ? 'Settings' : 'File info'}</h2>
                    <IconBtn label="Close settings" onClick={onClose} icon={CloseDesignIcon} />
                </div>
                {view === 'settings' ? (
                    <div className="hp-scroll hp-settings-body">
                        <div className="hp-settings-grid">
                    <section>
                        <div className="hp-settings-group">
                            <h3>Speed <small>{prefs.rate}×</small></h3>
                        </div>
                        <div className="hp-settings-options" role="radiogroup" aria-label="Playback speed">
                            {PLAYBACK_SPEEDS.map(s => (
                                <button
                                    key={s} type="button" role="radio" aria-checked={prefs.rate === s}
                                    data-hp-autofocus={prefs.rate === s || undefined}
                                    data-hp-normal-speed={s === 1 ? 'true' : undefined}
                                    className="hp-focus hp-settings-option"
                                    onClick={() => onRate(s)}
                                >{s}×</button>
                            ))}
                        </div>
                    </section>

                    {audioOptions.length > 0 && (
                        <section>
                            <div className="hp-settings-group">
                                <h3>
                                    Audio
                                    <small>{audioOptions.find(o => o.index === effectiveAudioIndex)?.label ?? 'Original'}</small>
                                </h3>
                            </div>
                            <div className="hp-settings-options" role="radiogroup" aria-label="Audio tracks">
                                {audioOptions.map(option => {
                                    // Every track is listed. Switching needs ffmpeg on the server; without it only the default plays.
                                    const locked = !audioSwitchAvailable && !option.isDefault;
                                    return (
                                        <button
                                            key={option.index}
                                            type="button"
                                            role="radio"
                                            aria-checked={effectiveAudioIndex === option.index}
                                            aria-disabled={locked || undefined}
                                            disabled={locked}
                                            title={locked ? 'Switching to this track is not available on this server yet' : undefined}
                                            onClick={() => onAudio(option.index)}
                                            className="hp-focus hp-settings-option"
                                        >{option.label}</button>
                                    );
                                })}
                            </div>
                            {!audioSwitchAvailable && audioOptions.length > 1 && (
                                <p style={{ margin: '6px 0 0', fontSize: 12, opacity: 0.75 }}>Switching audio tracks is not available on this server yet.</p>
                            )}
                        </section>
                    )}

                    <section>
                        <div className="hp-settings-group">
                            <h3>Subtitles <small>{subtitleSummary}</small></h3>
                        </div>
                        <div className="hp-settings-options" role="radiogroup" aria-label="Subtitles">
                            <button
                                type="button" role="radio" aria-checked={prefs.subtitleLang === 'off'}
                                onClick={() => onSubtitle('off')} className="hp-focus hp-settings-option"
                            >Off</button>
                            {subs.map(s => (
                                <button
                                    key={s.lang} type="button" role="radio" aria-checked={prefs.subtitleLang === s.lang}
                                    onClick={() => onSubtitle(s.lang)} className="hp-focus hp-settings-option"
                                >{s.label || s.lang}</button>
                            ))}
                        </div>
                        {subs.length === 0 && (
                            <p className="hp-settings-note">No subtitles are available for this video.</p>
                        )}
                    </section>

                    <section>
                        <div className="hp-settings-group">
                            <h3>Picture size <small>{ASPECT_META[prefs.aspect].label}</small></h3>
                        </div>
                        <div className="hp-settings-options" role="radiogroup" aria-label="Picture size">
                            {ASPECT_ORDER.map(aspect => {
                                const selected = prefs.aspect === aspect;
                                return (
                                    <button
                                        key={aspect}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        onClick={() => onAspectChange(aspect)}
                                        className="hp-focus hp-settings-option"
                                    >
                                        {ASPECT_META[aspect].label}
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                        </div>
                    </div>
                ) : (
                    <div className="hp-scroll hp-settings-body">
                        <dl className="hp-settings-info">
                            {info.map(r => <InfoRow key={r.k} item={r} />)}
                        </dl>
                    </div>
                )}
            </div>
        </div>
    );
});

/* ═══════════════════════ Dialogs ═══════════════════════ */

function CardShell({ dialogRef, children, tone = 'default' }: {
    dialogRef: MutableRef<HTMLDivElement>; children: ReactNode; tone?: 'default' | 'error';
}) {
    return (
        <div className="pointer-events-auto absolute inset-0 z-[110] flex items-center justify-center bg-[var(--paper)]/70 p-6">
            <div
                ref={dialogRef} role="dialog" aria-modal="true"
                className={`hp-scale-in w-full max-w-md rounded-2xl border bg-[var(--paper)] p-6 ${
                    tone === 'error'
                        ? 'border-[var(--danger)]/35 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9),0_0_50px_-18px_rgba(var(--danger-rgb),0.3)]'
                        : 'border-[var(--rule)] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9),0_0_50px_-18px_rgba(var(--accent-rgb),0.35)]'
                }`}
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
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--accent-2)]/30 bg-[var(--accent-2)]/10">
                    <Users className="h-6 w-6 text-[var(--accent-2)]" />
                </span>
                <div>
                    <h2 className="text-lg font-bold text-[var(--ink)]">Maximum watch devices reached</h2>
                    <p className="text-sm text-[var(--muted)]">The maximum number of watch devices is already in use.</p>
                </div>
            </div>
            <ul className="mb-5 space-y-2">
                {active.map(d => {
                    const Icon = deviceIcon(d.label);
                    return (
                        <li key={d.device_id} className="flex items-center gap-3 rounded-xl border border-[var(--rule)] bg-[var(--card)] px-3.5 py-2.5">
                            <Icon className="h-5 w-5 shrink-0 text-[var(--accent)]" />
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ink)]">{d.label || 'Device'}</span>
                            <span className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                d.role === 'admin' ? 'bg-[var(--accent)]/15 text-[var(--accent-2)]' : 'bg-[var(--accent-2)]/15 text-[var(--accent-2)]'
                            }`}>
                                {d.role === 'admin' ? 'Family' : 'Guest'}
                            </span>
                            {role === 'admin' && (
                                <button
                                    type="button" disabled={busy !== null} onClick={() => onKick(d)}
                                    className="hp-focus inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-1.5 text-xs font-bold text-[var(--danger)] transition-[background-color] duration-150 hover:bg-[var(--danger)]/20 disabled:opacity-50"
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
                <p className="mb-4 text-sm text-[var(--muted)]">Ask the family account to stop one of them, or try again in a moment.</p>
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
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--accent-2)]/30 bg-[var(--accent-2)]/10">
                    <Tv className="h-6 w-6 text-[var(--accent-2)]" />
                </span>
                <div>
                    <h2 className="text-lg font-bold text-[var(--ink)]">Playback stopped</h2>
                    <p className="text-sm text-[var(--muted)]">Another device took over this session.</p>
                </div>
            </div>
            <p className="mb-5 text-sm leading-relaxed text-[var(--ink-2)]">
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
    const codeMatch = message.match(/HTTP (\d+)/);
    // Without an HTTP status (a decode failure, say) do not invent one.
    const code = codeMatch ? `Error ${codeMatch[1]} · Stream unavailable` : 'Playback error';
    return (
        <div
            ref={dialogRef}
            role="alert"
            aria-label="Playback error"
            className="pointer-events-auto absolute inset-0 z-[110] flex flex-col items-center justify-center gap-3 bg-[radial-gradient(closest-side,rgba(10,15,18,.88),rgba(5,8,10,.7))] px-6 py-8 text-center"
        >
            <span className="flex h-16 w-16 items-center justify-center rounded-full border border-[var(--danger)]/45 bg-[var(--danger)]/15 text-[var(--error)]">
                <AlertTriangle className="h-7 w-7" />
            </span>
            <h2 className="mt-1 text-xl font-semibold text-[var(--ink)] sm:text-2xl">Can&apos;t play this video</h2>
            <p className="max-w-[30ch] text-sm leading-relaxed text-[var(--ink-2)]">
                {message.includes('network') || message.includes('connection')
                    ? 'Check your connection. Your progress is saved.'
                    : message}
            </p>
            <span className="rounded-full border border-[var(--rule-2)] px-3 py-1 font-mono text-xs text-[var(--muted)]">{code}</span>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={onRetry} className="hp-retry-button hp-focus">
                    <RotateCcw className="h-4 w-4" aria-hidden="true" /> Try again
                </button>
                <button type="button" onClick={onClose} className="hp-close-button hp-focus">Close</button>
            </div>
        </div>
    );
}

/* ═══════════════════════════════ Root wrapper ═══════════════════════════════ */

export default function MediaPlayer() {
    const { previewFile, setPreviewFile } = useAppStore();
    if (!previewFile) return null;
    return (
        <MediaPlayerContent
            key={`${getAuthSession().generation}:${previewFile.id}`}
            file={previewFile as PlayerFile}
            onClose={() => setPreviewFile(null)}
        />
    );
}

interface MediaPlayerContentProps {
    file: PlayerFile;
    onClose: () => void;
}

/* ═══════════════════════════════ The player ═══════════════════════════════ */

function MediaPlayerContent({ file, onClose }: MediaPlayerContentProps) {
    const isMinimized = false;
    const activeId = file.id;
    const [subtitleSource, setSubtitleSource] = useState<{ id: number; url: string } | null>(null);

    const { data: extendedFile } = useFile(activeId);
    const { mutate: updateProgress } = useUpdateProgress();
    const details: PlayerFile = (extendedFile as PlayerFile | undefined) ?? file;

    const isVideo = details.file_type === 'video' || (details.mime_type ?? '').startsWith('video/');
    const phonePlayer = isPhonePlayer();
    const playerKind = getDeviceKind();
    const container = containerOf(details.file_name, details.mime_type);
    const subs = useMemo<SubtitleTrack[]>(
        () => (Array.isArray(details.subtitles)
            ? details.subtitles
                .filter(s => Number.isSafeInteger(s?.id) && s.id > 0)
                // Every stored subtitle is listed (owner rule, 27-12-2026). `lang` keeps its saved-preference key format.
                .map(s => ({ ...s, lang: `en-${s.id}`, label: s.label || 'Subtitle' }))
            : []),
        [details.subtitles],
    );
    const serverAudio = useMemo<AudioTrackMeta[]>(
        () => (Array.isArray(details.audio_tracks) ? details.audio_tracks : []),
        [details.audio_tracks],
    );
    const thumbSrc = useThumbnail(file.id, details.thumbnail_url);
    const [deviceLabel] = useState(getDeviceLabel);

    /* ── State (anything that ticks lives in a store or a ref, not here) ── */
    const [playing, setPlaying] = useState(false);
    const [duration, setDuration] = useState(0);
    const [buffering, setBuffering] = useState(true);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [reconnectPhase, setReconnectPhase] = useState<ReconnectPhase | null>(null);
    /* U3.5.7.1: why the reconnect started. A buffer stall and a dropped connection get different copy. */
    const [reconnectCause, setReconnectCause] = useState<'stall' | 'dropped'>('dropped');
    const reconnectCauseRef = useRef<'stall' | 'dropped'>('dropped');
    const [finished, setFinished] = useState(false);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [controlsLocked, setControlsLocked] = useState(false);
    const [lockHandleVisible, setLockHandleVisible] = useState(false);
    const [lockHandleOffset, setLockHandleOffset] = useState(0);
    const [lockHandleDragging, setLockHandleDragging] = useState(false);
    const [lockHandleDragProgress, setLockHandleDragProgress] = useState(0);
    const [lockHandleThresholdReached, setLockHandleThresholdReached] = useState(false);
    const [fastForwardActive, setFastForwardActive] = useState(false);
    const [phoneSeekFeedback, setPhoneSeekFeedback] = useState<{ side: 'left' | 'right'; total: number; x: number; dist: number } | null>(null);
    const [lockedNoticeVisible, setLockedNoticeVisible] = useState(false);
    const [lockedNoticeAction, setLockedNoticeAction] = useState<LockNoticeAction>('locked');
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [settingsView, setSettingsView] = useState<'settings' | 'info'>('settings');
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [isWebkitFullscreen, setIsWebkitFullscreen] = useState(false);
    const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
    const [volumeWritable, setVolumeWritable] = useState<boolean | null>(null);
    const [gestureIndicator, setGestureIndicator] = useState<GestureIndicatorState | null>(null);
    const [resumeToast, setResumeToast] = useState(false);
    const [toasts, setToasts] = useState<{ id: number; msg: string; kind: ToastKind }[]>([]);
    const [role, setRole] = useState<string>('admin');
    const [kickBusy, setKickBusy] = useState<string | null>(null);
    const [fsSupported] = useState(() => typeof document !== 'undefined' && !!document.fullscreenEnabled);
    const [webkitFullscreenSupported, setWebkitFullscreenSupported] = useState(false);
    const [videoMounted, setVideoMounted] = useState(false);
    const [secStore] = useState<Store<number>>(() => createStore(0));
    const [flashStore] = useState<Store<FlashState | null>>(() => createStore<FlashState | null>(null));

    /* ── Refs ── */
    const videoRef = useRef<HTMLVideoElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const [stageBox, setStageBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
    const [naturalRatio, setNaturalRatio] = useState<number | null>(null);
    const [pipActive, setPipActive] = useState(false);
    const [inlinePip, setInlinePip] = useState(false);
    const [pipAvailable] = useState(() => typeof document !== 'undefined'
        && !!(document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled
        && typeof HTMLVideoElement !== 'undefined' && 'requestPictureInPicture' in HTMLVideoElement.prototype);
    const [isLandscape, setIsLandscape] = useState(() => typeof window !== 'undefined'
        && !!window.matchMedia?.('(orientation: landscape)').matches);
    const [lockFxKey, setLockFxKey] = useState(0);
    const [lockFxOn, setLockFxOn] = useState(false);
    const lockHandleShownRef = useRef(false);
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
    const infoBtnRef = useRef<HTMLButtonElement>(null);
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
    const seekCounterRef = useRef<SeekCounterState | null>(null);
    const phoneTapRef = useRef<{ side: PlayerDragSide; at: number; timer: ReturnType<typeof setTimeout> } | null>(null);
    const surfaceGestureRef = useRef<SurfaceGesture | null>(null);
    const lockHandleGestureRef = useRef<LockHandleGesture | null>(null);
    const indicatorFadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lockedNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lockHandleHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const phoneSeekFeedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reconnectTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
    const stableTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reconnectingRef = useRef(false);
    const mediaTriesRef = useRef(0);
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
    const controlsVisibleRef = useRef(controlsVisible);
    const controlsLockedRef = useRef(false);
    const bufferingRef = useRef(true);
    /* Playback has started at least once for the current source. Before that, a slow start is a spinner, not a stall. */
    const hasStartedRef = useRef(false);
    /* The viewer paused (play/pause events, not the element's paused flag, which is true before any play). */
    const pausedByUserRef = useRef(false);
    /* The session ended and the player paused itself. That pause is not viewer intent (see the ended effect). */
    const programmaticPauseRef = useRef(false);
    /* When the media element last reported data arriving (progress). A stream that keeps arriving is never a stall. */
    const lastProgressRef = useRef(0);
    const settingsOpenRef = useRef(false);
    const dialogOpenRef = useRef(false);
    const prefsRef = useRef(prefs);
    const mediaErrorRef = useRef<string | null>(null);
    const keyHandlerRef = useRef<((e: KeyboardEvent) => void) | null>(null);

    const isPaused = useCallback(() => videoRef.current?.paused ?? true, []);
    const { phase, src, mode, active, error: sessionError, retry, recovering: sessionRecovering, audioSwitchAvailable } =
        // The direct stream never changes with the audio choice: other tracks use the remux path (U3.2.1).
        usePlaybackSession(activeId, null, null, playing, isPaused);

    const dialogOpen = phase === 'limited' || phase === 'ended' || !!sessionError || !!mediaError;
    const effectiveShow = controlsVisible || buffering || settingsOpen || dialogOpen;
    playingRef.current = playing;
    controlsVisibleRef.current = controlsVisible;
    controlsLockedRef.current = controlsLocked;
    bufferingRef.current = buffering;
    settingsOpenRef.current = settingsOpen;
    dialogOpenRef.current = dialogOpen;
    prefsRef.current = prefs;
    mediaErrorRef.current = mediaError;
    durationRef.current = duration || details.duration || 0;

    const computeResume = (f: PlayerFile) => {
        // Use whichever saved point is further: the server's, or this device's local copy (kept if the server was unreachable).
        const serverPos = f.last_pos ?? 0;
        const local = readLocalResume(f.id);
        const pos = local && local.pos > serverPos + 2 ? local.pos : serverPos;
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

    const selectedSubtitle = subs.find(track => track.lang === prefs.subtitleLang);

    /* Subtitle tracks are small text files. They are fetched once per file, kept as object URLs, and fetched
       ahead of time, so choosing a track switches at once instead of waiting on a server round trip. */
    /* One cache per open file. Closing it (file change or player close) revokes its URLs and marks it closed, so a
       response still in flight is dropped before it creates an object URL that nothing would ever revoke. */
    const subtitleCacheRef = useRef<SubtitleCache | null>(null);
    const loadSubtitleUrl = useCallback((id: number): Promise<string> => {
        const cache = subtitleCacheRef.current;
        if (!cache || !cache.open) return Promise.reject(new Error('Subtitle loader is closed'));
        const cached = cache.urls.get(id);
        if (cached) return Promise.resolve(cached);
        const pending = cache.inflight.get(id);
        if (pending) return pending;
        // Wrapped so that any failure, even a synchronous one, reaches the callers as a rejection.
        const request = Promise.resolve()
            .then(() => api.get<Blob>(`/files/${file.id}/subtitles/${id}`, { responseType: 'blob' }))
            .then(({ data }) => {
                if (!cache.open) throw new Error('Subtitle loader closed'); // the player closed first: no URL is created
                const url = URL.createObjectURL(data);
                cache.urls.set(id, url);
                return url;
            })
            .finally(() => { cache.inflight.delete(id); });
        cache.inflight.set(id, request);
        return request;
    }, [file.id]);

    /* Object URLs live for this file only. Declared before the effects that use them, so the cache exists first. */
    useEffect(() => {
        const cache: SubtitleCache = { open: true, urls: new Map(), inflight: new Map() };
        subtitleCacheRef.current = cache;
        return () => {
            cache.open = false;
            for (const url of cache.urls.values()) URL.revokeObjectURL(url);
            cache.urls.clear();
            cache.inflight.clear();
            if (subtitleCacheRef.current === cache) subtitleCacheRef.current = null;
        };
    }, [file.id]);

    useEffect(() => {
        let live = true;
        setSubtitleSource(null);
        if (!selectedSubtitle) return () => { live = false; };
        const id = selectedSubtitle.id;
        const cached = subtitleCacheRef.current?.urls.get(id);
        if (cached) {
            setSubtitleSource({ id, url: cached });
            return () => { live = false; };
        }

        void loadSubtitleUrl(id)
            .then(url => {
                if (live) setSubtitleSource({ id, url });
            })
            .catch(error => {
                if (!live) return;
                console.error('Failed to load subtitle track', error);
                // U3.2.5.1: an optional track that fails turns Off; playback goes on with a short note.
                setPrefs(prev => ({ ...prev, subtitleLang: 'off' }));
                pushToast("Subtitles couldn't load. Playing without them.", 'info');
            });

        return () => { live = false; };
    }, [loadSubtitleUrl, pushToast, selectedSubtitle]);

    /* Prefetch every listed track (capped), one at a time, so the first choice is instant too. */
    useEffect(() => {
        let live = true;
        const ids = subs.slice(0, SUBTITLE_PREFETCH_MAX).map(track => track.id);
        void (async () => {
            for (const id of ids) {
                if (!live) return;
                await loadSubtitleUrl(id).catch(() => undefined); // a failed prefetch is retried when chosen
            }
        })();
        return () => { live = false; };
    }, [loadSubtitleUrl, subs]);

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
        writeLocalResume(file.id, pos, d);
        updateProgress({ fileId: file.id, position: pos, duration: d });
    }, [file.id, updateProgress]);
    const saveRef = useRef(saveProgress);
    saveRef.current = saveProgress;

    useEffect(() => {
        // U3.4.10.1: every 30 s (was 10 s); a seek saves at once (below); the unmount, pagehide and pause saves stay.
        const iv = setInterval(() => {
            if (playingRef.current && !mediaErrorRef.current) saveProgress();
        }, 30000);
        return () => clearInterval(iv);
    }, [saveProgress]);

    useEffect(() => () => saveRef.current(true), []);

    /* Paused for PAUSE_SAVE_MS → save the position (server + local copy). */
    useEffect(() => {
        if (playing || finished || phase !== 'ready' || !src) return;
        const t = setTimeout(() => saveRef.current(true), PAUSE_SAVE_MS);
        return () => clearTimeout(t);
    }, [playing, finished, phase, src]);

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
        flashTimer.current = setTimeout(() => flashStore.set(null), SEEK_COUNTER_RESET_MS);
    };

    const commitSeek = (t: number) => {
        const v = videoRef.current;
        if (!v) return;
        lastCommitRef.current = t;
        try { v.currentTime = t; } catch { /* not seekable yet */ }
    };
    const releaseSeekGate = () => {
        seekGateRef.current = null;
        const v = videoRef.current;
        // A decode is still running: wait for it instead of interrupting it (interrupting makes seeks queue up).
        if (v && v.seeking) { seekGateRef.current = setTimeout(releaseSeekGate, SEEK_GATE_MS); return; }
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
            if (!v.seeking) commitSeek(target);
            seekGateRef.current = setTimeout(releaseSeekGate, SEEK_GATE_MS);
        }
    };

    const seekByControl = (direction: SeekDirection): number => {
        const now = performance.now();
        const total = nextSeekCounterTotal(seekCounterRef.current, direction, now, SEEK_COUNTER_RESET_MS);
        seekCounterRef.current = { direction, total, lastAt: now };
        seekBy(direction * 10, total);
        return total;
    };

    const holdSeek = (dir: 1 | -1, repeat: boolean) => {
        const now = performance.now();
        let h = holdRef.current;
        if (!repeat || !h || h.dir !== dir || now - h.last >= SEEK_COUNTER_RESET_MS) {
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
        controlsVisibleRef.current = false;
        setControlsVisible(false);
    }, []);

    const scheduleLockHandleHide = useCallback(() => {
        if (lockHandleHideTimer.current) clearTimeout(lockHandleHideTimer.current);
        lockHandleHideTimer.current = setTimeout(() => {
            lockHandleHideTimer.current = null;
            if (!lockHandleGestureRef.current) {
                setLockHandleVisible(false);
                lockHandleShownRef.current = false;
            }
        }, LOCK_HANDLE_HIDE_MS);
    }, []);

    const triggerLockFx = useCallback(() => {
        setLockFxKey(k => k + 1);
        setLockFxOn(true);
    }, []);

    const showLockHandle = useCallback(() => {
        if (!controlsLockedRef.current) return;
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        setLockedNoticeVisible(false);
        setLockHandleVisible(true);
        if (!lockHandleShownRef.current) {
            lockHandleShownRef.current = true;
            triggerLockFx();
        }
        scheduleLockHandleHide();
        requestAnimationFrame(() => lockHandleRef.current?.focus({ preventScroll: true }));
    }, [scheduleLockHandleHide, triggerLockFx]);

    const showLockedNotice = useCallback((action: LockNoticeAction = 'locked') => {
        triggerLockFx();
        if (lockedNoticeTimer.current) clearTimeout(lockedNoticeTimer.current);
        setLockedNoticeAction(action);
        setLockedNoticeVisible(true);
        lockedNoticeTimer.current = setTimeout(() => {
            lockedNoticeTimer.current = null;
            setLockedNoticeVisible(false);
        }, 1800);
    }, [triggerLockFx]);

    const revealControls = useCallback(() => {
        if (controlsLockedRef.current) return;
        controlsVisibleRef.current = true;
        setControlsVisible(true);
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
        if (HOLD_GUARD.depth > 0) return;
        const v = videoRef.current;
        const active = document.activeElement;
        const sideButtonFocused = active instanceof Element && !!active.closest('[data-hp-side-cluster]');
        if (v && !settingsOpenRef.current && !dialogOpenRef.current && !isDraggingScrubber.current) {
            if (!sideButtonFocused) {
                hideTimer.current = setTimeout(() => {
                    hideTimer.current = null;
                    const el = videoRef.current;
                    const focused = document.activeElement;
                    const focusedSideButton = focused instanceof Element
                        && !!focused.closest('[data-hp-side-cluster]');
                    if (!el || HOLD_GUARD.depth > 0 || bufferingRef.current || settingsOpenRef.current
                        || dialogOpenRef.current || isDraggingScrubber.current || focusedSideButton) return;
                    hideControlsNow();
                }, v.paused ? HIDE_PAUSED_MS : HIDE_AFTER_MS);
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
        setLockHandleVisible(true);
        lockHandleShownRef.current = true;
        triggerLockFx();
        scheduleLockHandleHide();
        setLockHandleOffset(0);
        setLockHandleDragging(false);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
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
        const surfaceGesture = surfaceGestureRef.current;
        if (surfaceGesture?.fastHoldTimer) clearTimeout(surfaceGesture.fastHoldTimer);
        if (surfaceGesture?.fastActive && videoRef.current) {
            videoRef.current.playbackRate = prefsRef.current.rate;
            setFastForwardActive(false);
        }
        surfaceGestureRef.current = null;
        suppressSurfaceClickUntilRef.current = 0;
        if (flashTimer.current) {
            clearTimeout(flashTimer.current);
            flashTimer.current = null;
        }
        flashStore.set(null);
        containerRef.current?.focus({ preventScroll: true });
        showLockedNotice();
    }, [flashStore, phonePlayer, scheduleLockHandleHide, showLockedNotice, triggerLockFx]);

    const unlockControls = useCallback(() => {
        if (!controlsLockedRef.current) return;
        controlsLockedRef.current = false;
        setControlsLocked(false);
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        if (lockHandleHideTimer.current) {
            clearTimeout(lockHandleHideTimer.current);
            lockHandleHideTimer.current = null;
        }
        lockedBackAtRef.current = null;
        lockHandleGestureRef.current = null;
        setLockHandleVisible(false);
        lockHandleShownRef.current = false;
        setLockHandleOffset(0);
        setLockHandleDragging(false);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        setLockedNoticeVisible(false);
        setLockedNoticeAction('locked');
        containerRef.current?.focus({ preventScroll: true });
        setControlsVisible(true);
        revealControls();
    }, [revealControls]);

    useEffect(() => {
        if (playing && !buffering) revealControls();
        else {
            if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
            setControlsVisible(true);
        }
    }, [playing, buffering, revealControls]);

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

    useEffect(() => {
        const onHold = () => revealControls();
        window.addEventListener(HOLD_EVENT_START, onHold);
        window.addEventListener(HOLD_EVENT_END, onHold);
        return () => {
            window.removeEventListener(HOLD_EVENT_START, onHold);
            window.removeEventListener(HOLD_EVENT_END, onHold);
        };
    }, [revealControls]);

    useEffect(() => {
        if (!controlsLocked) return;
        const id = setInterval(() => { if (!lockHandleGestureRef.current) triggerLockFx(); }, LOCK_HINT_MS);
        return () => clearInterval(id);
    }, [controlsLocked, triggerLockFx]);

    useEffect(() => {
        const mq = typeof window !== 'undefined' ? window.matchMedia?.('(orientation: landscape)') : undefined;
        if (!mq) return;
        const onChange = () => setIsLandscape(mq.matches);
        onChange();
        mq.addEventListener?.('change', onChange);
        return () => mq.removeEventListener?.('change', onChange);
    }, []);

    /* ── Prefs ── */
    const patchPrefs = useCallback((p: Partial<Prefs>) => setPrefs(prev => ({ ...prev, ...p })), []);

    // U3.2.5.1: a saved subtitle choice that this file does not have is turned Off, with no error card.
    // Waits until the file's subtitle list has loaded, so a partial record never clears a valid choice.
    useEffect(() => {
        if (!Array.isArray(details.subtitles)) return;
        if (prefs.subtitleLang === 'off' || subs.some(track => track.lang === prefs.subtitleLang)) return;
        setPrefs(prev => ({ ...prev, subtitleLang: 'off' }));
    }, [details.subtitles, subs, prefs.subtitleLang]);
    const showSideIndicator = (kind: GestureIndicatorState['kind'], value: number, side: PlayerDragSide) => {
        const fadeMs = LEVEL_INDICATOR_FADE_MS;
        if (indicatorFadeTimer.current) clearTimeout(indicatorFadeTimer.current);
        setGestureIndicator({ kind, value, side, visible: true, fadeMs });
        indicatorFadeTimer.current = setTimeout(() => {
            setGestureIndicator(current => current ? { ...current, visible: false } : null);
            indicatorFadeTimer.current = setTimeout(() => {
                setGestureIndicator(null);
                indicatorFadeTimer.current = null;
            }, fadeMs);
        }, LEVEL_INDICATOR_HIDE_MS);
    };
    /* Hold-to-adjust fires several times a second. Each step is applied to the <video> at once and committed to
       React state a few times a second, so the player does not re-render on every tick. */
    const levelPendingRef = useRef<Partial<Prefs> | null>(null);
    const levelFlushRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => { if (levelFlushRef.current) clearTimeout(levelFlushRef.current); }, []);
    const flushLevelPrefs = useCallback(() => {
        levelFlushRef.current = null;
        const pending = levelPendingRef.current;
        levelPendingRef.current = null;
        if (pending) setPrefs(prev => ({ ...prev, ...pending }));
    }, []);
    const queueLevelPrefs = (patch: Partial<Prefs>) => {
        levelPendingRef.current = { ...(levelPendingRef.current ?? {}), ...patch };
        const v = videoRef.current;
        if (v) {
            if (patch.volume !== undefined) v.volume = patch.volume;
            if (patch.muted !== undefined) v.muted = patch.muted;
            if (patch.brightness !== undefined) v.style.filter = `brightness(${0.2 + 0.8 * patch.brightness})`;
        }
        if (!levelFlushRef.current) levelFlushRef.current = setTimeout(flushLevelPrefs, 180);
    };
    const adjustBrightness = useStableCallback((direction: 1 | -1) => {
        const base = levelPendingRef.current?.brightness ?? prefsRef.current.brightness;
        const value = clampBrightness(stepGestureLevel(base, direction));
        queueLevelPrefs({ brightness: value });
        showSideIndicator('brightness', value, 'left');
    });
    const adjustVolume = useStableCallback((direction: 1 | -1) => {
        const pending = levelPendingRef.current;
        const muted = pending?.muted ?? prefsRef.current.muted;
        const volume = pending?.volume ?? prefsRef.current.volume;
        const value = stepGestureLevel(muted ? 0 : volume, direction);
        queueLevelPrefs({ volume: value, muted: value === 0 });
        showSideIndicator('volume', value, 'right');
    });
    const setVolumeFromSlider = useStableCallback((rawValue: number) => {
        const value = Math.round(clampVolume(rawValue) * 20) / 20;
        patchPrefs({ volume: value, muted: value === 0 });
        showSideIndicator('volume', value, 'right');
    });

    // U3.2.4.2: the caption line draws the subtitle (design .caption), so its size and position follow
    // the device and the controls. The chosen track stays 'hidden': cues still fire, the browser draws nothing.
    const [captionText, setCaptionText] = useState('');
    const captionListened = useRef(new WeakSet<TextTrack>());
    const captionRef = useRef<HTMLDivElement>(null);
    const [silentAudio, setSilentAudio] = useState(false);
    const readCaption = () => {
        const v = videoRef.current;
        const want = prefsRef.current.subtitleLang;
        if (!v || want === 'off') { setCaptionText(''); return; }
        const tt = v.textTracks;
        for (let i = 0; i < tt.length; i++) {
            const tr = tt[i];
            if ((tr.kind === 'subtitles' || tr.kind === 'captions') && (tr.language || String(i)) === want) {
                setCaptionText(captionTextFromCues(tr.activeCues));
                return;
            }
        }
        setCaptionText('');
    };

    const applySubtitleMode = () => {
        const v = videoRef.current;
        if (!v) return;
        const want = prefsRef.current.subtitleLang;
        const tt = v.textTracks;
        for (let i = 0; i < tt.length; i++) {
            const tr = tt[i];
            if (tr.kind === 'subtitles' || tr.kind === 'captions') {
                const selected = want !== 'off' && (tr.language || String(i)) === want;
                tr.mode = selected ? 'hidden' : 'disabled';
                if (selected && !captionListened.current.has(tr)) {
                    captionListened.current.add(tr);
                    tr.addEventListener('cuechange', readCaption);
                }
            }
        }
        readCaption();
    };

    useEffect(() => {
        if (serverAudio.length === 0) {
            if (prefsRef.current.audioIndex !== null) patchPrefs({ audioIndex: null });
            return;
        }
        // Owner rule: the default track plays unless the user picks another (null = the default).
        const selected = prefsRef.current.audioIndex;
        if (selected === null || serverAudio.some(track => track.index === selected)) return;
        patchPrefs({ audioIndex: null });
    }, [serverAudio, patchPrefs]);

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

    const toggleMute = useStableCallback(() => {
        const muted = !prefsRef.current.muted;
        patchPrefs({ muted });
        pushToast(muted ? 'Muted' : 'Unmuted', 'info');
    });
    const setRate = (r: number) => patchPrefs({ rate: r });
    const stepRate = (d: number) => {
        const nextRate = nextPlaybackRate(PLAYBACK_SPEEDS, prefsRef.current.rate, d === 1 ? 1 : -1);
        setRate(nextRate);
        pushToast(`Speed ${nextRate}×`, 'info');
    };

    /* Picture-size cycler: Fill screen → 16:9 → 4:3 → Original */
    const cycleAspect = useStableCallback(() => {
        const i = ASPECT_ORDER.indexOf(prefsRef.current.aspect);
        const next = ASPECT_ORDER[(i + 1) % ASPECT_ORDER.length];
        patchPrefs({ aspect: next });
        pushToast(`${ASPECT_META[next].label} — ${ASPECT_META[next].hint}`, 'success');
    });
    const chooseAspect = useStableCallback((aspect: Aspect) => patchPrefs({ aspect }));

    /* ── Close / settings ── */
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

    const openSettings = useStableCallback(() => {
        setSettingsView('settings');
        setSettingsOpen(true);
    });
    const openInfo = useStableCallback(() => {
        setSettingsView('info');
        setSettingsOpen(true);
    });
    const closeSettings = useStableCallback(() => {
        setSettingsOpen(false);
        (settingsView === 'info' ? infoBtnRef.current : settingsBtnRef.current)?.focus();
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

    const currentQuality = 1080;

    /* ── Fullscreen / PiP ── */
    const togglePip = useStableCallback(async () => {
        if (!phonePlayer) {
            // TV & laptop: the app draws its own bottom-right picture-in-picture (a browser window cannot be sized by the app).
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => { /* noop */ });
            setInlinePip(v => !v);
            return;
        }
        // Phone (landscape): the system picture-in-picture.
        const v = videoRef.current;
        if (!v || !pipAvailable) return;
        try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else await v.requestPictureInPicture();
        } catch (error) {
            console.error('Picture-in-picture failed:', error);
            pushToast('Picture-in-picture is not available on this device', 'error');
        }
    });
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

    const chooseRate = useStableCallback((r: number) => { setRate(r); pushToast(`Speed ${r}×`, 'success'); closeSettings(); });
    /* ── U3.2.1: audio tracks. The direct stream plays the browser's first track, so it is used only
       when that track is also the file's default. Any other choice uses the remux engine (MSE). ── */
    const audioSel = useMemo(() => selectAudioOptions(serverAudio), [serverAudio]);
    const [remuxBroken, setRemuxBroken] = useState(false);
    const [remuxSuppressed, setRemuxSuppressed] = useState(false);
    const remuxEngineRef = useRef<RemuxEngine | null>(null);
    /* Busy retries for the current audio choice. Reset by a new choice; the timer is cleared on unmount. */
    const busyRetryRef = useRef<{ count: number; timer: number | null }>({ count: 0, timer: null });
    const remuxInputRef = useRef<{ src: string | null; track: number | null }>({ src: null, track: null });
    // Without server-side switching, a saved non-default choice falls back to the default track (no remux is attempted).
    const effectiveAudio = audioSwitchAvailable && prefs.audioIndex !== null && audioSel.options.some(o => o.index === prefs.audioIndex)
        ? prefs.audioIndex
        : audioSel.defaultIndex;
    // The server's capability gates the remux path too, not only the menu (CodeRabbit, PR 174): when switching is
    // unavailable the browser plays its own track and no /remux request is made.
    const wantRemux = audioSwitchAvailable && mode === 'signed' && isVideo && effectiveAudio !== null && audioSel.defaultIndex !== null
        && !directPlaybackFits(effectiveAudio, audioSel.defaultIndex) && !remuxBroken && !remuxSuppressed;
    const remuxActive = wantRemux && src !== null;
    remuxInputRef.current = { src, track: effectiveAudio };
    const remuxActiveRef = useRef(false);
    remuxActiveRef.current = remuxActive;

    const onRemuxError = useStableCallback((err: RemuxError) => {
        if (!remuxActiveRef.current) return;
        if (err.code === 'NETWORK') {
            // A dropped connection is transient: reconnect on the same track at the last position.
            startReconnect();
            return;
        }
        if (err.code === 'REMUX_BUSY' && busyRetryRef.current.count < REMUX_BUSY_RETRY_MAX) {
            // Another player holds the switch slot for a moment. Keep the viewer's choice and try again shortly,
            // instead of dropping back to the default track at once.
            busyRetryRef.current.count += 1;
            if (busyRetryRef.current.count === 1) pushToast('Audio is switching. Please wait a moment…', 'info');
            const wanted = remuxInputRef.current.track;
            busyRetryRef.current.timer = window.setTimeout(() => {
                busyRetryRef.current.timer = null;
                const cur = remuxInputRef.current;
                const eng = remuxEngineRef.current;
                const v = videoRef.current;
                if (!remuxActiveRef.current || cur.track !== wanted || cur.src === null || cur.track === null || !eng || !v) return;
                void eng.start(cur.src, cur.track, v.currentTime, !v.paused);
            }, REMUX_BUSY_RETRY_MS);
            return;
        }
        if (isFileLevelRemuxFailure(err)) setRemuxBroken(true);
        setRemuxSuppressed(true);
        // The direct stream takes over from here, so keep the position for it.
        const at = Math.max(videoRef.current?.currentTime ?? 0, lastPosRef.current);
        if (at > 0) pendingSeekRef.current = at;
        patchPrefs({ audioIndex: null });
        pushToast(
            err.code === 'REMUX_BUSY'
                ? 'Audio switching is busy right now. Try again in a moment.'
                : 'That audio track cannot be played in this browser.',
            'error',
        );
    });

    useEffect(() => {
        if (!remuxActive) return;
        const v = videoRef.current;
        const input = remuxInputRef.current;
        if (!v || input.src === null || input.track === null) return;
        if (!remuxEngineRef.current || remuxEngineRef.current.video !== v) {
            remuxEngineRef.current?.dispose();
            remuxEngineRef.current = new RemuxEngine(v, { onError: err => onRemuxError(err) });
        }
        const at = v.currentTime > 0 ? v.currentTime : (pendingSeekRef.current ?? resumePointRef.current ?? 0);
        pendingSeekRef.current = null;
        resumeAppliedRef.current = true; // the remux path places the position itself
        void remuxEngineRef.current.start(input.src, input.track, at, playingRef.current);
    }, [remuxActive, effectiveAudio, src, onRemuxError, videoMounted]);

    useEffect(() => {
        if (remuxActive) return;
        const hadEngine = remuxEngineRef.current !== null;
        remuxEngineRef.current?.dispose();
        remuxEngineRef.current = null;
        if (hadEngine) {
            // The direct <video> that replaces the remux element loads its own metadata: the resume
            // position must be applied to it, so the flags from the remux element are reset.
            metaLoadedRef.current = false;
            resumeAppliedRef.current = false;
        }
    }, [remuxActive]);
    useEffect(() => () => {
        remuxEngineRef.current?.dispose();
        if (busyRetryRef.current.timer !== null) window.clearTimeout(busyRetryRef.current.timer);
        busyRetryRef.current.timer = null;
    }, []);

    const onMediaSeeking = () => {
        startBuf();
        const eng = remuxEngineRef.current;
        const v = videoRef.current;
        if (!remuxActive || !eng || !v || !eng.isSeeded() || eng.covers(v.currentTime)) return;
        const input = remuxInputRef.current;
        if (input.src !== null && input.track !== null) void eng.start(input.src, input.track, v.currentTime, !v.paused);
    };

    const chooseAudio = useStableCallback((index: number | null) => {
        // Keep the position across the change (the element may be remounted for the other path).
        if (videoRef.current) pendingSeekRef.current = videoRef.current.currentTime;
        if (busyRetryRef.current.timer !== null) window.clearTimeout(busyRetryRef.current.timer);
        busyRetryRef.current = { count: 0, timer: null }; // a new choice gets its own retries
        setRemuxSuppressed(false);
        patchPrefs({ audioIndex: index });
        const track = serverAudio.find(item => item.index === index);
        const label = track?.label || track?.language || (serverAudio.length === 1 ? 'Original' : 'Track');
        const video = videoRef.current as AudioTrackListElement | null;
        if (video?.audioTracks) {
            for (let i = 0; i < video.audioTracks.length; i += 1) {
                const nativeTrack = video.audioTracks[i];
                if (nativeTrack) nativeTrack.enabled = index !== null && i === index;
            }
        }
        // A real switch takes a moment to start; say so instead of reporting success before it has happened.
        const needsServer = index !== null && audioSel.defaultIndex !== null && !directPlaybackFits(index, audioSel.defaultIndex);
        if (needsServer && audioSwitchAvailable) pushToast(`Switching audio to ${label}…`, 'info');
        else pushToast(`Audio: ${label}`, 'success');
    });
    const chooseSubtitle = useStableCallback((lang: string) => {
        patchPrefs({ subtitleLang: lang });
        pushToast(lang === 'off' ? 'Subtitles off' : `Subtitles: ${subs.find(s => s.lang === lang)?.label || lang}`, 'success');
        closeSettings();
    });
    const toggleSubtitle = useStableCallback(() => {
        if (subs.length === 0) {
            pushToast('No subtitles for this video', 'info');
            return;
        }
        chooseSubtitle(prefsRef.current.subtitleLang === 'off' ? subs[0].lang : 'off');
    });
    const seekBack10 = useStableCallback(() => seekByControl(-1));
    const seekFwd10 = useStableCallback(() => seekByControl(1));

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
            const v = videoRef.current;
            if (v && !v.paused) {
                programmaticPauseRef.current = true; // the pause event is not the viewer's
                v.pause();
            }
            saveRef.current(true);
        }
    }, [phase]);

    /* Leaving 'ended' is an explicit restart ("watch here again"): a new session. Pause intent recorded by the
       old session is stale and must not exempt the new one from stall recovery (CodeRabbit, PR 174). */
    const prevPhaseRef = useRef(phase);
    useEffect(() => {
        if (prevPhaseRef.current === 'ended' && phase !== 'ended') {
            pausedByUserRef.current = false;
            programmaticPauseRef.current = false;
        }
        prevPhaseRef.current = phase;
    }, [phase]);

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
        if (remuxActiveRef.current && phase === 'ready') {
            // Alternate-track playback has no element source of its own: restart the MSE session at the last position.
            setMediaError(null);
            const eng = remuxEngineRef.current;
            const input = remuxInputRef.current;
            if (eng && input.src !== null && input.track !== null) {
                void eng.start(input.src, input.track, lastPosRef.current > 1 ? lastPosRef.current : (resumePointRef.current ?? 0), true);
            }
            return;
        }
        if (phase !== 'ready') { setMediaError(null); retry(); return; }
        const v = videoRef.current;
        setMediaError(null);
        if (v) {
            restartAt(lastPosRef.current > 1 ? lastPosRef.current : (resumePointRef.current ?? 0));
            v.load();
            // play() is a promise in browsers; a rejected autoplay is not an error to show.
            void Promise.resolve(v.play()).catch(() => { /* noop */ });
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
        setNaturalRatio(v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : null);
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
        syncBars();
        v.play().catch(() => { /* gesture policy — the big play button shows */ });
    };

    /* ── Reconnect: a dropped stream retries with backoff; the error card only appears when retries run out. ── */
    const clearReconnectTimers = useCallback(() => {
        reconnectTimers.current.forEach(timer => clearTimeout(timer));
        reconnectTimers.current = [];
        if (stableTimer.current) { clearTimeout(stableTimer.current); stableTimer.current = null; }
    }, []);

    useEffect(() => () => clearReconnectTimers(), [clearReconnectTimers]);

    const giveUpReconnect = () => {
        clearReconnectTimers();
        reconnectingRef.current = false;
        mediaTriesRef.current = 0;
        setReconnectPhase(null);
        setBuffering(false);
        setPlaying(false);
        videoRef.current?.pause();   // the error card is up: nothing may keep playing behind it
        saveRef.current(true);
        setMediaError("We couldn't get this video back after several tries. Your progress is saved — try again in a moment.");
    };

    /* The "Playback interrupted" popup, shown only once the trouble has lasted POPUP_GRACE_MS. Its timers join the
       reconnect timer list so a recovery that comes first cancels them. */
    const showInterruptedPopup = () => {
        setReconnectPhase('interrupted');
        reconnectTimers.current.push(
            setTimeout(() => setReconnectPhase(p => (p === 'interrupted' ? 'restoring' : p)), RECONNECT_SHOW_MS),
        );
    };

    const startReconnect = (cause: 'stall' | 'dropped' = 'dropped') => {
        if (mediaTriesRef.current >= RECONNECT_MAX_TRIES) { giveUpReconnect(); return; }
        reconnectCauseRef.current = cause;
        setReconnectCause(cause);
        const delay = Math.max(RECONNECT_BACKOFF_MS[Math.min(mediaTriesRef.current, RECONNECT_BACKOFF_MS.length - 1)], RECONNECT_SHOW_MS);
        mediaTriesRef.current += 1;
        reconnectingRef.current = true;
        clearReconnectTimers();
        setMediaError(null);
        setBuffering(false);
        reconnectTimers.current = [
            setTimeout(showInterruptedPopup, POPUP_GRACE_MS),
            setTimeout(() => { setBuffering(true); retryAll(); }, delay),
            setTimeout(() => { if (reconnectingRef.current) startReconnect(reconnectCauseRef.current); }, delay + RECONNECT_WATCHDOG_MS),
        ];
    };

    /* Playback resumed after a reconnect → "Back on track", then the overlay goes away. */
    const onRecovered = () => {
        if (!reconnectingRef.current) return;
        reconnectingRef.current = false;
        clearReconnectTimers();
        // "Back on track" only follows a popup that was shown; a recovery inside the grace period leaves no trace.
        setReconnectPhase(p => (p === null ? null : 'ok'));
        reconnectTimers.current = [setTimeout(() => setReconnectPhase(null), 1200)];
        // Refill the retry budget only after playback has really run. A resume that stalls again within
        // seconds must still count, or a slow stream restarts forever and the error card never shows.
        stableTimer.current = setTimeout(() => { stableTimer.current = null; mediaTriesRef.current = 0; }, STABLE_PLAY_MS);
    };

    /* A session that is retrying (server asleep, network) shows the same reconnect overlay; it closes when the session is back. */
    useEffect(() => {
        if (sessionRecovering) {
            reconnectingRef.current = true;
            clearReconnectTimers();
            reconnectTimers.current = [setTimeout(showInterruptedPopup, POPUP_GRACE_MS)];
        } else if (reconnectingRef.current && phase === 'ready') {
            reconnectingRef.current = false;
            clearReconnectTimers();
            setReconnectPhase(p => (p === null ? null : 'ok'));
            reconnectTimers.current = [setTimeout(() => setReconnectPhase(null), 1200)];
        } else if (reconnectingRef.current && phase === 'error') {
            reconnectingRef.current = false;
            clearReconnectTimers();
            setReconnectPhase(null);
        }
    }, [sessionRecovering, phase, clearReconnectTimers]);

    /* A new source has not started yet: its slow first load is a spinner until playback begins. The source's
       start time is the reference for its first-load deadline (CodeRabbit, PR 174: mount time is not a source start). */
    useEffect(() => {
        hasStartedRef.current = false;
        lastProgressRef.current = Date.now();
    }, [src]);

    /* Buffering that never ends is a dropped stream: reconnect instead of spinning forever. No timer runs before a
       source exists; session retries cover that period. */
    useEffect(() => {
        if (!buffering || !src) return;
        /* Reconnect only when no data has arrived for the whole limit. Data still arriving means a slow stream,
           so the check re-arms for the time left instead of interrupting the video. */
        const limit = hasStartedRef.current ? STALL_RECONNECT_MS : INITIAL_LOAD_MAX_MS;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const check = () => {
            if (!bufferingRef.current || reconnectingRef.current || mediaErrorRef.current) return;
            // A paused player is not stalled: it has not asked for data. Re-arm, so playback that starts later is covered.
            if (pausedByUserRef.current) { timer = setTimeout(check, limit); return; }
            const idle = Date.now() - lastProgressRef.current;
            if (idle < limit) { timer = setTimeout(check, limit - idle); return; }
            startReconnect('stall');
        };
        timer = setTimeout(check, limit);
        return () => { if (timer) clearTimeout(timer); };
        // Intentional: this timer restarts only when buffering or the source changes. startReconnect is recreated each
        // render; adding it here would restart the stall timer on every render (K-8, reviewed).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [buffering, src]);

    const onMediaError = async () => {
        const code = videoRef.current?.error?.code ?? 0;
        let serverMsg: string | null = null;
        let transient = false;
        if (src && (code === 4 || code === 2)) {
            try {
                const r = await fetch(src, { headers: { Range: 'bytes=0-1' } });
                if (!r.ok) {
                    if (r.status >= 500 || r.status === 408 || r.status === 429) {
                        transient = true;
                        serverMsg = `The server could not read this file from Telegram (HTTP ${r.status}). Your device is fine — try again in a moment.`;
                    }
                    else if (r.status === 404) serverMsg = 'This file is no longer available on the server. It may have been deleted from Telegram.';
                    else if (r.status === 401 || r.status === 403) serverMsg = 'The stream token expired or another screen took the slot. Try again.';
                    else if (r.status === 416) serverMsg = 'The server could not serve that part of the file. Try again.';
                    else serverMsg = `The server refused the stream (HTTP ${r.status}).`;
                }
            } catch { /* offline: a network drop (code 2) is recoverable */ }
        }
        if (!videoRef.current) return;
        saveRef.current(true);   // keep the position safe (server + local) before anything else happens

        const recoverable = serverMsg ? transient : code === 2;
        if (recoverable) {
            if (controlsLockedRef.current) unlockControls();
            startReconnect();
            return;
        }

        let msg: string;
        if (serverMsg) msg = serverMsg;
        else if (code === 4) msg = "This device can't decode this file's format.";
        else if (code === 3) msg = 'Playback failed while decoding. The file may be corrupted or use a codec this device can\'t handle.';
        else msg = 'Something went wrong while playing this file.';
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
        if (fastForwardActive || surfaceGestureRef.current?.fastActive) return;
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
        showLockHandle();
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

        if (t?.closest?.('[data-hp-volume-slider]')
            && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;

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
        if (phoneTapRef.current) clearTimeout(phoneTapRef.current.timer);
        phoneTapRef.current = null;
        toastTimers.current.forEach(t => clearTimeout(t));
        toastTimers.current.clear();
        if (indicatorFadeTimer.current) clearTimeout(indicatorFadeTimer.current);
        if (lockedNoticeTimer.current) clearTimeout(lockedNoticeTimer.current);
        if (lockHandleHideTimer.current) clearTimeout(lockHandleHideTimer.current);
        if (phoneSeekFeedbackTimer.current) clearTimeout(phoneSeekFeedbackTimer.current);
        reconnectTimers.current.forEach(timer => clearTimeout(timer));
        reconnectTimers.current = [];
        const surfaceGesture = surfaceGestureRef.current;
        if (surfaceGesture?.fastHoldTimer) clearTimeout(surfaceGesture.fastHoldTimer);
        if (surfaceGesture?.fastActive && videoRef.current) {
            videoRef.current.playbackRate = prefsRef.current.rate;
        }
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
        const gesture: SurfaceGesture = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startValue,
            stageHeight: rect.height,
            side,
            controlsVisible,
            claimed: false,
            fastHoldTimer: null,
            fastActive: false,
        };
        surfaceGestureRef.current = gesture;
        if (playing) {
            gesture.fastHoldTimer = setTimeout(() => {
                if (surfaceGestureRef.current !== gesture || gesture.claimed) return;
                gesture.fastHoldTimer = null;
                gesture.fastActive = true;
                video.playbackRate = PHONE_FAST_RATE;
                setFastForwardActive(true);
            }, PHONE_HOLD_FAST_MS);
        }
    };

    const finishSurfaceGesture = (pointerId: number, suppressClick: boolean) => {
        const gesture = surfaceGestureRef.current;
        if (!gesture || gesture.pointerId !== pointerId) return;
        surfaceGestureRef.current = null;
        if (gesture.fastHoldTimer) clearTimeout(gesture.fastHoldTimer);
        if (gesture.fastActive) {
            if (videoRef.current) videoRef.current.playbackRate = prefsRef.current.rate;
            setFastForwardActive(false);
            if (suppressClick) suppressSurfaceClickUntilRef.current = Date.now() + 300;
            return;
        }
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
        if ((Math.abs(deltaX) > 6 || Math.abs(deltaY) > 6) && gesture.fastHoldTimer) {
            clearTimeout(gesture.fastHoldTimer);
            gesture.fastHoldTimer = null;
        }
        if (gesture.fastActive) {
            e.preventDefault();
            return;
        }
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
        if (lockHandleHideTimer.current) {
            clearTimeout(lockHandleHideTimer.current);
            lockHandleHideTimer.current = null;
        }
        if (lockedNoticeTimer.current) {
            clearTimeout(lockedNoticeTimer.current);
            lockedNoticeTimer.current = null;
        }
        setLockedNoticeVisible(false);
        const handleRect = e.currentTarget.getBoundingClientRect();
        const stageRect = containerRef.current?.getBoundingClientRect();
        lockHandleGestureRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startCenterY: handleRect.top + handleRect.height / 2,
            midpointY: stageRect ? stageRect.top + stageRect.height / 2 : e.clientY,
            toggled: false,
        };
        setLockHandleDragging(true);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* older WebViews */ }
    };

    const onLockHandlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const gesture = lockHandleGestureRef.current;
        if (!gesture || gesture.pointerId !== e.pointerId) return;
        const deltaX = e.clientX - gesture.startX;
        const deltaY = e.clientY - gesture.startY;
        const classification = classifyLockGesture(deltaX, deltaY);
        const threshold = Math.max(0, gesture.midpointY - gesture.startCenterY);
        setLockHandleOffset(Math.max(0, Math.min(threshold, deltaY)));
        setLockHandleDragProgress(
            classification === 'drag' ? getLockedDragProgress(deltaY, threshold) : 0,
        );
        const reachedMidpoint = classification === 'drag' && shouldToggleLockedPlayback(deltaY, threshold);
        setLockHandleThresholdReached(reachedMidpoint);
        if (reachedMidpoint && !gesture.toggled) {
            gesture.toggled = true;
            const video = videoRef.current;
            if (video) {
                const action = getLockedPlaybackAction(playing);
                if (action === 'pause') pauseMedia();
                else playMedia();
                showLockedNotice(action === 'pause' ? 'paused' : 'playing');
            }
        }
        e.preventDefault();
    };

    const onLockHandlePointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
        const gesture = lockHandleGestureRef.current;
        if (!gesture || gesture.pointerId !== e.pointerId) return;
        const deltaX = e.clientX - gesture.startX;
        const deltaY = e.clientY - gesture.startY;
        const classification = classifyLockGesture(deltaX, deltaY);
        lockHandleGestureRef.current = null;
        setLockHandleDragging(false);
        setLockHandleOffset(0);
        setLockHandleDragProgress(0);
        setLockHandleThresholdReached(false);
        e.preventDefault();

        if (classification === 'tap') {
            unlockControls();
            return;
        }
        const threshold = Math.max(0, gesture.midpointY - gesture.startCenterY);
        if (classification === 'drag' && shouldToggleLockedPlayback(deltaY, threshold) && !gesture.toggled) {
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
        scheduleLockHandleHide();
    };

    const onLockHandleLostPointerCapture = (e: ReactPointerEvent<HTMLButtonElement>) => {
        onLockHandlePointerCancel(e);
    };

    /* ── Root pointer handlers ── */
    const isPhoneVideoSurface = (target: EventTarget | null) =>
        phonePlayer && target instanceof Element && !!target.closest('video');
    const onRootTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
        if (!isPhoneVideoSurface(e.target)) {
            if (phoneTapRef.current) clearTimeout(phoneTapRef.current.timer);
            phoneTapRef.current = null;
            if (controlsLockedRef.current) showLockHandle();
            else revealControls();
        }
    };
    const onRootMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
        if (isPhoneVideoSurface(e.target)) return;
        const now = performance.now();
        if (now - lastMoveRef.current < MOVE_THROTTLE_MS) return;
        lastMoveRef.current = now;
        revealControls();
    };
    const onRootClick = (e: ReactMouseEvent<HTMLDivElement>) => {
        if (!isPhoneVideoSurface(e.target)) {
            if (phoneTapRef.current) clearTimeout(phoneTapRef.current.timer);
            phoneTapRef.current = null;
            if (controlsLockedRef.current) showLockHandle();
            else revealControls();
        }
        const root = containerRef.current;
        if (root && root.dataset.hpInput === 'pointer') {
            // A mouse/touch click must not leave a focused control behind (no lingering highlight, Space keeps toggling playback).
            const btn = (e.target as HTMLElement).closest?.('button');
            if (btn && btn.closest('[data-hp-bar], [data-hp-top]')) root.focus({ preventScroll: true });
        }
    };
    const onVideoSurfaceClick = (e: ReactMouseEvent<HTMLVideoElement>) => {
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
            const rect = videoRef.current?.getBoundingClientRect();
            if (!rect || rect.width <= 0) return;
            const side = selectDragSide(e.clientX, rect.left, rect.width);
            const now = performance.now();
            const pending = phoneTapRef.current;
            if (pending) {
                clearTimeout(pending.timer);
                phoneTapRef.current = null;
                const direction = phoneDoubleTapDirection(
                    pending.side, pending.at, side, now, PHONE_DOUBLE_TAP_MS,
                );
                if (direction !== null) {
                    const total = seekByControl(direction);
                    const tapX = e.clientX - rect.left;
                    setPhoneSeekFeedback({ side, total, x: tapX, dist: side === 'right' ? rect.width - tapX : tapX });
                    if (phoneSeekFeedbackTimer.current) clearTimeout(phoneSeekFeedbackTimer.current);
                    phoneSeekFeedbackTimer.current = setTimeout(() => setPhoneSeekFeedback(null), 1000);
                    return;
                }
                if (controlsVisibleRef.current) hideControlsNow();
                else revealControls();
            }
            const timer = setTimeout(() => {
                if (phoneTapRef.current?.timer !== timer) return;
                phoneTapRef.current = null;
                if (controlsVisibleRef.current) hideControlsNow();
                else revealControls();
            }, PHONE_DOUBLE_TAP_MS);
            phoneTapRef.current = { side, at: now, timer };
            return;
        }
        togglePlay();
    };

    /* ── Derived ── */
    const volEff = prefs.muted ? 0 : prefs.volume;
    const VolIcon = prefs.muted || volEff === 0 ? MuteDesignIcon : VolumeDesignIcon;
    const lockedNoticeCopy = getLockNotice(lockedNoticeAction);
    const lockedPlaybackAction = getLockedPlaybackAction(playing);
    const lockHandleDragActive = lockHandleDragging && lockHandleDragProgress > 0;
    const AspectIcon = ASPECT_META[prefs.aspect].icon;
    const preparingStream = phase === 'starting' || (phase === 'ready' && !src);
    const errorMessage = mediaError ?? sessionError;
    const playerDevice = playerKind === 'tv' ? 'tv' : phonePlayer ? 'phone' : 'laptop';
    // The popup follows the grace-timed reconnect phase only; a session retry no longer shows it at once.
    const shownReconnectPhase = reconnectPhase;
    const playerLoading = !errorMessage && !finished
        && !shownReconnectPhase
        && (preparingStream || (videoMounted && buffering && phase === 'ready'));
    const defaultAudioTrack = serverAudio.find(track => track.default) ?? serverAudio[0];
    const audioLabel = serverAudio.length > 1
        ? defaultAudioTrack?.label || defaultAudioTrack?.language || `Track ${(defaultAudioTrack?.index ?? 0) + 1}`
        : serverAudio.length === 1 ? 'Single track' : 'Unknown';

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
        { k: 'Picture size', v: ASPECT_META[prefs.aspect].label },
        { k: 'Device', v: deviceLabel },
        { k: 'Stream', v: mode === 'signed' ? 'Signed (per-file, per-device)' : 'Legacy' },
    ], [container, details.mime_type, details.file_size, details.width, details.height,
        currentQuality, audioLabel, readBufferedAhead, prefs.rate, prefs.aspect, deviceLabel, mode]);

    const showCtl = effectiveShow;
    const phoneWebkitFullscreen = !fsSupported && webkitFullscreenSupported && isPhonePlayer();

    useEffect(() => {
        const v = videoRef.current;
        if (!v || !pipAvailable) return;
        const on = () => setPipActive(true);
        const off = () => setPipActive(false);
        v.addEventListener('enterpictureinpicture', on);
        v.addEventListener('leavepictureinpicture', off);
        return () => {
            v.removeEventListener('enterpictureinpicture', on);
            v.removeEventListener('leavepictureinpicture', off);
        };
    }, [pipAvailable, videoMounted]);

    useLayoutEffect(() => {
        const el = stageRef.current;
        if (!el) return;
        const measure = () => setStageBox({ w: el.clientWidth, h: el.clientHeight });
        measure();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', measure);
            return () => window.removeEventListener('resize', measure);
        }
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    const pipVisible = !phonePlayer || (pipAvailable && isLandscape);
    const pipOn = phonePlayer ? pipActive : inlinePip;
    const aspectValue = prefs.aspect === 'original' ? (naturalRatio ?? 16 / 9) : ASPECT_RATIO[prefs.aspect];
    /* Exact frame: the largest box with the chosen ratio that fits the stage, centred; the video fills it (no crop, no bars inside). */
    const videoFrameStyle: CSSProperties = (() => {
        if (!aspectValue || isMinimized || stageBox.w <= 0 || stageBox.h <= 0) {
            return { width: '100%', height: '100%', objectFit: aspectValue ? 'contain' : 'cover' };
        }
        const w = Math.min(stageBox.w, stageBox.h * aspectValue);
        const h = w / aspectValue;
        return { width: `${Math.floor(w)}px`, height: `${Math.floor(h)}px`, objectFit: 'fill' };
    })();

    /* U3.2.5.2: the picture decodes but no audio does. After 3 s of playing picture with 0 audio bytes the
       player says so. Only for files that have an audio track, and only where the browser reports decoded bytes. */
    useEffect(() => {
        setSilentAudio(false);
        const v = videoRef.current as (HTMLVideoElement & {
            webkitAudioDecodedByteCount?: number;
            webkitVideoDecodedByteCount?: number;
        }) | null;
        if (!v || !playing || serverAudio.length === 0 || typeof v.webkitAudioDecodedByteCount !== 'number') return;
        let silentMs = 0;
        let last = performance.now();
        const timer = window.setInterval(() => {
            const now = performance.now();
            const dt = now - last;
            last = now;
            if ((v.webkitAudioDecodedByteCount ?? 0) > 0) { silentMs = 0; setSilentAudio(false); return; }
            if (v.paused || (v.webkitVideoDecodedByteCount ?? 0) === 0) return;
            silentMs += dt;
            if (silentMs >= 3000) setSilentAudio(true);
        }, 500);
        return () => window.clearInterval(timer);
    }, [playing, videoMounted, src, serverAudio.length]);

    /* U3.2.4.2: lift the caption exactly above the measured bottom bar while the controls show. The bar's
       height differs per device and per layout, so it is measured, not assumed. */
    useEffect(() => {
        const cap = captionRef.current;
        const panel = ctlWrapRef.current?.querySelector<HTMLElement>('.hp-bottom-panel');
        if (!cap || !panel) return;
        const apply = () => cap.style.setProperty('--hp-bar', `${panel.offsetHeight}px`);
        apply();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(apply);
        observer.observe(panel);
        return () => observer.disconnect();
    }, [captionText, phase, dialogOpen, finished, controlsLocked, shownReconnectPhase, videoMounted, showCtl]);

    /* ═══════════════════════════════ Render ═══════════════════════════════ */

    return (
        <div
            ref={containerRef}
            data-hp-root
            data-hp-paused={playing ? '0' : '1'}
            data-hp-device={playerDevice}
            data-hp-pip={inlinePip && !isMinimized ? '1' : undefined}
            role="region"
            aria-label={`Playing ${file.file_name}`}
            tabIndex={-1}
            className={`fixed z-[100] font-sans outline-none ${
                isMinimized
                    ? 'inset-x-0 bottom-0 border-t border-[var(--rule)] bg-[var(--paper)] shadow-[0_-12px_40px_rgba(0,0,0,0.6)]'
                    : inlinePip ? '' : 'inset-0 bg-[var(--paper)]'
            }`}
            style={isMinimized
                ? { height: 'calc(5rem + env(safe-area-inset-bottom))', paddingBottom: 'env(safe-area-inset-bottom)' }
                : inlinePip ? PIP_BOX_STYLE : { cursor: playing && !controlsVisible ? 'none' : 'default' }}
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
            {inlinePip && !isMinimized && (
                <button type="button" autoFocus aria-label="Exit picture-in-picture" title="Exit picture-in-picture"
                    onClick={() => setInlinePip(false)} className="hp-pip-exit hp-focus">
                    <MinimizeDesignIcon aria-hidden={true} />
                </button>
            )}

            {/* The stage stays mounted while minimized (collapsed to 1px) so the <video> keeps playing in the mini bar. */}
            <div
                ref={stageRef}
                className={isMinimized
                    ? 'pointer-events-none absolute left-0 top-0 h-px w-px overflow-hidden opacity-0'
                    : 'absolute inset-0 flex items-center justify-center'}
                aria-hidden={isMinimized || undefined}
            >
                {videoMounted && (
                    <video
                        key={remuxActive ? `remux-${file.id}` : (src ?? `video-${file.id}`)}
                        ref={videoRef}
                        src={remuxActive ? undefined : (src ?? undefined)}
                        className="h-full w-full"
                        style={{
                            ...videoFrameStyle,
                            filter: `brightness(${0.2 + (0.8 * prefs.brightness)})`,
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
                            pausedByUserRef.current = false;
                            setPlaying(true);
                            setFinished(false);
                            revealControls();
                        }}
                        onPause={() => {
                            if (programmaticPauseRef.current) programmaticPauseRef.current = false;
                            else pausedByUserRef.current = true;
                            setPlaying(false);
                            revealControls();
                            saveProgress();
                        }}
                        onTimeUpdate={onTimeUpdate}
                        onProgress={() => { lastProgressRef.current = Date.now(); syncBars(); }}
                        onLoadedMetadata={onLoadedMetadata}
                        onDurationChange={() => {
                            const v = videoRef.current;
                            if (v && Number.isFinite(v.duration) && v.duration > 0) {
                                setDuration(v.duration); durationRef.current = v.duration; syncBars();
                            }
                        }}
                        onWaiting={startBuf}
                        onStalled={startBuf}
                        onSeeking={onMediaSeeking}
                        onSeeked={() => { endBuf(); saveRef.current(true); }}
                        onPlaying={() => {
                            hasStartedRef.current = true;
                            lastProgressRef.current = Date.now();
                            endBuf();
                            setPlaying(true);
                            revealControls();
                            onRecovered();
                        }}
                        onCanPlay={endBuf}
                        onError={() => {
                            // While the remux engine owns the element, its errors take the same fallback as other remux failures.
                            if (remuxActiveRef.current) { onRemuxError(new RemuxError('APPEND', undefined, 'media element error')); return; }
                            void onMediaError();
                        }}
                        onEnded={onEnded}
                        onVolumeChange={onVolumeChange}
                        onRateChange={onRateChange}
                    >
                        {subs.map(s => (
                            <track
                                key={s.id}
                                kind="subtitles"
                                src={subtitleSource?.id === s.id ? subtitleSource.url : undefined}
                                srcLang={s.lang}
                                label={s.label || s.lang}
                                onLoad={applySubtitleMode}
                            />
                        ))}
                    </video>
                )}

                {gestureIndicator && !controlsLocked && !isMinimized && (
                    <GestureIndicator {...gestureIndicator} />
                )}
                {phoneSeekFeedback && phonePlayer && !isMinimized && (
                    <div
                        key={`${phoneSeekFeedback.side}-${phoneSeekFeedback.total}`}
                        className={`hp-phone-seek ${phoneSeekFeedback.side}`}
                        aria-hidden="true"
                        style={{
                            '--hp-seek-x': `${phoneSeekFeedback.x}px`,
                            '--hp-seek-travel': `${Math.min(phoneSeekFeedback.dist, 64)}px`,
                        } as CSSProperties}
                    >
                        {[0, 1].map(index => (
                            <span key={index} className="hp-phone-fly" style={{ animationDelay: `${index * 90}ms` }}>
                                {phoneSeekFeedback.side === 'left' ? <Rewind /> : <FastForward />}
                            </span>
                        ))}
                    </div>
                )}
                {shownReconnectPhase && !isMinimized && (
                    <div className="hp-reconnect" role="status" aria-live="polite" data-phase={shownReconnectPhase}>
                        <div className="hp-reconnect-stage" aria-hidden="true">
                            <span className="hp-reconnect-ring" />
                            {shownReconnectPhase === 'restoring' && <span className="hp-reconnect-arc" />}
                            {shownReconnectPhase === 'interrupted' && <AlertTriangle className="hp-reconnect-icon hp-reconnect-error" />}
                            {shownReconnectPhase === 'ok' && <Check className="hp-reconnect-icon hp-reconnect-ok" />}
                        </div>
                        <p className="hp-reconnect-title">
                            {shownReconnectPhase === 'interrupted' ? 'Playback interrupted' : shownReconnectPhase === 'restoring' ? 'Reconnecting' : 'Back on track'}
                        </p>
                        <p className="hp-reconnect-sub">
                            {shownReconnectPhase === 'interrupted'
                                ? (reconnectCause === 'stall' ? 'The stream stopped responding. Reconnecting automatically.' : 'The stream session dropped. Reconnecting…')
                                : shownReconnectPhase === 'restoring' ? 'Restoring your session' : 'Playback is resuming…'}
                        </p>
                        {shownReconnectPhase === 'restoring' && <div className="hp-reconnect-progress"><i /></div>}
                    </div>
                )}
                {fastForwardActive && phonePlayer && !isMinimized && (
                    <div className="hp-fast-indicator" role="status" aria-live="polite">
                        <FastForward aria-hidden="true" />
                        <span>2×</span>
                    </div>
                )}
                {controlsLocked && !isMinimized && (
                    <div
                        key={lockFxKey}
                        aria-hidden="true"
                        onAnimationEnd={() => setLockFxOn(false)}
                        className={`hp-lockfx pointer-events-none ${lockFxOn && !lockHandleDragging ? 'hp-lockfx-on' : ''} ${lockHandleDragging ? 'hp-lockfx-drag' : ''}`}
                        style={lockHandleDragging ? {
                            opacity: Math.min(1, lockHandleOffset / 120),
                            transform: `translate(-50%, calc(-50% + ${Math.min(lockHandleOffset, 260) * 0.5}px))`,
                        } : undefined}
                    >
                        <span className="hp-lockfx-chev"><ChevronDown className="h-5 w-5" aria-hidden="true" /></span>
                        <span className="hp-lockfx-icon">
                            {lockedPlaybackAction === 'pause'
                                ? <Pause className="h-5 w-5" aria-hidden="true" />
                                : <Play className="h-5 w-5" aria-hidden="true" />}
                        </span>
                    </div>
                )}
                <span className="sr-only" role="status" aria-live="polite">{lockedNoticeVisible ? lockedNoticeCopy.title : ''}</span>
                {controlsLocked && !isMinimized && (
                    <div
                        aria-hidden={!lockHandleVisible}
                        className={`pointer-events-none absolute left-1/2 top-[calc(var(--hp-b)*.5)] z-50 flex -translate-x-1/2 flex-col items-center gap-1 transition-opacity duration-300 ${!lockHandleVisible ? 'hp-lock-off' : ''} ${lockHandleDragging ? 'transition-none' : 'transition-transform duration-150 ease-out'}`}
                        style={{ transform: `translate3d(-50%, ${lockHandleOffset}px, 0)` }}
                    >
                        <span
                            aria-hidden="true"
                            className="hp-lock-track pointer-events-none absolute left-1/2 top-full z-0 w-1 -translate-x-1/2 rounded-full bg-[var(--ink)]/10"
                            style={{
                                opacity: lockHandleDragging ? 0.25 + lockHandleDragProgress * 0.65 : 0.2,
                                transform: `translateX(-50%) scaleY(${Math.max(lockHandleDragProgress, 0.12)})`,
                                transformOrigin: 'top center',
                            }}
                        />
                        <button
                            ref={lockHandleRef}
                            type="button"
                            data-hp-lock-handle
                            tabIndex={lockHandleVisible ? 0 : -1}
                            aria-label="Unlock controls"
                            aria-pressed="true"
                            aria-describedby="hp-lock-unlock-hint hp-lock-playback-description"
                            onClick={(e) => { if (e.detail === 0) unlockControls(); }}
                            onPointerDown={onLockHandlePointerDown}
                            onPointerMove={onLockHandlePointerMove}
                            onPointerUp={onLockHandlePointerUp}
                            onPointerCancel={onLockHandlePointerCancel}
                            onLostPointerCapture={onLockHandleLostPointerCapture}
                            className={`hp-focus hp-lock-handle pointer-events-auto relative z-10 flex h-[calc(var(--hp-b)*1.25)] w-[calc(var(--hp-b)*1.25)] items-center justify-center rounded-full border border-[var(--ink)]/20 bg-[var(--glass)] text-[var(--ink)] shadow-lg ${lockHandleThresholdReached ? 'hp-lock-drag-confirm' : ''} ${lockHandleDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                            style={{ touchAction: 'none' }}
                        >
                            <Lock className="h-5 w-5" aria-hidden="true" />
                        </button>
                        <ChevronDown
                            aria-hidden="true"
                            className={`hp-lock-arrow-cue h-5 w-5 text-[var(--ink)]/75 ${lockHandleDragActive ? 'opacity-0' : ''}`}
                        />
                        <span id="hp-lock-unlock-hint" className="sr-only">
                            Tap the lock handle to unlock controls. Keyboard activation also unlocks controls.
                        </span>
                        <span id="hp-lock-playback-description" className="sr-only">
                            {lockedPlaybackAction === 'pause'
                                ? 'Drag the handle down to the centre of the screen to pause playback while controls remain locked.'
                                : 'Drag the handle down to the centre of the screen to resume playback while controls remain locked.'}
                        </span>
                    </div>
                )}

                {videoMounted && !isVideo && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                        <div
                            className="absolute inset-0"
                            style={{
                                background:
                                    'radial-gradient(60% 50% at 30% 20%, rgba(var(--accent-rgb),0.16), transparent 70%),' +
                                    'radial-gradient(50% 40% at 75% 75%, rgba(var(--accent-2-rgb),0.10), transparent 70%)',
                            }}
                        />
                        <div className="hp-scale-in relative flex flex-col items-center px-8 text-center">
                            <div className="mb-6 flex h-52 w-52 items-center justify-center overflow-hidden rounded-3xl border border-[var(--accent)]/25 bg-[var(--paper)] shadow-[0_25px_70px_-20px_rgba(var(--accent-rgb),0.45)] sm:h-64 sm:w-64">
                                {thumbSrc
                                    ? <img src={thumbSrc} alt="" className="h-full w-full object-cover" />
                                    : <Music className="h-20 w-20 text-[var(--accent)]" />}
                            </div>
                            <p className="max-w-xl truncate text-xl font-bold text-[var(--ink)] sm:text-2xl">{file.file_name}</p>
                            <p className="mt-1 font-mono text-sm font-semibold text-[var(--accent-2)]">
                                <TimeText store={secStore} /> / {fmtTime(duration)}
                            </p>
                        </div>
                    </div>
                )}

                {playerLoading && (
                    <div
                        className="hp-buffer-layer"
                        role="status"
                        aria-label={preparingStream ? 'Preparing stream' : 'Buffering'}
                    >
                        <span className="sr-only">{preparingStream ? 'Preparing stream' : 'Buffering'}</span>
                        <span className="hp-buffer-disc" aria-hidden="true">
                            <span className="hp-buffer-track" />
                            <span className="hp-buffer-ring" />
                        </span>
                    </div>
                )}

                {!controlsLocked && <SeekFlash store={flashStore} />}

                {finished && !errorMessage && (
                    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-[var(--paper)]/55 p-6">
                        <div className="hp-scale-in w-full max-w-sm rounded-2xl border border-[var(--rule)] bg-[var(--paper)] p-6 text-center shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]">
                            <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/15">
                                <Check className="h-7 w-7 text-[var(--accent)]" />
                            </span>
                            <h2 className="text-lg font-bold text-[var(--ink)]">Finished</h2>
                            <p className="mb-5 mt-1 text-sm text-[var(--muted)]">Marked as watched — it won't linger in Continue Watching.</p>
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
                        className="hp-fade-up absolute bottom-32 left-[3.5%] z-40 flex items-center gap-3 rounded-xl border border-[var(--accent)]/35 bg-[var(--paper)]/95 px-4 py-2.5 shadow-xl"
                    >
                        <RotateCcw className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                        <span className="text-sm font-semibold text-[var(--ink)]">
                            Resumed from <span className="font-mono text-[var(--accent-2)]">{fmtTime(resumePointRef.current ?? 0)}</span>
                        </span>
                        <button
                            type="button" ref={resumeBtnRef}
                            onClick={() => { seekTo(0); setResumeToast(false); playMedia(); }}
                            className="hp-focus rounded-lg border border-[var(--rule-2)] bg-[var(--rule)] px-3 py-1.5 text-xs font-bold text-[var(--accent-2)] transition-[border-color] duration-150 hover:border-[var(--accent)]/60"
                        >
                            Start over
                        </button>
                    </div>
                )}

                {silentAudio && (
                    <div className="hp-audio-note" role="status" data-hp-audio-note="1">
                        Audio can't play in this browser for this file.
                    </div>
                )}

                {prefs.subtitleLang !== 'off' && captionText !== '' && (
                    <div ref={captionRef} className="hp-caption" data-hp-caption="1" data-lift={showCtl ? '1' : '0'}>
                        {captionText}
                    </div>
                )}

                {/* Controls overlay. Click-through by design (see PLAYER_CSS [data-hp-wrap]): only real buttons and
                    sliders capture the pointer; other taps reach the device-specific <video> surface handler. */}
                {videoMounted && phase === 'ready' && !dialogOpen && !finished && !controlsLocked && !shownReconnectPhase && (
                    <div
                        ref={ctlWrapRef}
                        data-hp-controls data-hp-wrap data-on={showCtl ? '1' : '0'}
                        className={`absolute inset-0 z-30 transition-opacity duration-300 ${showCtl ? 'opacity-100' : 'opacity-0'}`}
                    >
                        <div
                            ref={topRef} data-hp-top
                            className="hp-top-bar"
                            style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
                        >
                            <div className="flex min-w-0 items-center gap-3">
                                <IconBtn label="Back to library" refEl={backBtnRef} onClick={closePlayer} icon={BackDesignIcon} />
                                <div className="min-w-0">
                                    <h1 className="hp-top-title truncate text-[var(--ink)]">{file.file_name}</h1>
                                    <p className="hp-top-meta truncate">
                                        {playerDevice === 'tv'
                                            ? `Family library · ${container}${currentQuality === 1080 ? ' · 1080p' : ` · ${currentQuality}p`}`
                                            : `${currentQuality === 1080 ? '1080p' : `${currentQuality}p`} · ${container}`}
                                    </p>
                                </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                                <IconBtn label="File info" refEl={infoBtnRef} onClick={openInfo} icon={InfoDesignIcon} />
                                {phonePlayer && (
                                    <IconBtn label="Lock controls" onClick={lockControls} icon={Lock} />
                                )}
                                <IconBtn
                                    label="Settings" refEl={settingsBtnRef} onClick={openSettings}
                                    active={settingsOpen && settingsView === 'settings'} icon={SettingsDesignIcon}
                                />
                            </div>
                        </div>

                        <div
                            ref={bottomControlsRef}
                            className="hp-bottom-panel"
                        >
                            <Scrubber
                                duration={duration} secStore={secStore}
                                fillRef={fillRef} bufRef={bufRef} thumbRef={thumbRef} scrubberRef={scrubberRef}
                                onSeek={seekTo} onDragState={onScrubDrag}
                            />
                            <div ref={barRef} data-hp-bar className="hp-bottom-row">
                                <div className="hp-bottom-actions hp-bottom-primary">
                                    <IconBtn
                                        label={playing ? 'Pause' : 'Play'} refEl={playBtnRef} onClick={togglePlay}
                                        icon={playing ? PauseDesignIcon : PlayDesignIcon} className="hp-play-button hp-bottom-play hp-glass-button"
                                    />
                                    {!phonePlayer && (
                                        <>
                                            <IconBtn label="Back 10 seconds" onClick={() => {}} holdAction={seekBack10} icon={RewindDesignIcon} seekDirection={-1} className="hp-glass-button" />
                                            <IconBtn label="Forward 10 seconds" onClick={() => {}} holdAction={seekFwd10} icon={FastForwardDesignIcon} seekDirection={1} className="hp-glass-button" />
                                            <div className="hp-volume-group group relative">
                                                <IconBtn
                                                    label={prefs.muted ? 'Unmute' : 'Mute'} onClick={toggleMute}
                                                    active={prefs.muted} icon={VolIcon} className="hp-mute-button"
                                                />
                                                {!IS_TV && (
                                                    <span
                                                        role="slider"
                                                        aria-label="Volume"
                                                        aria-valuetext={`${Math.round(volEff * 100)}%`}
                                                        aria-valuemin={0}
                                                        aria-valuemax={100}
                                                        aria-valuenow={Math.round(volEff * 100)}
                                                        tabIndex={0}
                                                        className="hp-focus hp-volume-slider hp-laptop-volume"
                                                        onPointerDown={(event) => {
                                                            event.currentTarget.setPointerCapture(event.pointerId);
                                                            const rect = event.currentTarget.querySelector('.hp-htrack')?.getBoundingClientRect();
                                                            if (rect) setVolumeFromSlider(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
                                                        }}
                                                        onPointerMove={(event) => {
                                                            if (event.buttons !== 1) return;
                                                            const rect = event.currentTarget.querySelector('.hp-htrack')?.getBoundingClientRect();
                                                            if (rect) setVolumeFromSlider(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
                                                        }}
                                                    >
                                                        <span className="hp-htrack">
                                                        <i className="hp-hfill" style={{ width: `${Math.round(volEff * 100)}px` }} />
                                                        <b className="hp-hknob" style={{ left: `${6 + Math.round(volEff * 100)}px` }} />
                                                        </span>
                                                        <b className="hp-hnum">{Math.round(volEff * 100)}</b>
                                                    </span>
                                                )}
                                            </div>
                                            <span className="hp-time-wide">
                                                <TimeText store={secStore} /> <em>/ {fmtTime(duration)}</em>
                                            </span>
                                        </>
                                    )}
                                    {phonePlayer && (
                                        <>
                                            <span className="hp-time-portrait">
                                                <TimeText store={secStore} /> <em>/ {fmtTime(duration)}</em>
                                            </span>
                                            <span className="hp-time-landscape">
                                                <TimeText store={secStore} /> <em>/ {fmtTime(duration)}</em>
                                            </span>
                                        </>
                                    )}
                                    <span className="hp-bottom-spacer flex-1" />
                                </div>
                                <div className="hp-bottom-actions hp-bottom-secondary">
                                    {!phonePlayer && (
                                        <button
                                            type="button" aria-label={`Playback speed ${prefs.rate}×`} title="Change playback speed"
                                            onClick={() => stepRate(1)} className={`hp-focus hp-speed-chip ${prefs.rate !== 1 ? 'hp-speed-chip-selected' : ''}`}
                                        >{prefs.rate}×</button>
                                    )}
                                    <IconBtn
                                        label={prefs.subtitleLang === 'off' ? 'Turn subtitles on' : 'Turn subtitles off'}
                                        onClick={toggleSubtitle} active={prefs.subtitleLang !== 'off'} icon={SubtitleDesignIcon}
                                        className="hp-glass-button hp-subtitle-button"
                                    />
                                    {phonePlayer && (
                                        <IconBtn
                                            label={prefs.muted ? 'Unmute' : 'Mute'} onClick={toggleMute}
                                            active={prefs.muted} icon={VolIcon} className="hp-glass-button hp-mute-button"
                                        />
                                    )}
                                    <IconBtn
                                        label={`Picture size: ${ASPECT_META[prefs.aspect].label} — click to change`}
                                        refEl={cropBtnRef} onClick={cycleAspect} active={prefs.aspect !== 'fill'} icon={AspectIcon}
                                        className="hp-glass-button hp-picture-button"
                                    />
                                    {pipVisible && (
                                        <IconBtn
                                            label={pipOn ? 'Exit picture-in-picture' : 'Picture-in-picture'}
                                            onClick={togglePip} active={pipOn} icon={PipDesignIcon}
                                            className="hp-glass-button hp-pip-button"
                                        />
                                    )}
                                    {(fsSupported || phoneWebkitFullscreen) && (
                                        <IconBtn
                                            label={isFullscreen || isWebkitFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                                            onClick={toggleFullscreen}
                                            icon={isFullscreen || isWebkitFullscreen ? MinimizeDesignIcon : FullscreenDesignIcon}
                                            className="hp-glass-button hp-fullscreen-button"
                                        />
                                    )}
                                </div>
                            </div>
                        </div>
                        {videoMounted && !buffering && (
                            <div className="hp-center-controls">
                                {!phonePlayer && (
                                    <IconBtn
                                        label="Back 10 seconds"                                                                                 onClick={() => {}} holdAction={seekBack10} icon={RewindDesignIcon}
                                        seekDirection={-1} className="hp-center-seek hp-glass-button"
                                    />
                                )}
                                <IconBtn
                                    label={playing ? 'Pause' : 'Play'} onClick={togglePlay}
                                    icon={playing ? PauseDesignIcon : PlayDesignIcon}
                                    className="hp-center-play hp-play-button hp-glass-button"
                                    iconClass="drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]"
                                />
                                {!phonePlayer && (
                                    <IconBtn
                                        label="Forward 10 seconds"                                                                                 onClick={() => {}} holdAction={seekFwd10} icon={FastForwardDesignIcon}
                                        seekDirection={1} className="hp-center-seek hp-glass-button"
                                    />
                                )}
                            </div>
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
                                    <IconBtn
                                        label="Increase brightness" refEl={brightnessPlusRef}
                                        onClick={() => adjustBrightness(1)} holdAction={() => adjustBrightness(1)}
                                        icon={PlusDesignIcon} className="hp-focus hp-side-button"
                                    />
                                    <IconBtn
                                        label="Decrease brightness" refEl={brightnessMinusRef}
                                        onClick={() => adjustBrightness(-1)} holdAction={() => adjustBrightness(-1)}
                                        icon={MinusDesignIcon} className="hp-focus hp-side-button"
                                    />
                                </div>
                                <div
                                    ref={volumeClusterRef}
                                    data-hp-side-cluster="volume"
                                    role="group"
                                    aria-label="Volume controls"
                                    className="absolute right-[3.5%] top-1/2 z-40 flex -translate-y-1/2 flex-col gap-2"
                                >
                                    <IconBtn
                                        label="Increase volume" refEl={volumePlusRef}
                                        onClick={() => adjustVolume(1)} holdAction={() => adjustVolume(1)}
                                        icon={PlusDesignIcon} className="hp-focus hp-side-button"
                                    />
                                    <IconBtn
                                        label="Decrease volume" refEl={volumeMinusRef}
                                        onClick={() => adjustVolume(-1)} holdAction={() => adjustVolume(-1)}
                                        icon={MinusDesignIcon} className="hp-focus hp-side-button"
                                    />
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
                        view={settingsView}
                        device={playerDevice}
                        serverAudio={serverAudio}
                        onAudio={chooseAudio}
                        audioBroken={remuxBroken}
                        audioSwitchAvailable={audioSwitchAvailable}
                        subs={subs}
                        onSubtitle={chooseSubtitle}
                        onAspectChange={chooseAspect}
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

            <div className="pointer-events-none absolute left-1/2 top-[22%] z-[140] flex -translate-x-1/2 flex-col items-center gap-2" role="status" aria-live="polite">
                {!controlsLocked && toasts.map(t => (
                    <div
                        key={t.id}
                        className={`hp-fade-up rounded-xl border px-4 py-2 text-sm font-semibold shadow-xl ${
                            t.kind === 'success' ? 'border-[var(--accent)]/50 bg-[var(--paper)]/95 text-white'
                                : t.kind === 'error' ? 'border-[var(--danger)]/50 bg-[var(--paper)]/95 text-[var(--danger)]'
                                    : 'border-[var(--accent-2)]/40 bg-[var(--paper)]/95 text-white'
                        }`}
                    >
                        {t.msg}
                    </div>
                ))}
            </div>
        </div>
    );
}

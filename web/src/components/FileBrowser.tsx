/**
 * Hearth — FileBrowser (Home)  ·  TV-first private library
 * ─────────────────────────────────────────────────────────────────────────────
 * UI/UX polish pass: refined cards, badges, header (with role pill), sections,
 * empty / loading states. Data, hooks, and navigation logic are unchanged.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  } from "lucide-react";
import {
  TelegramFile,
  useFiles,
  useFileCounts,
  useDeleteFiles,
  describeDeleteFailures,
  api,
  type BotInfoWire,
  type LibrarySort,
} from "../lib/api";
import { hasMorePages, mergeUniqueById } from "../lib/paging";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { useThumbnail } from "../lib/useThumbnail";
import { useAppStore, useRole } from "../lib/store";
import { prewarmPlayback } from "./MediaPlayer";
import { HomeHeader } from "./home/HomeHeader";
import { HomeFooter } from "./home/HomeFooter";
import { moveFocus } from "./home/navigation";
import { useDesignPage } from "../lib/designPage";
import { THUMBS_PREF_EVENT, useThumbsPref } from "../lib/homePrefs";
import { artScene } from "./home/cardArt";
import Toasts from "./Toasts";
import { ConnectionError } from "./ConnectionError";
import "./home/homeLayout.css";
import "./home/homeBackground.css";
import DeleteConfirmModal from "./DeleteConfirmModal";
import { CornerLoader } from "./loaders/CornerLoader";

/* ═══════════════════════════ Types & constants ═══════════════════════════ */

type HubFile = TelegramFile & {
  mime_type?: string | null;
  completed?: boolean;
  file_size?: number;
  width?: number | null;
  height?: number | null;
  created_at?: string;
  updated_at?: string;
};
type MutableRef<T> = { current: T | null };

const VIDEO_EXTS = [
  "MP4",
  "MKV",
  "WEBM",
  "MOV",
  "AVI",
  "M4V",
  "TS",
  "WMV",
  "FLV",
  "3GP",
];

  "hb-focus inline-flex items-center justify-center gap-2 rounded-xl border border-[#2b3a38] bg-[#1a2524] px-5 py-3 " +
  "text-sm font-semibold text-[#e8f1ef] transition-all duration-150 hover:border-[#2dd4bf]/60 hover:bg-[#22302e] active:scale-[0.98] " +
  "min-[1600px]:px-7 min-[1600px]:py-4 min-[1600px]:text-lg";
const HB_CSS = `
[data-hb-root]{-webkit-tap-highlight-color:transparent;}
[data-hb-root] .hb-focus:focus{outline:4px solid #5eead4;outline-offset:3px;border-radius:14px;}
[data-hb-root] .hb-card{will-change:transform;}
[data-hb-root] .hb-card:focus{outline:none;transform:scale(1.06);z-index:6;border-color:rgba(94,234,212,.9);
  box-shadow:0 0 0 4px #5eead4,0 22px 48px -14px rgba(20,184,166,.5);}
.hb-clamp2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.hb-scroll{scrollbar-width:thin;scrollbar-color:var(--scrollbar-thumb,#25364d) var(--scrollbar-track,#080e18);}
.hb-scroll::-webkit-scrollbar{width:10px;}
.hb-scroll::-webkit-scrollbar-track{background:var(--scrollbar-track,#080e18);border-radius:8px;}
.hb-scroll::-webkit-scrollbar-thumb{background:var(--scrollbar-thumb,#25364d);border-radius:8px;border:2px solid var(--scrollbar-track,#080e18);}
.hb-scroll::-webkit-scrollbar-thumb:hover{background:var(--scrollbar-hover,#344b68);}
.hb-scroll::-webkit-scrollbar-corner{background:var(--scrollbar-track,#080e18);}
.hb-scroll-x{scrollbar-width:thin;scrollbar-color:var(--scrollbar-thumb,#25364d) var(--scrollbar-track,#080e18);}
.hb-scroll-x::-webkit-scrollbar{height:8px;}
.hb-scroll-x::-webkit-scrollbar-track{background:var(--scrollbar-track,#080e18);border-radius:8px;}
.hb-scroll-x::-webkit-scrollbar-thumb{background:var(--scrollbar-thumb,#25364d);border-radius:8px;}
.hb-scroll-x::-webkit-scrollbar-thumb:hover{background:var(--scrollbar-hover,#344b68);}
@keyframes hbFadeUp{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes hbScaleIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
@keyframes hbSlideIn{from{opacity:0;transform:translateX(24px)}to{opacity:1;transform:none}}
@keyframes hbDrift{0%{transform:translate3d(-3%,-2%,0) scale(1)}50%{transform:translate3d(3%,2%,0) scale(1.06)}100%{transform:translate3d(-3%,-2%,0) scale(1)}}
@keyframes hbEmber{0%,100%{opacity:.75}50%{opacity:1}}
.hb-fade-up{animation:hbFadeUp .2s ease-out both}
.hb-scale-in{animation:hbScaleIn .16s ease-out both}
.hb-slide-in{animation:hbSlideIn .2s ease-out both}
.hb-drift{animation:hbDrift 60s ease-in-out infinite}
.hb-ember{animation:hbEmber 3.2s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.hb-fade-up,.hb-scale-in,.hb-slide-in,.hb-drift,.hb-ember{animation:none}}
`;

/* ═══════════════════════════════ Utilities ═══════════════════════════════ */

const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));
const containerOf = (f: HubFile) => {
  const m = /\.([a-z0-9]{2,4})$/i.exec(f.file_name || "");
  if (m) return m[1].toUpperCase();
  const mime = f.mime_type ?? "";
  if (mime.includes("matroska")) return "MKV";
  if (mime.startsWith("video/")) return mime.slice(6).toUpperCase();
  if (mime.startsWith("audio/")) return mime.slice(6).toUpperCase();
  return "FILE";
};
const isVideoFile = (f: HubFile) =>
  f.file_type === "video" ||
  (f.mime_type ?? "").startsWith("video/") ||
  VIDEO_EXTS.includes(containerOf(f));
const isAudioFile = (f: HubFile) =>
  f.file_type === "audio" || (f.mime_type ?? "").startsWith("audio/");
const isPlayable = (f: HubFile) => isVideoFile(f) || isAudioFile(f);
const isWatched = (f: HubFile) => {
  const pos = f.last_pos ?? 0,
    dur = f.duration ?? 0;
  return !!f.completed || (dur > 0 && pos >= dur * 0.95);
};
/**
 * Chip rule applied on the page as well as on the server (same rules as the backend's watch filter).
 * If the server already filtered, every row matches and nothing changes. If an older server ignored the
 * chip, this keeps the list honest for the rows that are loaded; "Load more" still fetches the rest.
 */
const matchesWatch = (f: HubFile, filter: FilterKey) => {
  if (filter === "all") return true;
  const watched = isWatched(f);
  if (filter === "watched") return watched;
  const started = (f.last_pos ?? 0) > 0;
  if (filter === "in_progress") return !watched && started;
  return !watched && !started;
};


function getDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/Tizen/i.test(ua)) return "Samsung TV";
  if (/Web0S|webOS/i.test(ua)) return "LG TV";
  if (/Android.*TV|AFT|BRAVIA|SMART-TV/i.test(ua)) return "TV";
  if (/iPhone|Android.*Mobile/i.test(ua)) return "Phone";
  if (/iPad|Tablet/i.test(ua)) return "Tablet";
  return "Computer";
}
void getDeviceLabel;

let botCache: string | null = null;
let botPromise: Promise<string> | null = null;
function fetchBotUsername(): Promise<string> {
  if (botCache !== null) return Promise.resolve(botCache);
  if (!botPromise) {
    botPromise = api
      .get<BotInfoWire>("/auth/bot/info")
      .then(({ data }) => {
        botCache = (data?.username ?? "").replace(/^@/, "");
        return botCache;
      })
      .catch(() => {
        botCache = "";
        return botCache;
      });
  }
  return botPromise;
}

/* U2.4.1: the sort is applied by the server, so the order holds across pages (the old client sort only
   reordered the loaded files). The cycle order and labels are the owner's list. */
export type SortKey = LibrarySort;
export type FilterKey = "all" | "in_progress" | "unwatched" | "watched";
export const SORT_LABEL: Record<SortKey, string> = {
  newest: "Newest",
  oldest: "Oldest",
  title: "Title A to Z",
  recent: "Recently watched",
};
const SORT_KEYS: SortKey[] = ["newest", "oldest", "title", "recent"];
/* Orders that can be applied to the loaded files on the client (used until the server echoes the sort). */
const CLIENT_SORT_KEYS: SortKey[] = ["newest", "oldest", "title"];
const CLIENT_SORTS: Record<Exclude<SortKey, "recent">, (a: HubFile, b: HubFile) => number> = {
  newest: (a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "") || b.id - a.id,
  oldest: (a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id - b.id,
  title: (a, b) => (a.file_name ?? "").localeCompare(b.file_name ?? "", undefined, { sensitivity: "base" }) || a.id - b.id,
};


/* ═══════════════════════════════ UI atoms ═══════════════════════════════ */

function SharedDefs() {
  return (
    <svg className="absolute h-0 w-0" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="hb-logo-teal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2dd4bf" />
          <stop offset="1" stopColor="#0d9488" />
        </linearGradient>
        <radialGradient id="hb-logo-ember" cx="0.5" cy="0.3" r="0.9">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="0.55" stopColor="#f59e0b" />
          <stop offset="1" stopColor="#e11d48" />
        </radialGradient>
      </defs>
    </svg>
  );
}



/* ═══════════════════════════════ Video card ═══════════════════════════════ */

/** Design card label while a video is part-watched: "N min left" or "Nh Nm left". */
function leftLabel(file: HubFile): string {
  const pos = file.last_pos ?? 0;
  const mins = Math.max(1, Math.round(Math.max(0, (file.duration ?? 0) - pos) / 60));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m left` : `${mins} min left`;
}

interface VideoCardProps {
  file: HubFile;
  manage: boolean;
  canManage: boolean;
  onPlay: (f: HubFile) => void;
  onDelete: (f: HubFile) => void;
}

function VideoCard({
  file,
  manage,
  canManage,
  onPlay,
  onDelete,
  multi = false,
  selected = false,
  onToggleSelect,
}: VideoCardProps & { multi?: boolean; selected?: boolean; onToggleSelect?: (id: number) => void }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const longFired = useRef(false);
  const [thumbsOn] = useThumbsPref();
  const thumb = useThumbnail(file.id, thumbsOn ? file.thumbnail_url : null);
  const [failedThumb, setFailedThumb] = useState<string | null>(null);
  const hasThumb = thumbsOn && Boolean(thumb) && failedThumb !== thumb;

  const playable = isPlayable(file);
  const watched = isWatched(file);
  const pos = file.last_pos ?? 0,
    dur = file.duration ?? 0;
  const pct = dur > 0 ? clamp(pos / dur, 0, 1) : 0;
  const progressPct = watched ? 100 : Math.round(pct * 100);
  const progressLabel = watched ? "Watched" : pos > 0 ? leftLabel(file) : "Not started";

  const focusDelete = () => {
    cardRef.current
      ?.querySelector<HTMLButtonElement>("[data-hb-delete]")
      ?.focus();
  };
  const activate = () => {
    if (manage && canManage) {
      // several-select toggles the card; otherwise the first press focuses its Delete button
      if (multi && onToggleSelect) onToggleSelect(file.id);
      else focusDelete();
    } else onPlay(file);
  };

  const warm = () => {
    if (playable && !manage) prewarmPlayback(file);
  };

  const startPress = (x?: number, y?: number) => {
    longFired.current = false;
    pressOrigin.current = x === undefined || y === undefined ? null : { x, y };
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      longFired.current = true;
      cardRef.current?.focus();
      onDelete(file);
    }, 550);
  };
  const endPress = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressOrigin.current = null;
  };
  useEffect(() => () => endPress(), []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (e.repeat) return;
    startPress();
  };
  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    const wasLong = longFired.current;
    endPress();
    if (!wasLong) activate();
    longFired.current = false;
  };
  const onClick = () => {
    if (longFired.current) {
      longFired.current = false;
      return;
    }
    activate();
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      (e.target instanceof Element && e.target.closest("button"))
    ) {
      return;
    }
    warm();
    startPress(e.clientX, e.clientY);
  };

  // design: fmtBytes(), minutesLeft(), qualityOf()
  const designSize = file.file_size ? (file.file_size >= 1e9 ? `${(file.file_size / 1e9).toFixed(1)} GB` : `${Math.round(file.file_size / 1e6)} MB`) : "";
  const height = file.height ?? 0;
  const fileFormat = (file.file_name.includes(".") ? file.file_name.split(".").pop() ?? "" : "").toUpperCase();
  // Unknown height (0) shows no badge; any known height under 720 is SD, as in the design.
  const designQuality = !height ? "" : height >= 2160 ? "4K" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : "SD";
  // design: data-art 1 to 12 picks the gradient and the scene (artSvg). Ids 1 to 12 map to 1 to 12.
  const artN = ((Number(file.id) || 1) - 1) % 12 + 1;
  // design: fmtDur(). m:ss, or h:mm:ss from one hour
  const designDur = (() => {
    const total = Math.max(0, Math.floor(file.duration || 0));
    const hh = Math.floor(total / 3600);
    const mm = Math.floor((total % 3600) / 60);
    const ss = total % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${mm}:${pad(ss)}`;
  })();
  return (
    <div
      ref={cardRef}
      data-hb-focus
      data-hb-id={file.id}
      role="button"
      tabIndex={0}
      aria-label={manage && canManage ? `Manage ${file.file_name} — press OK to focus Delete` : `Play ${file.file_name}`}
      className="card"
      data-selected={selected}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onFocus={warm}
      onMouseEnter={warm}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        const origin = pressOrigin.current;
        if (origin && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 12) {
          endPress();
        }
      }}
      onPointerUp={endPress}
      onPointerLeave={endPress}
      onPointerCancel={endPress}
      onContextMenu={(e) => {
        e.preventDefault();
        cardRef.current?.focus();
        onDelete(file);
      }}
    >
      <div className="art" data-art={artN} data-has-thumb={hasThumb}>
        {!hasThumb ? <svg viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true" dangerouslySetInnerHTML={{ __html: artScene(artN) }} /> : null}
        {hasThumb ? <img className="thumb-img" src={thumb ?? undefined} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailedThumb(thumb)} /> : null}
        {designQuality ? <span className="quality">{designQuality}</span> : null}
        {file.duration ? <span className="duration">{designDur}</span> : null}
        <div className="play-overlay" aria-hidden="true">
          <span className="play-orb">
            <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
          </span>
        </div>
      </div>
      <span className="card-select" aria-hidden="true">
        {selected ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>
        ) : null}
      </span>
      {manage && canManage && (
        <button
          type="button"
          className="card-delete"
          data-hb-delete
          data-hb-focus
          aria-label={`Delete ${file.file_name}`}
          title="Delete video"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(file);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" /></svg>
        </button>
      )}
      <div className="card-body">
        <h2 className="card-title">{file.file_name}</h2>
        {!playable ? <p className="left">not playable in browser</p> : null}
        <div className="card-meta">
          {designSize ? <span>{designSize}</span> : null}
          {fileFormat ? <span className="format">{fileFormat}</span> : null}
          {watched ? (
            <span className="watched-tag">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
              Watched
            </span>
          ) : null}
        </div>
        <div className="progress-wrap">
          <div className="progress-row">
            <span className="progress-label">{progressLabel}</span>
            <span className="progress-pct">{`${progressPct}%`}</span>
          </div>
          <div
            className={`progress${watched ? " is-complete" : ""}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
            aria-label={`${file.file_name} progress`}
          >
            <span style={{ width: `${progressPct}%` }} />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════ Add sheet ═══════════════════════════ */

function AddSheet({
  sheetRef,
  bot,
  onClose,
  onCopied,
}: {
  sheetRef: MutableRef<HTMLElement>;
  bot: string;
  onClose: () => void;
  onCopied: () => void;
}) {
  // design: openAddSheet(). The design's .scrim.mini holds a section.dialog; the note names the bot.
  const handle = bot ? `@${bot}` : "your bot";
  const copyBot = () => {
    if (!bot) return;
    navigator.clipboard?.writeText(handle).then(onCopied, () => undefined);
  };
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <div className="scrim mini open" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <section ref={sheetRef} className="dialog" role="dialog" aria-modal="true" aria-labelledby="addTitle" tabIndex={-1}>
          <div className="sheet-head">
            <h2 id="addTitle">Add videos</h2>
            <button type="button" className="icon-btn" aria-label="Close add videos" onClick={onClose}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
            </button>
          </div>
          <p className="sheet-desc">{`Forward a video to ${handle} on Telegram to add it to your library.`}</p>
          <div className="sheet-section">Your Telegram bot</div>
          <div className="bot-row">
            <code>{handle}</code>
            <button type="button" className="btn" onClick={copyBot} disabled={!bot}>Copy</button>
          </div>
          <p className="sheet-desc">Keep the bot private.</p>
        </section>
      </div>
    </div>
  );
}

/* ═══════════════════════════ States ═══════════════════════════ */

function SkeletonGrid() {
  // Match the page-head, tools and card-grid geometry so data arrival does not move the layout.
  return (
    <div className="hb-body home-skeleton" role="status" aria-label="Loading your library">
      <section className="page-head" aria-hidden="true">
        <div>
          <div className="eyebrow skeleton-eyebrow"><span className="skel" /></div>
          <div className="skeleton-title skel" />
          <p className="page-subtitle skeleton-subtitle" aria-hidden="true">
            <span className="skel skeleton-subtitle-bar" />
          </p>
        </div>
        <div className="head-actions">
          <div className="page-count">
            <span className="skel skeleton-count" />
            <span>·</span>
            <span className="skel skeleton-library" />
          </div>
          <div className="btn skeleton-sort"><span className="skel" /></div>
        </div>
      </section>

      <section className="tools" aria-hidden="true">
        <div className="search skeleton-search">
          <div className="skel skeleton-search-field" />
        </div>
        <div className="chips skeleton-chips">
          <span className="chip skel skeleton-chip" />
          <span className="chip skel skeleton-chip" />
          <span className="chip skel skeleton-chip" />
          <span className="chip skel skeleton-chip" />
        </div>
      </section>

      <section className="block" aria-hidden="true">
        <div className="grid skeleton">
          {/* U2.2.1: ten placeholders (two rows at the widest grid); homeLayout.css hides the ones a breakpoint does not show. */}
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="card skeleton-card">
              <div className="art skel" />
              <div className="skeleton-lines">
                <div className="skel" />
                <div className="skel" />
                <div className="skel" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function EmptyState({ bot, isAdmin }: { bot: string; isAdmin: boolean }) {
  // design: panel("Your library is empty", ...). Admins are told how to add a video; guests are not.
  const body = isAdmin
    ? `Forward any video file to @${bot || "your bot"} on Telegram. It will appear here automatically.`
    : "Ask the family to add a video.";
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <div className="state on">
        <h2>Your library is empty</h2>
        <p>{body}</p>
      </div>
    </div>
  );
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <ConnectionError
        variant="inline"
        title="Couldn't reach your library"
        message="Check your connection or wait briefly if Hearth is restarting."
        onRetry={onRetry}
      />
    </div>
  );
}

/* ═══════════════════════════════ FileBrowser (Home) ═══════════════════════════════ */

export default function FileBrowser({ onSignOut }: { onSignOut: () => void }) {
  const {
    setPreviewFile,
    addToast,
    openDeleteConfirm,
  } = useAppStore();
  const role = useRole();

  /* ── Data (flat library, sorted newest first) ── */
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  /* Filter loaded files immediately; the short debounce only limits server lookups for unloaded pages. */
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const debouncedQuery = useDebouncedValue(query.trim(), 80);
  /* Any change of search text starts again at page 1 (page and text change together). */
  const changeQuery = useCallback((value: string) => {
    setQuery(value);
    setPage(1);
    setListBusy(true);
  }, []);
  const [filter, setFilter] = useState<FilterKey>("all");
  /* A chip change starts again at page 1 (the server filters, W2.1.4). */
  const changeFilter = useCallback((next: FilterKey) => {
    setFilter(next);
    setPage(1);
    setListBusy(true);
  }, []);
  /* U2.4.1: the server sorts. The control is shown only once a response echoes the sort (the server has it). */
  const [sort, setSort] = useState<SortKey>("newest");
  /* U2.4.2: keyset cursor for each page, taken from the previous page's next_cursor. Page 2 needs page 1's cursor, etc.
     A missing entry falls back to offset paging (that is how sort=recent pages). */
  const [cursorByPage, setCursorByPage] = useState<Record<number, string>>({});

  /* True from a search or filter change until its result arrives. */
  const [listBusy, setListBusy] = useState(false);
  /* Server total from the last response. Kept in state, because react-query can
     drop `data` while the next page loads. null until the first response. */
  const [total, setTotal] = useState<number | null>(null);
  const [allFiles, setAllFiles] = useState<HubFile[]>([]);
  /* Load more ends when every file the server counted is loaded (audit C1). */
  const hasMore = hasMorePages(allFiles.length, total);
  const {
    data: filesList,
    isLoading: filesLoading,
    isFetching: filesFetching,
    isError: filesError,
    isPlaceholderData: filesPlaceholder,
    refetch: refetchFiles,
  } = useFiles(
    null,
    undefined,
    debouncedQuery || undefined,
    page,
    24,
    true,
    filter,
    sort,
    cursorByPage[page] ?? null,
  );
  const { data: countsData } = useFileCounts();
  /* The sort control appears only when the server echoes the sort, so an older backend never shows a sort it ignores. */
  const sortSupported = typeof filesList?.sort === "string";
  /* Before the backend with sort is deployed, the sort is applied to the files already loaded (as before U2.4).
     "Recently watched" needs the server, so it is offered only when the server echoes the sort. */
  const sortChoices: SortKey[] = sortSupported ? SORT_KEYS : CLIENT_SORT_KEYS;
  const changeSort = useCallback(() => {
    setSort((cur) => {
      const at = sortChoices.indexOf(cur);
      return sortChoices[(at + 1) % sortChoices.length];
    });
    setCursorByPage({});
    setPage(1);
    setListBusy(true);
  }, [sortChoices]);

  /* Page 1 is a fresh list (a new search, filter or refresh): it replaces what is shown. Later pages are
     merged onto it. Placeholder data (the previous query while a new one loads) is not shown again. */
  useEffect(() => {
    if (!filesList || filesPlaceholder) return;
    setAllFiles((prev) =>
      mergeUniqueById(page === 1 ? [] : prev, filesList.files as HubFile[]),
    );
    setTotal(filesList.total);
    setListBusy(false);
  }, [filesList, filesPlaceholder, page]);

  /* Remember where the next page starts (U2.4.2). Only current, non-placeholder data is trusted. */
  useEffect(() => {
    if (!filesList || filesPlaceholder || !filesList.next_cursor) return;
    const next = filesList.next_cursor;
    setCursorByPage((m) => (m[page + 1] === next ? m : { ...m, [page + 1]: next }));
  }, [filesList, filesPlaceholder, page]);

  useEffect(() => {
    if (filesError) setListBusy(false);
  }, [filesError]);

  const [bot, setBot] = useState<string>("");
  const [multi, setMulti] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const batchDelete = useDeleteFiles();
  const [manage, setManage] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const manageFocusCard = useRef<HTMLElement | null>(null);
  const lastFocusedCard = useRef<HTMLElement | null>(null);

  const canManage = role === "admin";
  useDesignPage();
  const refreshing = filesFetching;
  /* True only while the user's own refresh runs (W5.4.1), so paging and search do not show the corner loader. */
  const [userRefresh, setUserRefresh] = useState(false);
  const [thumbnailsLoading, setThumbnailsLoading] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    const showThumbnailTransition = () => {
      setThumbnailsLoading(true);
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        setThumbnailsLoading(false);
      }, 700);
    };
    window.addEventListener(THUMBS_PREF_EVENT, showThumbnailTransition);
    return () => {
      window.removeEventListener(THUMBS_PREF_EVENT, showThumbnailTransition);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  /* Server order, as received (U2.4.1). */
  const videos = allFiles;

  const totalCount = filesList?.total ?? videos.length;
  const searchableVideos = useMemo(
    () => videos.map((file) => ({ file, normalizedName: file.file_name.toLocaleLowerCase() })),
    [videos],
  );
  const visibleVideos = useMemo(() => {
    const shown = searchableVideos
      .filter(({ normalizedName }) => normalizedName.includes(normalizedQuery))
      .map(({ file }) => file)
      .filter((file) => matchesWatch(file, filter));
    // Server-sorted lists keep the server order. Without the echo, sort the loaded files here.
    if (sortSupported || sort === "recent") return shown;
    return [...shown].sort(CLIENT_SORTS[sort]);
  }, [normalizedQuery, searchableVideos, filter, sort, sortSupported]);
  const initialLoading = filesLoading && allFiles.length === 0;
  // The library is empty only when nothing is stored at all: a search or a filter with no matches shows
  // the design's "No videos match" / "Nothing matches this filter" panel instead.
  const isEmpty = !initialLoading && !filesError && videos.length === 0 && !query.trim() && filter === "all";

  useEffect(() => {
    let live = true;
    void fetchBotUsername().then((b) => {
      if (live) setBot(b);
    });
    return () => {
      live = false;
    };
  }, []);

  const refresh = useCallback(() => {
    setUserRefresh(true);
    void refetchFiles().finally(() => setUserRefresh(false));
  }, [refetchFiles]);

  const play = useCallback(
    (f: HubFile) => {
      if (!isPlayable(f)) {
        addToast("Only videos and audio can play in the browser", "info");
        return;
      }
      setPreviewFile(f);
    },
    [addToast, setPreviewFile],
  );

  const askDelete = useCallback((f: HubFile) => {
    if (!canManage) {
      addToast("Only the family account can delete videos.", "warning");
      return;
    }
    setAddOpen(false);
    openDeleteConfirm(f);
  }, [addToast, canManage, openDeleteConfirm]);

  const toggleSelect = useCallback((id: number) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const selectedFiles = useMemo(() => visibleVideos.filter((f) => selected.has(f.id)), [visibleVideos, selected]);
  const batchInFlight = useRef(false);
  const removeDeletedFromLibrary = useCallback((ids: number[]) => {
    const gone = new Set(ids);
    if (gone.size === 0) return;
    setAllFiles((files) => files.filter((file) => !gone.has(file.id)));
    setTotal((t) => (t === null ? t : Math.max(0, t - gone.size)));
  }, []);
  /* Keep failed items selected and the confirmation open so they can be retried in place. */
  const confirmBatchDelete = async (): Promise<boolean> => {
    // U2.5.4: a second press before the first request returns must not send a second delete or a second toast.
    if (batchInFlight.current) return false;
    const ids = [...selected];
    batchInFlight.current = true;
    setBatchError(null);
    let res;
    try {
      res = await batchDelete.mutateAsync(ids);
    } finally {
      batchInFlight.current = false;
    }
    // B-3 (U2.5.1): the list keeps every loaded page, and a refetch only replaces the current one. Drop the
    // deleted files from all loaded pages here, and count them off the total.
    removeDeletedFromLibrary(res.deleted);
    const failed = new Set([...res.failed_telegram, ...res.failed_db]);
    setSelected(new Set(ids.filter((id) => failed.has(id))));

    if (failed.size > 0) {
      setBatchError(describeDeleteFailures(res, new Map(allFiles.map((f) => [f.id, f.file_name]))));
      return false;
    }

    setBatchOpen(false);
    const removed = res.deleted.length;
    const word = removed === 1 ? "video" : "videos";
    addToast(`${removed} ${word} deleted from your library and Telegram.`, "success");
    return true;
  };

  // arrow keys move focus card to card (E3.5.1). Dialogs handle their own keys; text fields keep
  // left and right for the caret.
  useEffect(() => {
    const onArrow = (e: KeyboardEvent) => {
      if (!e.key.startsWith("Arrow")) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const root = rootRef.current;
      const active = document.activeElement;
      if (!root || (active && active !== document.body && !root.contains(active))) return;
      const typing = (e.target as HTMLElement | null)?.tagName === "INPUT";
      if (typing && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
      e.preventDefault();
      moveFocus(e.key, root);
    };
    window.addEventListener("keydown", onArrow);
    return () => window.removeEventListener("keydown", onArrow);
  }, []);

  // the Add sheet closes on Escape, as the other dialogs do
  useEffect(() => {
    if (!addOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAddOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addOpen]);

  const enterManage = useCallback(() => {
    if (!canManage) return;
    const activeElement = document.activeElement as HTMLElement | null;
    const activeCard = activeElement?.closest("[data-hb-id]");
    manageFocusCard.current =
      (activeCard instanceof HTMLElement ? activeCard : null) ??
      lastFocusedCard.current ??
      rootRef.current?.querySelector<HTMLElement>("[data-hb-id]") ??
      null;
    setManage(true);
    setMulti(true);
    /* W5.8.1: the design's toast when Manage turns on. */
    addToast("Manage videos is on · Select cards to delete.");
    requestAnimationFrame(() => {
      const target =
        manageFocusCard.current?.querySelector<HTMLButtonElement>(
          "[data-hb-delete]",
        );
      (target ?? rootRef.current?.querySelector<HTMLElement>("[data-hb-id]"))
        ?.focus();
    });
  }, [canManage, addToast]);

  const exitManage = useCallback(() => {
    setManage(false);
    setMulti(false);
    setSelected(new Set());
    setBatchOpen(false);
    addToast("Manage videos is off.");
    requestAnimationFrame(() => {
      const origin = manageFocusCard.current?.isConnected
        ? manageFocusCard.current
        : null;
      (origin ?? rootRef.current?.querySelector<HTMLElement>("[data-hb-id]"))
        ?.focus();
    });
  }, [addToast]);

  /* While Manage is on, a press on a card selects it; a press anywhere else turns Manage off. The
     manage controls (header menu, manage bar), dialogs and toasts are not "elsewhere". */
  useEffect(() => {
    if (!manage) return;
    const onPress = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          ".grid .card, .managebar, .manage-wrap, [role='dialog'], [role='alertdialog'], .ht-in, .ht-out",
        )
      )
        return;
      exitManage();
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  }, [manage, exitManage]);

  useEffect(() => {
    if (!manage || !canManage) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const back =
        event.key === "Escape" ||
        event.key === "Backspace" ||
        event.key === "BrowserBack" ||
        event.keyCode === 461 ||
        event.keyCode === 10009;
      if (!back) return;
      event.preventDefault();
      event.stopPropagation();
      exitManage();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [canManage, exitManage, manage]);

  useEffect(() => {
    const onMenuKey = (event: KeyboardEvent) => {
      if (
        document.querySelector('[role="dialog"], [role="alertdialog"]') ||
        !(
          event.key === "ContextMenu" ||
          event.key === "Menu" ||
          event.key === "Tools" ||
          event.keyCode === 93
        )
      ) {
        return;
      }
      const card = (document.activeElement as HTMLElement | null)?.closest(
        "[data-hb-id]",
      );
      const id = Number(card?.getAttribute("data-hb-id"));
      const file = allFiles.find((entry) => entry.id === id);
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      (card as HTMLElement | null)?.focus();
      askDelete(file);
    };
    window.addEventListener("keydown", onMenuKey, true);
    return () => window.removeEventListener("keydown", onMenuKey, true);
  }, [allFiles, askDelete]);

  useEffect(() => {
    const onFileDeleted = (event: Event) => {
      const fileId = (
        event as CustomEvent<{ fileId?: number }>
      ).detail?.fileId;
      if (typeof fileId !== "number") return;
      setAllFiles((files) => files.filter((file) => file.id !== fileId));
      setTotal((t) => (t === null ? t : Math.max(0, t - 1)));
    };
    window.addEventListener("hearth:file-deleted", onFileDeleted);
    return () => window.removeEventListener("hearth:file-deleted", onFileDeleted);
  }, []);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || initialLoading) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !filesFetching) setPage((p) => p + 1);
      },
      { root: scrollRef.current, rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, initialLoading, filesFetching]);

  return (
    <div
      ref={rootRef}
      data-hb-root
      onFocusCapture={(event) => {
        const card = (event.target as HTMLElement).closest("[data-hb-id]");
        if (card instanceof HTMLElement) lastFocusedCard.current = card;
      }}
      className="hb-home hb-page"
    >
      <style>{HB_CSS}</style>
      <SharedDefs />

      {/* Background (design `.bg`): the static image for each theme, see home/homeBackground.css (U2.1.1, U2.1.2). */}
      <div className="bg" aria-hidden="true" />

      {/* Fixed header (E3.1): the design's header, see components/home/HomeHeader.tsx */}
      <HomeHeader
        isAdmin={canManage}
        manage={manage}
        refreshing={refreshing}
        onManage={() => (manage ? exitManage() : enterManage())}
        onRefresh={refresh}
        onAdd={() => setAddOpen(true)}
        onSignOut={onSignOut}
      />

      {/* W5.4.1: the corner loader for the user's own refresh. Never blocks the page. */}
      <CornerLoader
        active={!initialLoading && (((userRefresh || listBusy) && filesFetching) || thumbnailsLoading)}
        barOnly={listBusy && !userRefresh}
        messages={["Refreshing your library", "Checking for new videos", "Almost there"]}
      />

      <main
        ref={scrollRef}
        className="hb-scroll"
      >
        {initialLoading ? (
          <SkeletonGrid />
        ) : filesError && videos.length === 0 ? (
          <ErrorState onRetry={refresh} />
        ) : isEmpty ? (
          <EmptyState bot={bot} isAdmin={canManage} />
        ) : (
          // hb-body fills the scroll area so the footer sits at the bottom of short pages, as in the design.
          <>
            <div className="hb-body">
            <section className="page-head" aria-labelledby="pageTitle">
              <div>
                <div className="eyebrow">Your library</div>
                <h1 id="pageTitle" tabIndex={-1}>All videos</h1>
                <p className="page-subtitle">Everything in one place, ready when you are.</p>
              </div>
              <div className="head-actions">
                <div className="page-count">
                  <strong>{totalCount ? `${totalCount} ${totalCount === 1 ? "video" : "videos"}` : ""}</strong>
                  <span>·</span>
                  <span>in library</span>
                </div>
                <button type="button" className="btn" aria-label="Sort order" onClick={changeSort}>{`Sort: ${SORT_LABEL[sort]}`}</button>
              </div>
            </section>

            <section className="tools" aria-label="Library tools">
              <label className="search">
                <span className="sr">Search videos by name</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <input type="search" placeholder="Search your library" autoComplete="off" value={query} onChange={(e) => changeQuery(e.target.value)} />
                {query ? (
                  <button type="button" className="clear" aria-label="Clear search" onClick={() => changeQuery("")}>
                    <svg viewBox="0 0 24 24" width={17} height={17} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                ) : null}
              </label>
              <div className="chips" role="group" aria-label="Filter videos">
                {(
                  [
                    ["all", "All", countsData?.all],
                    ["in_progress", "In progress", countsData?.in_progress],
                    ["unwatched", "Unwatched", countsData?.unwatched],
                    ["watched", "Watched", countsData?.watched],
                  ] as const
                ).map(([key, label, n]) => (
                  <button key={key} type="button" className="chip" aria-pressed={filter === key ? "true" : "false"} onClick={() => changeFilter(key)}>
                    {label} <span className="n">{n ?? ""}</span>
                  </button>
                ))}
              </div>
            </section>

            {canManage && manage && (
              <section className="managebar on" role="region" aria-label="Manage videos" aria-live="polite">
                <span className="managebar-copy">{selected.size ? `${selected.size} selected` : "Select videos to delete."}</span>
                <div className="managebar-actions">
                  <button type="button" className="btn" onClick={() => setSelected(new Set(visibleVideos.map((f) => f.id)))}>Select all</button>
                  <button type="button" className="btn danger" disabled={selected.size === 0} onClick={() => {
                    setBatchError(null);
                    setBatchOpen(true);
                  }}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" /></svg>
                    {selected.size ? `Delete selected (${selected.size})` : "Delete selected"}
                  </button>
                  <button type="button" className="btn quiet" onClick={exitManage}>Done</button>
                </div>
              </section>
            )}

              <section className="block" aria-label="All videos">
              <div
                className={`grid${manage ? " managing" : ""}${listBusy && filesPlaceholder ? " is-refreshing" : ""}`}
                id="allGrid"
              >
                {visibleVideos.map((f) => (
                  <VideoCard
                    key={f.id}
                    file={f}
                    manage={manage}
                    canManage={canManage}
                    multi={multi}
                    selected={selected.has(f.id)}
                    onToggleSelect={toggleSelect}
                    onPlay={play}
                    onDelete={askDelete}
                  />
                ))}
              </div>
              {visibleVideos.length === 0 && !listBusy ? (
                <div className="state on">
                  <h2>{query.trim() ? `No videos match "${query.trim()}".` : "Nothing matches this filter."}</h2>
                  <p>Try another search or filter.</p>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        changeQuery("");
                        changeFilter("all");
                      }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              ) : null}
              {hasMore && videos.length > 0 ? (
                <div className="more-wrap">
                  <button
                    type="button"
                    className="btn"
                    disabled={filesFetching}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Load more
                  </button>
                </div>
              ) : null}
            </section>
            </div>
            <HomeFooter />
          </>
        )}
      </main>

      {batchOpen && (
        <DeleteConfirmModal
          type="multiple"
          count={selectedFiles.length}
          busy={batchDelete.isPending}
          onConfirm={confirmBatchDelete}
          error={batchError}
          onClose={() => {
            setBatchOpen(false);
            setBatchError(null);
          }}
        />
      )}

      {addOpen && (
        <AddSheet
          sheetRef={sheetRef}
          bot={bot}
          onClose={() => setAddOpen(false)}
          onCopied={() => addToast("Bot name copied.", "success")}
        />
      )}

      <Toasts />
    </div>
  );
}
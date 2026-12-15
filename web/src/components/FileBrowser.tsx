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
  Trash2,
} from "lucide-react";
import {
  TelegramFile,
  useFiles,
  useContinueWatching,
  useDeleteFiles,
  logout,
  api,
} from "../lib/api";
import { hasMorePages, mergeUniqueById } from "../lib/paging";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { useAppStore, useRole } from "../lib/store";
import { prewarmPlayback } from "./MediaPlayer";
import { HomeHeader } from "./home/HomeHeader";
import { MoreMenu } from "./home/MoreMenu";
import { HomeFooter } from "./home/HomeFooter";
import { moveFocus } from "./home/navigation";
import { useDesignPage } from "../lib/designPage";
import { useThumbsPref } from "../lib/homePrefs";
import { CARD_ART } from "./home/cardArt";
import Toasts from "./Toasts";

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
.hb-scroll{scrollbar-width:thin;scrollbar-color:#115e59 #0e1514;}
.hb-scroll::-webkit-scrollbar{width:10px;}
.hb-scroll::-webkit-scrollbar-track{background:#0e1514;border-radius:8px;}
.hb-scroll::-webkit-scrollbar-thumb{background:#115e59;border-radius:8px;border:2px solid #0e1514;}
.hb-scroll::-webkit-scrollbar-thumb:hover{background:#14b8a6;}
.hb-scroll-x{scrollbar-width:thin;scrollbar-color:#115e59 #0e1514;}
.hb-scroll-x::-webkit-scrollbar{height:8px;}
.hb-scroll-x::-webkit-scrollbar-track{background:#0e1514;border-radius:8px;}
.hb-scroll-x::-webkit-scrollbar-thumb{background:#115e59;border-radius:8px;}
.hb-scroll-x::-webkit-scrollbar-thumb:hover{background:#14b8a6;}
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

const resolveApiUrl = (path: string): string => {
  if (/^https?:\/\//i.test(path)) return path;
  const base = api.defaults.baseURL ?? "/api";
  const origin = /^https?:\/\//i.test(base)
    ? new URL(base).origin
    : window.location.origin;
  return new URL(path, origin).href;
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
      .get("/auth/bot/info")
      .then(({ data }) => {
        const d = data as {
          bot_username?: string;
          username?: string;
          bot?: { username?: string };
        };
        botCache = (
          d?.bot_username ??
          d?.username ??
          d?.bot?.username ??
          ""
        ).replace(/^@/, "");
        return botCache;
      })
      .catch(() => {
        botCache = "";
        return botCache;
      });
  }
  return botPromise;
}

const thumbCache = new Map<number, string>();
const thumbOrder: number[] = [];
export type SortKey = "newest" | "oldest" | "longest" | "name";
export type FilterKey = "all" | "unwatched" | "watched";
export const SORT_LABEL: Record<SortKey, string> = { newest: "Newest", oldest: "Oldest", longest: "Longest", name: "A to Z" };
const SORT_KEYS: SortKey[] = ["newest", "oldest", "longest", "name"];
const SORTS: Record<SortKey, (a: HubFile, b: HubFile) => number> = {
  newest: (a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "") || b.id - a.id,
  oldest: (a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id - b.id,
  longest: (a, b) => (b.duration ?? 0) - (a.duration ?? 0) || b.id - a.id,
  name: (a, b) => (a.file_name ?? "").localeCompare(b.file_name ?? "", undefined, { sensitivity: "base" }),
};

function useThumbnail(fileId: number, url?: string | null): string | null {
  const [src, setSrc] = useState<string | null>(
    () => thumbCache.get(fileId) ?? null,
  );
  useEffect(() => {
    let live = true;
    const cached = thumbCache.get(fileId);
    if (cached) {
      setSrc(cached);
      return;
    }
    if (!url) {
      setSrc(null);
      return;
    }
    api
      .get(resolveApiUrl(url), { responseType: "blob" })
      .then(({ data }) => {
        if (!live) return;
        const u = URL.createObjectURL(data as Blob);
        thumbCache.set(fileId, u);
        thumbOrder.push(fileId);
        if (thumbOrder.length > 48) {
          const old = thumbOrder.shift();
          if (old !== undefined) {
            const ou = thumbCache.get(old);
            if (ou) URL.revokeObjectURL(ou);
            thumbCache.delete(old);
          }
        }
        setSrc(u);
      })
      .catch(() => {
        if (live) setSrc(null);
      });
    return () => {
      live = false;
    };
  }, [fileId, url]);
  return src;
}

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

interface VideoCardProps {
  file: HubFile;
  variant: "grid" | "resume";
  manage: boolean;
  canManage: boolean;
  onPlay: (f: HubFile) => void;
  onDelete: (f: HubFile) => void;
  onOpenActions: (file: HubFile, x: number, y: number) => void;
}

function VideoCard({
  file,
  variant,
  manage,
  canManage,
  onPlay,
  onDelete,
  onOpenActions,
  multi = false,
  selected = false,
  onToggleSelect,
}: VideoCardProps & { multi?: boolean; selected?: boolean; onToggleSelect?: (id: number) => void }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longFired = useRef(false);
  const [thumbsOn] = useThumbsPref();
  const thumb = useThumbnail(file.id, thumbsOn ? file.thumbnail_url : null);

  const playable = isPlayable(file);
  const watched = isWatched(file);
  const pos = file.last_pos ?? 0,
    dur = file.duration ?? 0;
  const pct = dur > 0 ? clamp(pos / dur, 0, 1) : 0;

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

  const startPress = (x = 0, y = 0) => {
    longFired.current = false;
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = setTimeout(() => {
      longFired.current = true;
      cardRef.current?.focus();
      onOpenActions(file, x, y);
    }, 550);
  };
  const endPress = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };
  useEffect(() => () => endPress(), []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (e.repeat) return;
    if (manage && canManage) {
      focusDelete();
      return;
    }
    startPress();
    if (!canManage) {
      activate();
    }
  };
  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    const wasLong = longFired.current;
    endPress();
    if (!wasLong && !(manage && canManage)) activate();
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
    warm();
    if (e.pointerType !== "mouse") startPress(e.clientX, e.clientY);
  };

  // design: fmtBytes(), minutesLeft(), qualityOf()
  const designSize = file.file_size ? (file.file_size >= 1e9 ? `${(file.file_size / 1e9).toFixed(1)} GB` : `${Math.round(file.file_size / 1e6)} MB`) : "";
  const height = file.height ?? 0;
  const designQuality = height >= 2160 ? "4K" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : "";
  const designLeft = (() => {
    const mins = Math.max(1, Math.round(Math.max(0, (file.duration ?? 0) - pos) / 60));
    return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m left` : `${mins} min left`;
  })();
  const art = CARD_ART[(Number(file.id) || 0) % CARD_ART.length];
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
      className={`card${variant === "resume" ? " card--resume" : ""}${selected ? " is-selected" : ""}`}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onFocus={warm}
      onMouseEnter={warm}
      onPointerDown={onPointerDown}
      onPointerUp={endPress}
      onPointerLeave={endPress}
      onPointerCancel={endPress}
      onContextMenu={(e) => {
        e.preventDefault();
        cardRef.current?.focus();
        onOpenActions(file, e.clientX, e.clientY);
      }}
    >
      <div className="card-link">
        <div className="thumb">
          <svg className="art" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice" aria-hidden="true" dangerouslySetInnerHTML={{ __html: art }} />
          {thumbsOn && thumb ? <img className="thumb-img" src={thumb} alt="" decoding="async" draggable={false} /> : null}
          {file.duration ? <span className="badge dur">{designDur}</span> : null}
        </div>
        <div className="meta">
          <h3 className="title">{file.file_name}</h3>
          {variant === "resume" && pos > 0 && !watched ? <p className="left">{designLeft}</p> : null}
          {!playable ? <p className="left">not playable in browser</p> : null}
          <div className="facts">
            {designSize ? <span className="mono">{designSize}</span> : null}
            {designQuality ? <span className="mono">{designQuality}</span> : null}
          </div>
          {watched ? (
            <div className="tags">
              <span className="badge badge--watched">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
                Watched
              </span>
            </div>
          ) : null}
          {pct > 0 && !watched ? (
            <div className="progress" role="presentation"><span style={{ width: `${Math.round(pct * 100)}%` }} /></div>
          ) : null}
        </div>
      </div>
      <span className="select-mark" aria-hidden="true">
        {selected ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>
        ) : null}
      </span>
      {manage && canManage && (
        <button
          type="button"
          data-hb-delete
          data-hb-focus
          aria-label={`Delete ${file.file_name}`}
          title="Delete (removes from Telegram too)"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(file);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
          className="hb-focus absolute right-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#f43f5e]/50 bg-[#2a1215]/95 text-[#fda4af] shadow-lg transition-all duration-150 hover:bg-[#f43f5e] hover:text-white active:scale-90 min-[1600px]:h-14 min-[1600px]:w-14"
        >
          <Trash2 className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}

/* ═══════════════════════════ Add sheet ═══════════════════════════ */

function AddSheet({
  sheetRef,
  bot,
  onClose,
}: {
  sheetRef: MutableRef<HTMLDivElement>;
  bot: string;
  onClose: () => void;
}) {
  // design: openAddSheet(). The sheet is the design's scrim and sheet; the note names the bot.
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label="Add videos">
          <div className="sheet-head">
            <h2>Add videos</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
            </button>
          </div>
          <p className="note">{`Forward a video to ${bot ? `@${bot}` : "your bot"} on Telegram to add it to your library.`}</p>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════ States ═══════════════════════════ */

function BatchConfirm({
  count,
  names,
  busy,
  onCancel,
  onConfirm,
}: {
  count: number;
  names: string[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const title = count === 1 ? "Delete this video?" : `Delete ${count} videos?`;
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <div className="scrim">
        <div className="sheet sheet--dialog" role="alertdialog" aria-modal="true" aria-label={title}>
          <h2>{title}</h2>
          {count === 1 && names[0] ? <p className="fname">{names[0]}</p> : null}
          <p>
            {count === 1
              ? "This video is removed from your library and from Telegram."
              : "These videos are removed from your library and from Telegram."}{" "}
            This can&apos;t be undone.
          </p>
          <div className="actions" style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>Cancel</button>
            <button type="button" className="btn btn--danger" disabled={busy} onClick={onConfirm}>Delete</button>
          </div>
        </div>
      </div>
    </div>
  );
}


function SkeletonGrid() {
  // design: .skel placeholders in the grid while the first page loads
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <div className="grid" role="status" aria-label="Loading videos">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="skel-card" aria-hidden="true">
            <div className="skel" style={{ aspectRatio: "16 / 9" }} />
            <div className="skel" style={{ height: 14, width: "70%", marginTop: 12 }} />
            <div className="skel" style={{ height: 12, width: "40%", marginTop: 8 }} />
          </div>
        ))}
      </div>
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
      <div className="state reveal">
        <h2>Your library is empty</h2>
        <p>{body}</p>
      </div>
    </div>
  );
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  // design: panel("Couldn't reach your library", ...) with Try again
  return (
    <div className="hb-home" style={{ display: "contents" }}>
      <div className="state reveal">
        <h2>Couldn&apos;t reach your library</h2>
        <p>The server may be waking up or the network dropped. Nothing was lost.</p>
        <div className="actions">
          <button type="button" className="btn btn--primary" onClick={onRetry}>Try again</button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════ FileBrowser (Home) ═══════════════════════════════ */

export default function FileBrowser() {
  const {
    setPreviewFile,
    addToast,
    openDeleteConfirm,
    setActiveContextMenu,
  } = useAppStore();
  const role = useRole();

  /* ── Data (flat library, sorted newest first) ── */
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  /* Search runs on the server (W2.1.3). The debounced text is the request value. */
  const debouncedQuery = useDebouncedValue(query.trim(), 250);
  /* Any change of search text starts again at page 1 (page and text change together). */
  const changeQuery = useCallback((value: string) => {
    setQuery(value);
    setPage(1);
  }, []);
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
    refetch: refetchFiles,
  } = useFiles(null, undefined, debouncedQuery || undefined, page);
  const { data: cwData, refetch: refetchCW } = useContinueWatching(50);

  /* A new search clears what is loaded. Declared before the merge effect so a
     cached result for the new search is merged into an empty list. */
  useEffect(() => {
    setAllFiles([]);
    setTotal(null);
  }, [debouncedQuery]);

  useEffect(() => {
    if (!filesList) return;
    setAllFiles((prev) =>
      mergeUniqueById(prev, filesList.files as HubFile[]),
    );
    setTotal(filesList.total);
  }, [filesList]);

  const [bot, setBot] = useState<string>("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sort, setSort] = useState<SortKey>("newest");
  const [multi, setMulti] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const batchDelete = useDeleteFiles();
  const railRef = useRef<HTMLDivElement>(null);
  const [manage, setManage] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const manageFocusCard = useRef<HTMLElement | null>(null);
  const lastFocusedCard = useRef<HTMLElement | null>(null);

  const canManage = role === "admin";
  useDesignPage();
  const refreshing = filesFetching;

  const continueWatching = useMemo(() => {
    const list = (cwData?.files as HubFile[] | undefined) ?? [];
    return list.filter((f) => !isWatched(f) && (f.last_pos ?? 0) > 3);
  }, [cwData]);

  const videos = useMemo(() => {
    const list = allFiles;
    return [...list].sort((a, b) => {
      const ta = a.created_at ?? "",
        tb = b.created_at ?? "";
      if (ta && tb && ta !== tb) return tb.localeCompare(ta);
      return b.id - a.id;
    });
  }, [allFiles]);

  const totalCount = filesList?.total ?? videos.length;
  // design: visibleFiles(). Filter, then search by file name, then sort.
  const visibleVideos = useMemo(() => {
    return videos
      .filter((f) => (filter === "watched" ? isWatched(f) : filter === "unwatched" ? !isWatched(f) : true))
      .sort(SORTS[sort]);
  }, [videos, filter, sort]);
  // design: updateChips(). Watched and unwatched counts come from the loaded files; "+" while more exist.
  const loadedWatched = useMemo(() => videos.filter(isWatched).length, [videos]);
  const chipPlus = hasMore ? "+" : "";
  const cycleSort = () => setSort((cur) => SORT_KEYS[(SORT_KEYS.indexOf(cur) + 1) % SORT_KEYS.length]);
  const initialLoading = filesLoading && allFiles.length === 0;
  const isEmpty =
    !initialLoading &&
    !filesError &&
    videos.length === 0 &&
    continueWatching.length === 0;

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
    void refetchFiles();
    void refetchCW();
  }, [refetchFiles, refetchCW]);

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

  const openActions = useCallback(
    (file: HubFile, x: number, y: number) => {
      setActiveContextMenu({ type: "file", item: file, x, y });
    },
    [setActiveContextMenu],
  );

  const askDelete = useCallback((f: HubFile) => {
    if (!canManage) return;
    setAddOpen(false);
    openDeleteConfirm(f);
  }, [canManage, openDeleteConfirm]);

  const toggleSelect = useCallback((id: number) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const selectedFiles = useMemo(() => visibleVideos.filter((f) => selected.has(f.id)), [visibleVideos, selected]);
  const confirmBatchDelete = () => {
    const ids = [...selected];
    batchDelete.mutate(ids, {
      onSuccess: (res) => {
        // Files that were not removed stay selected so the user can retry them (W2.3.1).
        const failed = new Set([...res.failed_telegram, ...res.failed_db]);
        setBatchOpen(false);
        setSelected(new Set(ids.filter((id) => failed.has(id))));
        if (failed.size === 0) setMulti(false);
        addToast(res.message, failed.size ? "warning" : "success");
      },
      onError: () => {
        setBatchOpen(false);
        addToast("Delete failed. Your selection is kept, so you can try again.", "error");
      },
    });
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
    requestAnimationFrame(() => {
      const target =
        manageFocusCard.current?.querySelector<HTMLButtonElement>(
          "[data-hb-delete]",
        );
      (target ?? rootRef.current?.querySelector<HTMLElement>("[data-hb-id]"))
        ?.focus();
    });
  }, [canManage]);

  const exitManage = useCallback(() => {
    setManage(false);
    setMulti(false);
    setSelected(new Set());
    setBatchOpen(false);
    requestAnimationFrame(() => {
      const origin = manageFocusCard.current?.isConnected
        ? manageFocusCard.current
        : null;
      (origin ?? rootRef.current?.querySelector<HTMLElement>("[data-hb-id]"))
        ?.focus();
    });
  }, []);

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
      const file =
        allFiles.find((entry) => entry.id === id) ??
        (cwData?.files as HubFile[] | undefined)?.find(
          (entry) => entry.id === id,
        );
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = card?.getBoundingClientRect();
      (card as HTMLElement | null)?.focus();
      openActions(
        file,
        rect ? rect.left + rect.width / 2 : 0,
        rect ? rect.top + rect.height / 2 : 0,
      );
    };
    window.addEventListener("keydown", onMenuKey, true);
    return () => window.removeEventListener("keydown", onMenuKey, true);
  }, [allFiles, cwData, openActions]);

  useEffect(() => {
    const onFileDeleted = (event: Event) => {
      const fileId = (
        event as CustomEvent<{ fileId?: number }>
      ).detail?.fileId;
      if (typeof fileId !== "number") return;
      setAllFiles((files) => files.filter((file) => file.id !== fileId));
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
      className="hb-home relative flex h-screen flex-col overflow-hidden"
    >
      <style>{HB_CSS}</style>
      <SharedDefs />

      {/* Background (E3.5.2): the design's two static colour washes. No animation. */}
      <div className="bg" aria-hidden="true">
        <span />
        <span />
      </div>

      {/* Fixed header (E3.1): the design's header, see components/home/HomeHeader.tsx */}
      <HomeHeader
        isAdmin={canManage}
        manage={manage}
        refreshing={refreshing}
        onManage={() => (manage ? exitManage() : enterManage())}
        onRefresh={refresh}
        onAdd={() => setAddOpen(true)}
        onSignOut={() => void logout()}
      />

      <main
        ref={scrollRef}
        className="hb-scroll container relative z-10 flex-1 overflow-y-auto pb-16 pt-7 min-[1600px]:pt-10"
      >
        {initialLoading ? (
          <SkeletonGrid />
        ) : filesError && videos.length === 0 ? (
          <ErrorState onRetry={refresh} />
        ) : isEmpty ? (
          <EmptyState bot={bot} isAdmin={canManage} />
        ) : (
          <div className="space-y-12 min-[1600px]:space-y-16">
            <div className="hb-home" style={{ display: "contents" }}>
            {continueWatching.length > 0 && (
              <section className="block" aria-labelledby="hCont">
                <div className="block-head">
                  <h2 id="hCont">Continue watching</h2>
                  <div className="rail-nav">
                    <button type="button" className="icon-btn" aria-label="Scroll continue watching left" onClick={() => railRef.current?.scrollBy({ left: -(railRef.current.clientWidth * 0.8), behavior: "smooth" })}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
                    </button>
                    <button type="button" className="icon-btn" aria-label="Scroll continue watching right" onClick={() => railRef.current?.scrollBy({ left: railRef.current.clientWidth * 0.8, behavior: "smooth" })}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
                    </button>
                  </div>
                </div>
                {/* Padding gives the focus ring + 1.06 scale room inside the scroller */}
                <div ref={railRef} className="rail hb-scroll-x" id="contRail">
                  {continueWatching.map((f) => (
                    // a direct child of the rail: the design sizes its cards with .rail > .card
                    <VideoCard
                      key={f.id}
                      file={f}
                      variant="resume"
                      manage={manage}
                      canManage={canManage}
                      multi={multi}
                      selected={selected.has(f.id)}
                      onToggleSelect={toggleSelect}
                      onPlay={play}
                      onDelete={askDelete}
                      onOpenActions={openActions}
                    />
                  ))}
                </div>
              </section>
            )}

            <section className="block" aria-labelledby="hAll">
              <div className="block-head">
                <h2 id="hAll">All videos</h2>
                <div className="head-tools">
                  <span className="count mono">{totalCount ? `${visibleVideos.length} of ${totalCount}` : ""}</span>
                  <button type="button" className="btn" onClick={cycleSort}>{`Sort: ${SORT_LABEL[sort]}`}</button>
                </div>
              </div>
              <div className="tools">
                <div className="search-row">
                  <label className="search">
                    <span className="visually-hidden">Search videos</span>
                    <input type="search" placeholder="Search videos" autoComplete="off" value={query} onChange={(e) => changeQuery(e.target.value)} />
                  </label>
                  {/* the design's #moreSlot: an empty flex item that keeps the toolbar's gap */}
                  <span className="more-slot">
                    <MoreMenu
                      isAdmin={canManage}
                      manage={manage}
                      onManage={() => (manage ? exitManage() : enterManage())}
                      onRefresh={refresh}
                      onAdd={() => setAddOpen(true)}
                    />
                  </span>
                </div>
                <div className="chips" role="group" aria-label="Show">
                  {(
                    [
                      ["all", "All", totalCount],
                      ["unwatched", "Unwatched", `${videos.length - loadedWatched}${chipPlus}`],
                      ["watched", "Watched", `${loadedWatched}${chipPlus}`],
                    ] as const
                  ).map(([key, label, n]) => (
                    <button key={key} type="button" className="chip" aria-pressed={filter === key ? "true" : "false"} onClick={() => setFilter(key)}>
                      {label}
                      <span className="chip-n">{n}</span>
                    </button>
                  ))}
                </div>
              </div>
              {canManage && manage && (
                <div className="batchbar" role="region" aria-label="Manage videos">
                  <span>
                    {multi
                      ? selected.size
                        ? `${selected.size} selected`
                        : "Select videos to delete"
                      : "Pick a video to delete it."}
                  </span>
                  <div className="batch-actions">
                    <button
                      type="button"
                      className="btn"
                      aria-pressed={multi ? "true" : "false"}
                      onClick={() => {
                        setMulti((m) => !m);
                        setSelected(new Set());
                      }}
                    >
                      Select several
                    </button>
                    {multi && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setSelected(new Set(visibleVideos.map((f) => f.id)))}
                      >
                        Select all
                      </button>
                    )}
                    {multi && (
                      <button
                        type="button"
                        className="btn btn--danger"
                        disabled={selected.size === 0}
                        onClick={() => setBatchOpen(true)}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="m6 6 1 14h10l1-14" /></svg>
                        Delete selected
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* id: the design's widescreen rules (#allGrid) turn it into a horizontal row at 100rem and up */}
              <div className="grid" id="allGrid">
                {visibleVideos.map((f) => (
                  <VideoCard
                    key={f.id}
                    file={f}
                    variant="grid"
                    manage={manage}
                    canManage={canManage}
                    multi={multi}
                    selected={selected.has(f.id)}
                    onToggleSelect={toggleSelect}
                    onPlay={play}
                    onDelete={askDelete}
                    onOpenActions={openActions}
                  />
                ))}
              </div>
              {videos.length > 0 && visibleVideos.length === 0 ? (
                <div className="state reveal">
                  <h2>{query.trim() ? `No videos match "${query.trim()}".` : "Nothing matches this filter."}</h2>
                  <p>Try another search or filter.</p>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        changeQuery("");
                        setFilter("all");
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
          </div>
        )}
      </main>

      {batchOpen && (
        <BatchConfirm
          count={selectedFiles.length}
          names={selectedFiles.map((f) => f.file_name)}
          busy={batchDelete.isPending}
          onCancel={() => setBatchOpen(false)}
          onConfirm={confirmBatchDelete}
        />
      )}

      {addOpen && (
        <AddSheet
          sheetRef={sheetRef}
          bot={bot}
          onClose={() => setAddOpen(false)}
        />
      )}

      <Toasts />
    </div>
  );
}
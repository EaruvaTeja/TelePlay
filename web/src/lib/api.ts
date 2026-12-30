/**
 * Hearth — API layer (T8)
 * ─────────────────────────────────────────────────────────────────────────────
 * Flat-library only. Every folder / move / rename endpoint is gone.
 *
 * Contracts that MUST stay stable for the frozen MediaPlayer.tsx:
 *   TelegramFile, formatDuration, useUpdateProgress, useFile, api
 * `api` remains an axios instance (MediaPlayer calls api.post / api.get directly
 * and reads api.defaults.baseURL), so it is not replaced by a plain object.
 *
 * Security:
 *   · logout() signs out THIS device only (POST /auth/logout).
 *   · fetchMe()/useMe() fail closed: any failure → null user, role "unknown".
 *   · 429 → { error: "RATE_LIMITED", retry_after_seconds } (server value).
 *   · 409 on playback/start → { error: "DEVICE_LIMIT", message, active }.
 *   · GET /playback/count → { active, limit } (404/405 means unavailable on an old server).
 *   · Stream URLs carry a signed per-file/per-device token; login JWTs never do.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import axios from "axios";
import { useCallback, useSyncExternalStore } from "react";
import type { AxiosError, AxiosRequestConfig } from "axios";
import {
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import { getDeviceId, getDeviceLabel } from "./device";

/* ═══════════════════════════════ Origin & URLs ═══════════════════════════════ */

const ENV =
  (import.meta as unknown as { env?: Record<string, string | undefined> })
    .env ?? {};

const RAW_BASE = (
  ENV.VITE_API_URL ||
  ENV.VITE_API_BASE_URL ||
  "/api"
).trim();

function normaliseBase(raw: string): string {
  if (!raw) return "/api";
  const trimmed = raw.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    if (!url.pathname || url.pathname === "/") return `${url.origin}/api`;
    return trimmed;
  }
  return trimmed === "/api" || trimmed.endsWith("/api")
    ? trimmed
    : `${trimmed}/api`;
}

/** '/api' for same-origin deploys, or an absolute 'https://host/api' for split deploys. */
export const API_BASE: string = normaliseBase(RAW_BASE);

export const API_ORIGIN: string = /^https?:\/\//i.test(API_BASE)
  ? new URL(API_BASE).origin
  : typeof window !== "undefined"
    ? window.location.origin
    : "";

export function apiUrl(path: string): string {
  if (!path) return API_ORIGIN;
  if (/^https?:\/\//i.test(path)) return path;
  const clean = path.startsWith("/") ? path : `/${path}`;
  return API_ORIGIN ? `${API_ORIGIN}${clean}` : clean;
}

function resolveBackendPath(path?: string | null): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith("/api/") || path === "/api") return apiUrl(path);
  return apiUrl(`${API_BASE}${path.startsWith("/") ? path : `/${path}`}`);
}

/* ═══════════════════════════════ Types ═══════════════════════════════ */

export type UserRole = "admin" | "guest";
export type Role = UserRole | "unknown";
export type FileKind = "video" | "audio" | "image" | "document" | string;

export interface SubtitleTrack {
  lang: string;
  label: string;
  url: string;
}

export interface TelegramFile {
  id: number;
  file_name: string;
  file_type: FileKind;
  file_size: number;
  mime_type?: string | null;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  thumbnail_url?: string | null;
  /** @deprecated Backend no longer sends this; the player uses /playback/start. */
  stream_url?: string;
  message_id?: number | null;
  created_at?: string;
  updated_at?: string;
  last_pos?: number | null;
  completed?: boolean;
  subtitles?: SubtitleTrack[];
}

/** @deprecated Kept only so unretired screens still type-check during rollout. */
export interface FilesPage {
  files: TelegramFile[];
  total: number;
  page: number;
  per_page: number;
  /** U2.4: the sort the server applied. Absent on old servers, which is how the sort control stays hidden. */
  sort?: string | null;
  /** U2.4.2: keyset cursor for the next page. Null on the last page and for sort=recent. */
  next_cursor?: string | null;
}

/** U2.4.1 (O-44): library sort. `newest` is the server default and is not sent. */
export type LibrarySort = "newest" | "oldest" | "title" | "recent";

export interface User {
  id?: number;
  telegram_id?: number;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  role: UserRole;
  created_at?: string;
  last_active?: string;
}

/** Alias retained for existing imports. */
export interface BotInfo {
  bot_username: string;
  bot_link: string;
}

/** Wire body of GET /auth/bot/info (matches backend BotInfoResponse; W2.5.1). */
export interface BotInfoWire {
  username: string;
  name?: string | null;
  server_version?: string;
  login_code_ttl_minutes?: number;
}

export interface ActiveDevice {
  device_id: string;
  label: string;
  file_id?: number | null;
  role?: UserRole | string;
  is_self?: boolean;
  started_at?: string;
  last_seen?: string;
}

export interface PlaybackCount {
  active: number;
  limit: number;
}

/** Wire body of POST /playback/start (matches backend PlaybackStartOut; W2.4.1). The token is the `t` query value of stream_url. */
export interface PlaybackStartBody {
  stream_url: string;
  heartbeat_seconds: number;
  expires_in: number;
}

export interface PlaybackStartSuccess {
  token: string;
  device_id: string;
  stream_url?: string;
  heartbeat_seconds: number;
  expires_in?: number;
}

export interface DeviceLimitError {
  error: "DEVICE_LIMIT";
  message: string;
  active: ActiveDevice[];
}

export type PlaybackStartResult = PlaybackStartSuccess | DeviceLimitError;

export interface RateLimited {
  error: "RATE_LIMITED";
  retry_after_seconds: number;
}

export interface AuthFailure {
  error: "AUTH_FAILED" | "NETWORK" | "TIMEOUT";
  message: string;
  /** HTTP status when the server answered (W6.4.1: picks the message). */
  status?: number;
  /** True when the server answered 200 without a session. */
  noSession?: boolean;
}

export interface AuthSuccess {
  access_token: string;
  refresh_token?: string | null;
  token_type?: string;
  user: User;
}

export type AuthResult = AuthSuccess | RateLimited | AuthFailure;

export interface TokenPair {
  access_token: string;
  refresh_token?: string | null;
  token_type?: string;
}

export interface ProgressPayload {
  fileId: number;
  position: number;
  duration?: number;
}

export interface ProgressResult {
  position: number;
  duration: number;
  completed: boolean;
}

export const isAuthSuccess = (r: AuthResult): r is AuthSuccess =>
  typeof (r as AuthSuccess).access_token === "string" &&
  (r as AuthSuccess).access_token.length > 0;

/* ═══════════════════════════════ Tokens ═══════════════════════════════ */

export const ACCESS_KEY = "access_token";
export const REFRESH_KEY = "refresh_token";

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

const drop = (k: string) => {
  try {
    localStorage.removeItem(k);
  } catch {
    /* noop */
  }
};

export const getAccessToken = (): string | null => read(ACCESS_KEY);
export const getRefreshToken = (): string | null => read(REFRESH_KEY);
export const isAuthenticated = (): boolean => !!getAccessToken();

let sessionAccess = getAccessToken();

function writeTokens(tokens: TokenPair): void {
  if (tokens?.access_token) write(ACCESS_KEY, tokens.access_token);
  if (tokens?.refresh_token) {
    write(REFRESH_KEY, tokens.refresh_token);
  } else if ("refresh_token" in tokens) {
    drop(REFRESH_KEY);
  }
  sessionAccess = getAccessToken();
}

export function setTokens(tokens: TokenPair): void {
  writeTokens({ ...tokens, refresh_token: tokens.refresh_token ?? null });
  rotateQuerySession();
}

export function clearTokens(): void {
  drop(ACCESS_KEY);
  drop(REFRESH_KEY);
  rotateQuerySession();
}

export const AUTH_EXPIRED_EVENT = "hearth:auth-expired";
export const AUTH_CHANGED_EVENT = "hearth:auth-changed";

function emit(name: string, detail?: unknown) {
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    /* noop */
  }
}

/* ═══════════════════════════════ Errors ═══════════════════════════════ */

interface Shape {
  response?: { status?: number; data?: { detail?: unknown } };
  message?: string;
}

export const errorStatus = (e: unknown): number | undefined =>
  (e as Shape)?.response?.status;

export function errorDetail(e: unknown): unknown {
  return (e as Shape)?.response?.data?.detail;
}

export function errorMessage(
  e: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  const d = errorDetail(e);
  const s = errorStatus(e);
  if (
    s === 503 ||
    (d &&
      typeof d === "object" &&
      (d as { code?: unknown }).code === "SERVICE_UNAVAILABLE")
  ) {
    return "Server is waking up or temporarily down. Please try again in about 30 seconds.";
  }
  if (typeof d === "string" && d && d !== "Not Found") return d;
  if (d && typeof d === "object") {
    const m = (d as { message?: string }).message;
    if (typeof m === "string" && m) return m;
  }
  if (s === 401) return "Your sign-in expired. Please sign in again.";
  if (s === 403) return "Only the family account can do that.";
  if (s === 404) return "That item is no longer in the library.";
  if (s === 409) return "That conflicts with something already there.";
  if (s === 422) return "That value was rejected. Check it and try again.";
  if (s === 429) return "Too many attempts. Wait a moment and try again.";
  if (s && s >= 500)
    return "The server had a problem. Nothing was changed — try again.";
  if (!s) return "Could not reach the server. Check the connection and try again.";
  return fallback;
}

export function isDeviceLimitError(e: unknown): boolean {
  const d = errorDetail(e);
  return (
    errorStatus(e) === 409 &&
    !!d &&
    typeof d === "object" &&
    (d as { code?: string }).code === "DEVICE_LIMIT"
  );
}

export function retryAfterSeconds(e: unknown): number {
  const d = errorDetail(e);
  if (d && typeof d === "object") {
    const n = Number((d as { retry_after_seconds?: unknown }).retry_after_seconds);
    if (Number.isFinite(n) && n > 0) return Math.ceil(n);
  }
  const headers = (e as { response?: { headers?: Record<string, unknown> } })
    ?.response?.headers;
  const raw = headers?.["retry-after"] ?? headers?.["Retry-After"];
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
}

/* ═══════════════════════════════ axios instance ═══════════════════════════════ */

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  headers: { Accept: "application/json" },
});

type SessionRequest = AxiosRequestConfig & { _session?: number; _retry?: boolean };

api.interceptors.request.use((config) => {
  const request = config as SessionRequest;
  const session = getQuerySession();
  const token = getAccessToken();
  // A tab can see new storage values before it receives the session change event.
  if (token !== sessionAccess || (request._session !== undefined && request._session !== session)) {
    throw new axios.CanceledError("session changed");
  }
  request._session = session;
  const headers = (config.headers ?? {}) as Record<string, unknown>;
  if (token) headers.Authorization = `Bearer ${token}`;
  headers["X-Device-Id"] = getDeviceId();
  config.headers = headers as typeof config.headers;
  return config;
});

const AUTH_ROUTES = [
  "/auth/verify-code",
  "/auth/refresh",
  "/auth/guest/login",
  "/auth/logout",
];

const isAuthRoute = (url?: string) =>
  !!url && AUTH_ROUTES.some((r) => url.includes(r));

let pendingRefresh: { session: number; promise: Promise<string> } | undefined;

async function refreshAccessToken(session: number, refresh: string): Promise<string> {
  const { data } = await axios.post<TokenPair>(
    apiUrl(`${API_BASE}/auth/refresh`),
    { refresh_token: refresh },
    { headers: { "Content-Type": "application/json" }, timeout: 20000 },
  );

  if (session !== getQuerySession() || sessionAccess !== getAccessToken() || refresh !== getRefreshToken()) {
    throw new Error("session changed during refresh");
  }
  if (!data?.access_token) throw new Error("refresh returned no token");
  writeTokens(data); // A refresh continues the same session.
  emit(AUTH_CHANGED_EVENT, { authenticated: true });
  return data.access_token;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as SessionRequest | undefined;
    const status = error.response?.status;

    if (status !== 401 || !config || config._retry || isAuthRoute(config.url)) {
      return Promise.reject(error);
    }

    const session = getQuerySession();
    const access = getAccessToken();
    if (
      config._session !== session || config.signal?.aborted ||
      (config.headers as Record<string, unknown>)?.Authorization !==
        (access ? `Bearer ${access}` : undefined)
    ) throw error;

    const refresh = getRefreshToken();
    if (!refresh) {
      clearTokens();
      emit(AUTH_EXPIRED_EVENT);
      return Promise.reject(error);
    }

    config._retry = true;

    let token: string;
    try {
      if (pendingRefresh?.session !== session) {
        const promise = refreshAccessToken(session, refresh).finally(() => {
          if (pendingRefresh?.promise === promise) pendingRefresh = undefined;
        });
        pendingRefresh = { session, promise };
      }

      token = await pendingRefresh.promise;
    } catch (refreshError) {
      if (session === getQuerySession() && sessionAccess === getAccessToken() && refresh === getRefreshToken()) {
        clearTokens();
        emit(AUTH_EXPIRED_EVENT);
      }
      throw refreshError;
    }
    if (session !== getQuerySession() || config.signal?.aborted) throw error;
    const headers = (config.headers ?? {}) as Record<string, unknown>;
    headers.Authorization = `Bearer ${token}`;
    config.headers = headers as typeof config.headers;
    return api.request(config);
  },
);

/* ═══════════════════════════════ Query keys & client ═══════════════════════════════ */

// Each sign-in gets a new cache namespace, even when it signs back into the same account.
let querySession = 0;
const sessionListeners = new Set<() => void>();
export const getQuerySession = () => querySession;

function subscribeToQuerySession(listener: () => void) {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}

function useQuerySession() {
  return useSyncExternalStore(subscribeToQuerySession, getQuerySession);
}

const sessionKey = (session: number) => ["session", session] as const;

export const qk = {
  files: (
    _folderId: number | null,
    fileType?: string,
    search?: string,
    page = 1,
    perPage = 24,
    watch: WatchFilter = "all",
    sort: LibrarySort = "newest",
    cursor: string | null = null,
    session = getQuerySession(),
  ) =>
    [...sessionKey(session), "files", "all", fileType ?? "all", search ?? "", page, perPage, watch, sort, cursor ?? ""] as const,
  filesCounts: (search?: string, session = getQuerySession()) => [...sessionKey(session), "files", "counts", search ?? ""] as const,
  filesAll: (session = getQuerySession()) => [...sessionKey(session), "files"] as const,
  file: (id: number, session = getQuerySession()) => [...sessionKey(session), "file", id] as const,
  recent: (limit: number) => [...sessionKey(getQuerySession()), "recent", limit] as const,
  me: () => [...sessionKey(getQuerySession()), "me"] as const,
  botInfo: () => ["bot/info"] as const,
  loginLifetime: () => ["auth", "login-lifetime"] as const,
  activeDevices: () => [...sessionKey(getQuerySession()), "playback", "active"] as const,
  playbackCount: () => [...sessionKey(getQuerySession()), "playback", "count"] as const,
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
    mutations: { retry: 0 },
  },
});

function rotateQuerySession() {
  const previous = querySession++;
  sessionAccess = getAccessToken();
  // TanStack destroys removed queries and cancels their requests before dropping them.
  queryClient.removeQueries({ queryKey: sessionKey(previous) });
  sessionListeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  drop("hearth_resume_v1"); // Legacy positions have no account owner.
  window.addEventListener("storage", (event) => {
    if (event.key !== ACCESS_KEY && event.key !== null) return;
    const access = getAccessToken();
    if (event.newValue !== access) return;
    rotateQuerySession();
    emit(AUTH_CHANGED_EVENT, { authenticated: !!access, external: true });
  });
}

/* ═══════════════════════════════ Normalisers ═══════════════════════════════ */

function asArray<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[];
  const inner = (value as Record<string, unknown> | null)?.[key];
  return Array.isArray(inner) ? (inner as T[]) : [];
}

function normalisePage(data: unknown, page: number, perPage: number): FilesPage {
  if (Array.isArray(data)) {
    const files = data as TelegramFile[];
    return {
      files,
      total: files.length,
      page: 1,
      per_page: perPage || files.length || 1,
      sort: null,
      next_cursor: null,
    };
  }
  const d = (data ?? {}) as Partial<FilesPage> & { items?: TelegramFile[] };
  const files = (d.files ?? d.items ?? []) as TelegramFile[];
  return {
    files,
    total: typeof d.total === "number" ? d.total : files.length,
    page: typeof d.page === "number" ? d.page : page,
    sort: typeof d.sort === "string" ? d.sort : null,
    next_cursor: typeof d.next_cursor === "string" ? d.next_cursor : null,
    per_page:
      typeof d.per_page === "number"
        ? d.per_page
        : perPage || files.length || 1,
  };
}

function normaliseRole(value: unknown): Role {
  const r = (value as { role?: unknown } | null)?.role;
  return r === "admin" || r === "guest" ? r : "unknown";
}

function normaliseUser(data: unknown): User | null {
  const d = (data ?? {}) as { user?: User } & User;
  const src = (d.user ?? d) as User;
  const role = normaliseRole(src);
  if (role === "unknown") return null;
  return { ...src, role };
}

function normaliseBotInfo(data: BotInfoWire | null | undefined): BotInfo {
  const name = (data?.username ?? "").replace(/^@/, "");
  return { bot_username: name, bot_link: name ? `https://t.me/${name}` : "" };
}

function normaliseDevices(data: unknown): ActiveDevice[] {
  return asArray<ActiveDevice>(data, "active").filter(
    (d) => !!d && typeof d.device_id === "string",
  );
}

/* ═══════════════════════════════ Auth API ═══════════════════════════════ */

function authFailure(e: unknown): AuthResult {
  if (errorStatus(e) === 429) {
    return { error: "RATE_LIMITED", retry_after_seconds: retryAfterSeconds(e) };
  }
  const status = errorStatus(e);
  // No answer in time is not the same as no connection (U1.2.2).
  const code = (e as { code?: unknown } | null)?.code;
  if (!status && (code === "ECONNABORTED" || code === "ETIMEDOUT")) {
    return { error: "TIMEOUT", message: "The request timed out." };
  }
  return {
    error: status ? "AUTH_FAILED" : "NETWORK",
    message: errorMessage(e, "Could not sign in. Check the code and try again."),
    status: status ?? undefined,
  };
}

/** Client limit for one sign-in request. Above the server's 10 s budget, so a server answer wins when it can. */
const LOGIN_REQUEST_TIMEOUT_MS = 12_000;

async function loginRequest(
  path: string,
  body: Record<string, string>,
): Promise<AuthResult> {
  try {
    const { data } = await api.post<AuthSuccess>(path, body, { timeout: LOGIN_REQUEST_TIMEOUT_MS });
    if (!isAuthSuccess(data)) {
      return { error: "AUTH_FAILED", message: "The server did not return a session.", noSession: true };
    }
    setTokens(data);
    emit(AUTH_CHANGED_EVENT, { authenticated: true, newSession: true });
    return data;
  } catch (e) {
    return authFailure(e);
  }
}

/** Family sign-in: POST /auth/verify-code with an 8-digit code. */
export function loginWithCode(code: string): Promise<AuthResult> {
  return loginRequest("/auth/verify-code", { code: code.trim() });
}

/** Guest sign-in: POST /auth/guest/login with a 6-digit PIN. */
export function loginWithPin(pin: string): Promise<AuthResult> {
  return loginRequest("/auth/guest/login", { pin: pin.trim() });
}


/**
 * GET /auth/me — FAIL CLOSED.
 * A 401, timeout, network error or an unrecognised role returns null.
 * It must never be possible for a failed lookup to grant admin.
 */
export async function fetchMe(): Promise<User | null> {
  try {
    const { data } = await api.get("/auth/me");
    return normaliseUser(data);
  } catch {
    return null;
  }
}

/** How long a family code lasts, from the server; null when it cannot be read (U1.2.1). */
export async function fetchLoginLifetimeMinutes(): Promise<number | null> {
  try {
    const { data } = await api.get<BotInfoWire>("/auth/bot/info");
    const n = Number(data?.login_code_ttl_minutes);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  } catch {
    return null;
  }
}

export async function fetchBotInfo(): Promise<BotInfo> {
  try {
    const { data } = await api.get("/auth/bot/info");
    return normaliseBotInfo(data);
  } catch {
    return { bot_username: "", bot_link: "" };
  }
}

/**
 * Sign out THIS device only.
 * Hits /auth/logout (never /auth/logout-all), stops this screen's playback slot,
 * and clears every auth artifact locally. The stable device id is intentionally
 * kept so this physical screen keeps the same identity on the next sign-in.
 * Returns void; the caller decides where to navigate.
 */
export async function logout(): Promise<void> {
  const session = getQuerySession();
  try {
    await api.post("/auth/logout", {});
  } catch {
    /* best effort: local sign-out must still happen */
  }
  if (session !== getQuerySession() || sessionAccess !== getAccessToken()) return;
  stopPlaybackBeacon();
  clearTokens();
  emit(AUTH_CHANGED_EVENT, { authenticated: false });
}

/* ═══════════════════════════════ Playback ═══════════════════════════════ */

function tokenFromStreamUrl(url?: string): string {
  if (!url) return "";
  const m = /[?&]t=([^&]+)/.exec(url);
  return m ? decodeURIComponent(m[1]) : "";
}

/**
 * POST /playback/start.
 * Success → signed stream token; 409 → typed DEVICE_LIMIT for the popup.
 */
export async function startPlayback(
  fileId: number,
  label?: string,
): Promise<PlaybackStartResult> {
  const deviceId = getDeviceId();
  try {
    const { data } = await api.post<PlaybackStartBody>("/playback/start", {
      file_id: fileId,
      device_id: deviceId,
      device_label: label || getDeviceLabel(),
    });

    return {
      token: tokenFromStreamUrl(data.stream_url),
      device_id: deviceId,
      stream_url: resolveBackendPath(data.stream_url),
      heartbeat_seconds: Math.min(
        60,
        Math.max(5, Number(data.heartbeat_seconds) || 20),
      ),
      expires_in: data.expires_in,
    };
  } catch (e) {
    if (isDeviceLimitError(e)) {
      const d = errorDetail(e) as {
        message?: string;
        active?: ActiveDevice[];
      };
      return {
        error: "DEVICE_LIMIT",
        message:
          d?.message ||
          "Two screens are already playing. Stop one to start here.",
        active: Array.isArray(d?.active) ? d.active : [],
      };
    }
    throw e;
  }
}

export async function sendHeartbeat(fileId?: number): Promise<void> {
  await api.post("/playback/heartbeat", {
    device_id: getDeviceId(),
    file_id: fileId,
  });
}

export async function stopPlayback(
  deviceId: string = getDeviceId(),
): Promise<void> {
  await api.post("/playback/stop", { device_id: deviceId });
}

export function stopPlaybackBeacon(deviceId: string = getDeviceId()): void {
  try {
    const token = getAccessToken();
    void fetch(apiUrl(`${API_BASE}/playback/stop`), {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ device_id: deviceId }),
    }).catch(() => {
      /* best effort */
    });
  } catch {
    /* best effort */
  }
}

export async function fetchActiveDevices(): Promise<ActiveDevice[]> {
  const { data } = await api.get("/playback/active");
  return normaliseDevices(data);
}

export async function fetchPlaybackCount(): Promise<PlaybackCount | null> {
  try {
    const { data } = await api.get<PlaybackCount>("/playback/count");
    return data;
  } catch (error) {
    if (
      axios.isAxiosError(error) &&
      (error.response?.status === 404 || error.response?.status === 405)
    ) {
      return null;
    }
    throw error;
  }
}

export async function kickDevice(deviceId: string): Promise<void> {
  await api.delete(`/playback/${encodeURIComponent(deviceId)}`);
}

/* ═══════════════════════════════ Flat library ═══════════════════════════════ */

/** Watch filter, applied by the server (W3.6.1). "all" sends nothing. */
export type WatchFilter = "all" | "unwatched" | "in_progress" | "watched";

/** GET /api/files/counts (W3.6.2): exact counts for the current user, same search as the list. */
export interface FileCounts {
  all: number;
  unwatched: number;
  in_progress: number;
  watched: number;
}

export interface FilesQuery {
  /** 1-based page number. Sent to the server as offset = (page - 1) * perPage. */
  page?: number;
  perPage?: number;
  /** Server filter by file type. "all" or empty sends nothing. */
  fileType?: string;
  /** Server search over file names. Blank sends nothing. */
  search?: string;
  /** Server watch filter. "all" sends nothing. */
  watch?: WatchFilter;
  /** U2.4.1 server sort. "newest" (the default) sends nothing. */
  sort?: LibrarySort;
  /** U2.4.2 keyset cursor from the previous page's next_cursor. When set, offset is not sent. */
  cursor?: string | null;
}

/**
 * GET /api/files. The backend pages with `offset` and `limit` (API_CONTRACT 3);
 * `page` and `per_page` are not backend parameters (audit C1).
 */
export async function fetchFiles(q: FilesQuery = {}, signal?: AbortSignal): Promise<FilesPage> {
  const page = q.page ?? 1;
  const perPage = q.perPage ?? 24;
  const params: Record<string, string | number> = { limit: perPage };
  if (q.cursor) params.cursor = q.cursor;
  else params.offset = (page - 1) * perPage;
  if (q.fileType && q.fileType !== "all") params.file_type = q.fileType;
  const term = q.search?.trim();
  if (term) params.search = term;
  if (q.watch && q.watch !== "all") params.watch = q.watch;
  if (q.sort && q.sort !== "newest") params.sort = q.sort;
  const { data } = await api.get("/files", { params, ...(signal && { signal }) });
  return normalisePage(data, page, perPage);
}

/** GET /api/files/counts. Blank search sends nothing; the server applies the same search as the list. */
export async function fetchFileCounts(search?: string, signal?: AbortSignal): Promise<FileCounts> {
  const term = search?.trim();
  const { data } = await api.get<FileCounts>("/files/counts", {
    params: term ? { search: term } : undefined,
    ...(signal && { signal }),
  });
  return data;
}

/** U3.4.12.2: one retry for a network or server failure. A 4xx answer is final and is not retried. */
export function shouldRetryCount(failureCount: number, error: Error): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status !== undefined && status >= 400 && status < 500) return false;
  return failureCount < 1;
}

export function useFileCounts(search?: string): UseQueryResult<FileCounts> {
  const session = useQuerySession();
  return useQuery({
    queryKey: qk.filesCounts(search, session),
    queryFn: ({ signal }) => fetchFileCounts(search, signal),
    enabled: isAuthenticated(),
    staleTime: 30_000,
    retry: shouldRetryCount,
  });
}

export async function fetchFile(id: number, signal?: AbortSignal): Promise<TelegramFile> {
  const { data } = await api.get(`/files/${id}`, { signal });
  return data as TelegramFile;
}

/** Body of POST /files/batch-delete. 200 = all removed, 207 = some failed; both share this shape. */
export interface BatchDeleteResult {
  deleted: number[];
  failed_telegram: number[];
  failed_db: number[];
  message: string;
  /** file_id (as string key) -> short Telegram failure reason. Optional for older servers. */
  telegram_reasons?: Record<string, string>;
}

/**
 * U2.5.3: the message for a delete that did not finish. With `names` (file id to file name), it also says
 * which videos were not deleted, so a partial failure is never a bare count.
 */
export function describeDeleteFailures(
  result: BatchDeleteResult,
  names?: ReadonlyMap<number, string>,
): string {
  const parts: string[] = [];
  const deletedCount = result.deleted.length;
  if (deletedCount > 0) {
    parts.push(
      `${deletedCount} ${deletedCount === 1 ? "video was" : "videos were"} deleted successfully.`,
    );
  }
  if (result.failed_telegram.length > 0) {
    const count = result.failed_telegram.length;
    parts.push(
      `Telegram did not confirm deletion for ${count} ${count === 1 ? "video" : "videos"}. Check that Hearth can delete messages in its storage channel, then retry.`,
    );
    const reasons = [
      ...new Set(
        result.failed_telegram
          .map((id) => result.telegram_reasons?.[String(id)])
          .filter((r): r is string => Boolean(r)),
      ),
    ];
    if (reasons.length > 0) {
      parts.push(`Telegram reported: ${reasons.join(", ")}.`);
    }
  }
  if (result.failed_db.length > 0) {
    const count = result.failed_db.length;
    parts.push(
      `Hearth could not update or find ${count === 1 ? "the video" : `${count} videos`} in the library. Refresh the library before retrying.`,
    );
  }
  if (parts.length === 0) {
    return result.message || "No requested videos were found. Refresh the library and try again.";
  }
  if (names) {
    const notDeleted = [...result.failed_telegram, ...result.failed_db]
      .map((id) => names.get(id))
      .filter((name): name is string => Boolean(name));
    if (notDeleted.length > 0) parts.push(`Not deleted: ${notDeleted.join(", ")}.`);
  }
  return parts.join(" ");
}

/** The one delete path (single or many). Resolves with the server outcome; callers check `failed_*`. */
export async function deleteFiles(ids: number[]): Promise<BatchDeleteResult> {
  if (!ids.length) return { deleted: [], failed_telegram: [], failed_db: [], message: "" };
  const { data } = await api.post<BatchDeleteResult>("/files/batch-delete", ids);
  return data;
}

/** POST /files/{id}/progress — the server owns the 95% completed rule. */
export async function postProgress(p: ProgressPayload): Promise<ProgressResult> {
  const body = {
    position: Math.max(0, Math.floor(p.position)),
    duration: Math.max(0, Math.floor(p.duration ?? 0)),
  };
  const { data } = await api.post<ProgressResult>(
    `/files/${p.fileId}/progress`,
    body,
  );
  return {
    position: Number(data?.position) || body.position,
    duration: Number(data?.duration) || body.duration,
    completed: !!data?.completed,
  };
}

/* ═══════════════════════════════ React Query hooks ═══════════════════════════════ */

type AnyMutation = UseMutationResult<unknown, unknown, unknown, unknown>;

function compat<T extends object>(
  m: T,
): T & { isPending: boolean; isLoading: boolean } {
  const x = m as T & { isPending?: boolean; isLoading?: boolean };
  const pending = x.isPending ?? x.isLoading ?? false;
  return Object.assign({}, x, { isPending: pending, isLoading: pending });
}

function useCompatMutation<TData, TVars, TContext = unknown>(
  options: Parameters<typeof useMutation<TData, unknown, TVars, TContext>>[0],
) {
  const m = useMutation<TData, unknown, TVars, TContext>(options);
  return compat(m as unknown as AnyMutation) as unknown as UseMutationResult<
    TData,
    unknown,
    TVars,
    TContext
  > & { isPending: boolean; isLoading: boolean };
}

/**
 * Flat library. `_folderId` is accepted only for call-site compatibility.
 * `sort` and `cursor` (U2.4) are part of the query key, so each sort and each page has its own cache entry.
 */
export function useFiles(
  _folderId: number | null = null,
  fileType?: string,
  search?: string,
  page = 1,
  perPage = 24,
  enabled = true,
  watch: WatchFilter = "all",
  sort: LibrarySort = "newest",
  cursor: string | null = null,
): UseQueryResult<FilesPage> {
  const session = useQuerySession();
  // Retain cards across pagination and filters within this session only.
  const placeholderData = useCallback(
    (previous: FilesPage | undefined, query: { queryKey: readonly unknown[] } | undefined) =>
      query?.queryKey[1] === session ? previous : undefined,
    [session],
  );
  return useQuery<FilesPage>({
    queryKey: qk.files(null, fileType, search, page, perPage, watch, sort, cursor, session),
    queryFn: ({ signal }) => fetchFiles({ page, perPage, fileType, search, watch, sort, cursor }, signal),
    enabled: enabled && isAuthenticated(),
    staleTime: 30_000,
    retry: 1,
    placeholderData,
  });
}

/**
 * The first page of the library with the key the library screen uses for "All, no search, newest" (U2.2.2).
 * The sign-in transition prefetches it, so the library opens on data instead of a skeleton.
 */
export function libraryFirstPageQuery() {
  return {
    queryKey: qk.files(null, undefined, undefined, 1, 24, "all", "newest", null),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchFiles({ page: 1, perPage: 24 }, signal),
    staleTime: 30_000,
  };
}

export function useFile(id?: number | null): UseQueryResult<TelegramFile> {
  const session = useQuerySession();
  return useQuery({
    queryKey: qk.file(id ?? -1, session),
    queryFn: ({ signal }) => fetchFile(id as number, signal),
    enabled: isAuthenticated() && typeof id === "number" && id > 0,
    staleTime: 15_000,
    retry: 1,
  });
}

export type MeQueryResult = UseQueryResult<User | null> & {
  me: User | null;
  user: User | null;
  role: Role;
};

/**
 * FAIL-CLOSED session lookup.
 * While loading, on a 401, on a network failure or on an unknown role the
 * result is null and the role is "unknown" — never "admin".
 */
export function useMe(): MeQueryResult {
  useQuerySession();
  const q = useQuery({
    queryKey: qk.me(),
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
    retry: false,
    enabled: isAuthenticated(),
  });
  const user = q.data ?? null;
  const role: Role =
    user?.role === "admin" ? "admin" : user?.role === "guest" ? "guest" : "unknown";
  return Object.assign({}, q, { me: user, user, role }) as MeQueryResult;
}

export function useActiveDevices(
  enabled = true,
  intervalMs = 15_000,
): UseQueryResult<ActiveDevice[]> {
  useQuerySession();
  return useQuery({
    queryKey: qk.activeDevices(),
    queryFn: fetchActiveDevices,
    enabled,
    refetchInterval: enabled ? intervalMs : false,
    staleTime: 5_000,
    retry: false,
  });
}

/** U3.4.12.1: the count poll interval. 60 s (was 20 s): the count still updates within a minute. */
export const PLAYBACK_COUNT_POLL_MS = 60_000;

export function usePlaybackCount(): UseQueryResult<PlaybackCount | null> {
  useQuerySession();
  return useQuery({
    queryKey: qk.playbackCount(),
    queryFn: fetchPlaybackCount,
    // E3.5.4 (poll while the page is visible; none when the endpoint is absent), at the U3.4.12.1 interval
    refetchInterval: (query) =>
      query.state.data === null ? false : PLAYBACK_COUNT_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: (query) => query.state.data !== null,
    refetchOnReconnect: (query) => query.state.data !== null,
    staleTime: 0,
    retry: false,
  });
}

/* ── Library mutations ───────────────────────────────────────────────────── */

function useLibraryInvalidation() {
  const qc = useQueryClient();
  const session = useQuerySession();
  return () => {
    if (session !== getQuerySession()) return;
    void qc.invalidateQueries({ queryKey: qk.filesAll(session) });
    void qc.invalidateQueries({ queryKey: [...sessionKey(session), "recent"] });
    void qc.invalidateQueries({ queryKey: [...sessionKey(session), "file"] });
  };
}

export function useDeleteFiles() {
  const invalidate = useLibraryInvalidation();
  return useCompatMutation<BatchDeleteResult, number[]>({
    mutationFn: (ids) => deleteFiles(ids),
    onSuccess: invalidate,
  });
}

/* ── Progress: patch caches in place so playback never triggers a refetch storm ── */

function patchProgressCaches(
  qc: ReturnType<typeof useQueryClient>,
  p: ProgressPayload,
  session: number,
) {
  const dur = p.duration && p.duration > 0 ? p.duration : undefined;
  const patch = (f: TelegramFile): TelegramFile => ({
    ...f,
    last_pos: p.position,
    ...(dur ? { duration: dur } : {}),
  });

  const single = qc.getQueryData<TelegramFile>(qk.file(p.fileId, session));
  if (single) qc.setQueryData(qk.file(p.fileId, session), patch(single));

  const lists = qc.getQueryCache().findAll({
    queryKey: sessionKey(session),
    predicate: (q) => q.queryKey[2] === "files" || q.queryKey[2] === "recent",
  });

  for (const entry of lists) {
    const data = entry.state.data as { files?: TelegramFile[] } | undefined;
    if (!data?.files?.length) continue;
    let touched = false;
    const files = data.files.map((f) => {
      if (f.id !== p.fileId) return f;
      touched = true;
      return patch(f);
    });
    if (touched) qc.setQueryData(entry.queryKey, { ...data, files });
  }
}

export function useUpdateProgress() {
  const qc = useQueryClient();
  const session = useQuerySession();
  return useCompatMutation<ProgressResult, ProgressPayload>({
    mutationFn: (payload) => {
      if (session !== getQuerySession()) throw new Error("session changed");
      return postProgress(payload);
    },
    onMutate: (payload) => {
      if (session === getQuerySession()) patchProgressCaches(qc, payload, session);
    },
    onError: () => {
      /* Progress is best-effort: never interrupt playback. */
    },
  });
}

/* ── Playback hooks ──────────────────────────────────────────────────────── */

export function usePlaybackStart() {
  return useCompatMutation<PlaybackStartResult, number>({
    mutationFn: (fileId) => startPlayback(fileId),
  });
}

export function useHeartbeat() {
  return useCompatMutation<void, number | undefined>({
    mutationFn: (fileId) => sendHeartbeat(fileId),
  });
}

export function useStopPlayback() {
  const qc = useQueryClient();
  return useCompatMutation<void, string | undefined>({
    mutationFn: (deviceId) => stopPlayback(deviceId ?? getDeviceId()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.activeDevices() });
    },
  });
}

export function useKickDevice() {
  const qc = useQueryClient();
  return useCompatMutation<void, string>({
    mutationFn: kickDevice,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.activeDevices() });
    },
  });
}

/* ═══════════════════════════════ Formatters ═══════════════════════════════ */

export function formatDuration(seconds?: number | null): string {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return "0:00";
  const s = Math.floor(total);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export function formatFileSize(bytes?: number | null): string {
  const b = Number(bytes);
  if (!Number.isFinite(b) || b <= 0) return "0 B";
  if (b >= 1024 ** 4) return `${(b / 1024 ** 4).toFixed(2)} TB`;
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2)
    return `${(b / 1024 ** 2).toFixed(b >= 10 * 1024 ** 2 ? 0 : 1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

export default api;

/** Absolute URL for a backend path, using the axios base URL (W2.2.1). */
export const resolveApiUrl = (path: string): string => {
  if (/^https?:\/\//i.test(path)) return path;
  const base = api.defaults.baseURL ?? "/api";
  const origin = /^https?:\/\//i.test(base)
    ? new URL(base).origin
    : window.location.origin;
  return new URL(path, origin).href;
};

# API contract: what the frontend may call and what it gets back

Status: written 2026-12-15 from `frontend-production` at `c20ee65`. Every field, status and path below was read from `backend/app/` (routers and schemas). Where the frontend differs, it is marked **MISMATCH** and the task that fixes it is named.
Read this before writing any `fetch` or `api.*` call. If the backend changes, update this file in the same PR.

## 0. Conventions

- **Base URL.** All backend paths start with `/api`. The frontend builds them from `VITE_API_URL` (`web/src/lib/api.ts`, `API_BASE`). Same-origin default is `/api`.
- **Auth.** Every route except `POST /auth/verify-code`, `POST /auth/guest/login`, `POST /auth/refresh`, `GET /auth/bot/info`, and `/health*` needs `Authorization: Bearer <access_token>`. Streams need the signed `t` query token from `POST /playback/start` instead (section 4.7).
- **Device header.** Login and playback calls send `X-Device-Id` where the frontend does so. The backend allows this header in CORS (`backend/app/main.py`).
- **Error envelope.** FastAPI wraps errors as `{"detail": ...}`:
  - `detail` is a **string** for plain errors, for example `{"detail": "File not found"}`.
  - `detail` is an **object** with a `code` for typed errors, for example `{"detail": {"code": "DEVICE_LIMIT", "message": "...", "active": [...]}}`.
  - The frontend reads `response.data.detail` and checks `detail.code` (`web/src/lib/api.ts` lines 284 to 292 and 329 to 340). It does this correctly.
- **Rate limit.** HTTP 429 with header `Retry-After` (seconds) and detail `{"code": "RATE_LIMITED", "message": "...", "retry_after_seconds": N}` (`backend/app/ratelimit.py` 263 to 276).
- **Case and casing.** JSON keys are `snake_case`. The one exception is the refresh request, which also accepts `refreshToken` (`schemas.py` `RefreshTokenRequest`).

## 1. Shared shapes

### UserResponse (`schemas.py`)
```json
{ "id": 1, "telegram_id": 123, "username": "name" | null, "first_name": null, "last_name": null,
  "created_at": "2026-12-15T10:00:00Z", "last_active": "...", "role": "admin" | "guest" }
```
`role` fails closed: anything other than `"admin"` becomes `"guest"`.

### AuthResponse (verify-code and guest login)
```json
{ "access_token": "...", "refresh_token": "..." | null, "token_type": "bearer", "user": UserResponse }
```
Guests always get `refresh_token: null`.

### FileResponse (one library item)
```json
{ "id": 1, "user_id": 1, "folder_id": null, "file_id": "telegram-id", "file_unique_id": "...",
  "file_name": "Harbour Lights.mp4", "file_size": 123456, "mime_type": "video/mp4" | null,
  "file_type": "video", "duration": 5423.0 | null, "width": 1920 | null, "height": 1080 | null,
  "created_at": "...", "updated_at": "...",
  "thumbnail_url": "/api/stream/1/thumbnail" | null,
  "last_pos": 0, "completed": false }
```
Source: `services.py` `add_urls_to_file` (lines 42 to 70) and `schemas.py` `FileResponse`.
**Not sent, by design:** `stream_url`, `download_url`, `renditions`. `audio_tracks` and `subtitles` are always lists (never `null`). Both are live from W3.3.5 (section 8). Until the VPS has run `migrate_v2.py` and the probe backfill, `audio_tracks` is `[]` for old files and `subtitles` lists only sidecars added after the bot change.

### FileListResponse
```json
{ "files": [FileResponse], "total": 57, "page": 2, "per_page": 24 }
```
`page` is computed as `offset // limit + 1`. `per_page` equals `limit`.

## 2. Authentication

| Method and path | Auth | Request body | 200 response | Errors | Frontend caller |
|---|---|---|---|---|---|
| `GET /api/auth/bot/info` | none | none | `{"username": "botname", "name": "Bot Name" \| null, "server_version": "1.0.0"}` | 503 `"Bot is starting up. Try again shortly."` or `"Bot is not connected yet. Try again shortly."` (plain string detail) | `api.ts` 589 (`fetchBotInfo`), `FileBrowser.tsx` 145 |
| `POST /api/auth/verify-code` | rate limited by device | `{"code": "12345678"}` (exactly 8 digits) | `AuthResponse` | 400 `"Invalid or expired code"` (one generic message); 422 if the format is wrong; 429 `RATE_LIMITED` | `api.ts` 562 |
| `POST /api/auth/guest/login` | rate limited by device | `{"pin": "123456"}` (exactly 6 digits) | `AuthResponse` (no refresh token) | 401 `"Guest access is currently off"`; 401 `"Wrong PIN"`; 422; 429 `RATE_LIMITED` | `api.ts` 567 |
| `POST /api/auth/refresh` | none (refresh token in body) | `{"refresh_token": "..."}` (min 20 chars; `refreshToken` also accepted) | `{"access_token", "refresh_token", "token_type"}` | 401 `"Invalid refresh token"` or `"Refresh token has been invalidated"` | `api.ts` 383 (`refreshAccessToken`) |
| `GET /api/auth/me` | bearer | none | `UserResponse` | 401 | `api.ts` 580, `App.tsx` 130, `MediaPlayer.tsx` 283 |
| `POST /api/auth/logout` | bearer | `{}` | 204 (no body) | 401 | `api.ts` 605 |
| `POST /api/auth/logout-all` | bearer | none | (see `auth.py` 353) | 401 | not used by the frontend |

Rules the frontend must keep:
- Family codes: 8 digits, valid 5 minutes, one use (`LOGIN_CODE_TTL_MINUTES`). Guest PIN: 6 digits, valid 24 hours, play only.
- The login rate limit is 5 attempts per device per hour, plus 20 per IP per hour (HANDOFF). A 429 shows the server's `retry_after_seconds`.
- Tokens are stored under `access_token` and `refresh_token` (`localStorage`). Do not rename these keys.

## 3. Library (files)

| Method and path | Auth | Parameters or body | 200 response | Errors | Frontend caller |
|---|---|---|---|---|---|
| `GET /api/files` | bearer | query: `offset` (default 0), `limit` (1 to 100, default 24), `file_type` (`video`, `audio`, `document`, `image`), `search` (max 200 chars, filename contains), `folder_id` ignored | `FileListResponse` | 422 for a bad `file_type` | `api.ts` 740 (`fetchFiles`) **MISMATCH C1**: sends `page` and `per_page`, which the backend ignores. Fix in W2.1.1. |
| `GET /api/files/{id}` | bearer | none | `FileResponse` | 404 `"File not found"` | `api.ts` 750, `GlobalContextMenu.tsx` 173 |
| `GET /api/files/continue-watching` | bearer | query: `limit` (1 to 100, default 20) | `FileListResponse` with `page: 1` | 401 | `api.ts` 757. **The home screen no longer calls it (W-D5, W5.2.1). The route stays on the backend.** |
| `GET /api/files?watch=` | bearer | adds `watch`: `all` (default), `unwatched`, `in_progress`, `watched`. Works with `offset`, `limit`, `search`, `file_type`. Other values: 422 | `FileListResponse` | 401, 422 | W3.6.1 (live). Watch rules are in `BACKEND_V2_SPEC.md`. |
| `GET /api/files/counts` | bearer | `search`, `file_type` (same meaning as the list) | `{"all": n, "unwatched": n, "in_progress": n, "watched": n}` for the current user | 401, 422 | W3.6.2 (live). One aggregate query. Counts equal the list totals for each `watch` value. |
| `POST /api/files/{id}/progress` | bearer | `{"position": 123, "duration": 5423.0}` (`position` int ≥ 0; `duration` optional). `completed` is ignored. | `{"position", "duration", "completed"}` | 404 | `api.ts` 778 (`postProgress`) |
| `PUT /api/files/{id}/progress` | bearer | same | same | 404 | not used by the web app |
| `GET /api/files/{id}/progress` | bearer | none | `{"position", "duration", "completed"}` | 404 | not used by the web app |
| `DELETE /api/files/{id}` | **admin only** | none | `{"message": "File deleted successfully"}` | 404 `"File not found"`; 502 `{"code": "TELEGRAM_DELETE_FAILED", "message": "Could not delete the file from Telegram. Nothing was removed; please retry."}`; 500 `{"code": "DB_DELETE_FAILED", ...}` | Retained for API compatibility; the current web client uses the batch endpoint for single and multi-delete so both share one result contract. |
| `POST /api/files/batch-delete` | **admin only** | bare list `[1, 2, 3]` **or** `{"ids": [1, 2, 3]}`. 1 to 200 ids, positive, de-duplicated. | **200** when every file is deleted, **207** when any failed. Body: `{"deleted": [ids], "failed_telegram": [ids], "failed_db": [ids], "message": "Deleted 2 file(s), 1 Telegram failure(s)"}` | 422 for empty or non-positive ids; an id not in the library goes to `failed_db` | `api.ts` `deleteFiles`; the client handles both 200 and 207 result bodies, keeps failures retryable, and distinguishes Telegram from library failures. A Telegram message confirmed absent is treated as an idempotently completed delete. |

Notes:
- Ordering is `created_at DESC, id DESC`. Pagination is stable when timestamps tie.
- PLANNED additions to this table (subtitle route, audio fields) are in section 8. They are not live until their sub-task merges. The `watch` parameter and `GET /api/files/counts` are live (W3.6).
- `FileResponse.thumbnail_url` is the only correct thumbnail path. Do not build one (see section 4.6).

## 4. Playback, streaming and thumbnails

### 4.1 Start playback
`POST /api/playback/start`, bearer, body:
```json
{ "file_id": 1, "device_id": "abc12345-...", "device_label": "Chrome on Windows PC" }
```
- `device_id`: 8 to 64 characters, `^[A-Za-z0-9_-]+$`. `device_label`: up to 40 characters.
- **200** `PlaybackStartOut`: `{"stream_url": "/api/stream/1?t=...", "heartbeat_seconds": 20, "expires_in": 43200}`.
- **404** `"File not found"`.
- **403** `"Guest access has ended"`.
- **409** `{"detail": {"code": "DEVICE_LIMIT", "message": "Maximum concurrent playback devices reached", "active": [ActiveDeviceOut]}}`. The limit is household-wide (`MAX_PLAYBACK_DEVICES`, default 2).
- Frontend: `api.ts` 637 to 660 maps this; the token is read from the URL (`tokenFromStreamUrl`). **MISMATCH C8**: the frontend type declares `token` and `device_id`, which the backend does not send. Fix in W2.4.1.

### 4.2 Heartbeat, stop and session control
| Method and path | Body | Success | Errors |
|---|---|---|---|
| `POST /api/playback/heartbeat` | `{"device_id": "...", "file_id": 1}` (`file_id` optional) | 204 | **410** `{"code": "SESSION_ENDED", "message": "Playback session has ended"}`. The player treats 410 as a silent pause and renews (`MediaPlayer.tsx` 621). |
| `POST /api/playback/stop` | `{"device_id": "..."}` | 204 (always, even if the session was not yours) | 401 |
| `GET /api/playback/active` | none | `[ActiveDeviceOut]` where `ActiveDeviceOut = {"device_id", "label", "file_id" \| null, "role": "admin" \| "guest", "is_self": bool}` | 401 |
| `GET /api/playback/count` | none | `{"active": 1, "limit": 2}` | 401. Frontend treats 404 and 405 as "not available on an old server" (`api.ts` 721). |
| `DELETE /api/playback/{device_id}` | **admin only** | none | 204. Family kicks another device. | 401; 403 for a guest |

Rules: the heartbeat interval is `PLAYBACK_HEARTBEAT_SECONDS` (default 20, must be below the session TTL of 75). The frontend clamps the interval to 5 to 60 s.

### 4.3 Stream (media bytes)
`GET /api/stream/{file_id}?t=<stream token>` (no `Authorization` header on media elements).
- Supports `Range` (206 partial, 416 when out of range). Serves `Content-Range`, `Accept-Ranges`, `Content-Length`.
- Errors: 401 when the token is missing or invalid; **403** `{"code": "DEVICE_LIMIT", "message": "Playback session revoked or device limit reached"}`; **403** `{"code": "SESSION_INVALID", ...}`; 404 `"File not found"`; 503 `{"code": "STREAM_UNAVAILABLE", ...}`; 503 `{"code": "FILE_GONE", ...}`; 503 `{"code": "SIZE_UNKNOWN", ...}`.
- Never put the login token in a stream URL. Logs must not record the `t` query (HANDOFF rule).

### 4.4 Thumbnail
`GET /api/stream/{file_id}/thumbnail`, **bearer header** (`Authorization`), so the token never appears in an `<img src>`. Returns `image/jpeg` bytes, cached for 7 days (`Cache-Control: private, max-age=604800`). 404 `"Thumbnail not found"` or `"Thumbnail not available"`; 503 when Telegram is unreachable.
- Frontend: fetch with the axios client using `responseType: "blob"`, convert with `URL.createObjectURL`, revoke when evicted. Only when the Thumbnails setting is on (`hearth_thumbs`).
- **MISMATCH C2**: the frontend calls `/files/{id}/thumbnail`, which does not exist. Use `thumbnail_url` from the payload (W2.2.1).

### 4.5 Health
`GET /health` and `GET /health/ready` are for the VPS over SSH (loopback). The frontend must not call them. Caddy answers `/health*` with 404 from the public internet (`deploy/Caddyfile`, `respond @health 404`).

## 5. Routes that do not exist (the frontend must not call them)

| Called by | Path | Status |
|---|---|---|
| `MediaPlayer.tsx` 2032 (`prepareRenditions`) | `POST /api/files/{id}/prepare` | **Does not exist** (C4). Remove in W7.1.1. |
| `api.ts` 836 (`getThumbnailUrl`) | `GET /api/files/{id}/thumbnail` | **Does not exist** (C2). Use `thumbnail_url`. |

## 6. Rate limits and quotas (from HANDOFF and config)

| Rule | Value | Where |
|---|---|---|
| Family code login | 5 attempts per device per hour, plus 20 per IP per hour | `ratelimit.py` |
| Family code validity | 5 minutes, one use | `config.py` `login_code_ttl_minutes` |
| Guest PIN validity | 24 hours, play only | `config.py` `guest_pin_hours` |
| Concurrent playback devices | 2 (household-wide) | `config.py` `max_playback_devices` |
| Heartbeat | 20 s (5 to 120 allowed); session TTL 75 s (20 to 600) | `config.py` |
| Stream token | 12 hours | `playback.py` docstring, `stream_token_hours` |

## 7. How to check a change against this file

1. Find the path in the tables above. If it is not there, it is not an API the frontend may use.
2. Compare the request body with the schema in `backend/app/schemas.py`.
3. Compare every field you read with section 1 or the endpoint's row.
4. Add or update a fixture in `web/src/lib/__tests__/fixtures/contract/` (W3.1.1) and the test in W2.6.1.
5. Update this file in the same commit.

## 8. PLANNED routes and fields (not live until their sub-task merges)

Each item below is marked PLANNED. The frontend must not call it, and must not read the field, until the named sub-task has merged and the contract tests pass (W3.1.2 drift check). When an item ships, move it into sections 1 to 4 and remove its PLANNED mark in the same PR.

| Item | Status | Sub-task | Decision | Shape |
|---|---|---|---|---|
| `FileResponse.audio_tracks` | LIVE (W3.3.5) | W3.3.5 | W-D3 (approved), W-D21 track selection | List of `{"index": 0, "label": "English", "language": "eng" \| null, "codec": "aac", "channels": 2, "default": true}`. Empty list when unknown. One track renders one default **Original** radio. Multiple tracks render selectable entries. The browser native `audioTracks` list is used only when exposed; no server remux is performed. |
| `FileResponse.subtitles` | LIVE (W3.3.5) | W3.3.5 | W-D3, W-D22 English-only | The API sends English sidecar subtitles only. Accepted tags are `en`, `eng`, or English-readable labels. Hindi, Telugu, Japanese, and other languages are omitted. The player always renders **Off**; **English** is rendered only when at least one English subtitle exists. Embedded subtitle extraction is not enabled by this contract. |
| `GET /api/files/{id}/subtitles/{sub_id}` | LIVE (W3.3.5) | W3.3.5 | W-D3 (approved) | Bearer, admin and guest. 200 `text/vtt` (SRT converted to WebVTT on the server), `Cache-Control: private, max-age=3600`. 404 when the file or track is not found, when the track belongs to another file, or when the subtitle is over 1 MB. The frontend loads it as a blob URL for `<track>`. |
| `GET /api/stream/{id}?audio=N` | PLANNED, conditional | W3.3.5 | W-D21 option (b) only | Only if the owner approves a remux after the spike. Not planned otherwise. |
| Sidecar `.srt` and `.vtt` via the bot | PLANNED | W3.3.4 | W-D22, W-D23 (open) | Not an API route. A subtitle document sent as a reply to a video (or with the same base name) is stored as a subtitle of that video. |

Rules for the planned fields:
- Existing rows without data return empty lists, not errors.
- The stream token rules (section 4.3) do not change.
- No route in this section changes a status code that section 2 to 4 already defines.

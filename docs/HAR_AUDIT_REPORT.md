# HAR Audit Report and Fix Plan

Status: **audit and plan only.** No application code is changed on this branch. Fixes go to follow-up branches, one per item or group in §7.

## 0. Sources, conventions and limits

**Input.** `HAR-Analysis-ClaudeSafe` (sanitized pack, generated 2026-12-24 10:32 UTC): `network_detailed_sanitized.csv` (482 rows, 68 columns), `master_summary_sanitized.md`, `deep_analysis_sanitized.md`, `media_diagnostics_sanitized.md`, `errors_sanitized.json`, `domains_sanitized.json`, `redirects_sanitized.json`, `aggregates_sanitized.json`, `PRIVACY_AUDIT.md` (PASS, 0 findings).

**Code.** Repo `EaruvaTeja/TelePlay`. Line references are to `frontend-production` at `2414eb3`, which is the code the live site runs and the base of this report's PR. Re-check line numbers on the branch a fix is made from. (`main` has diverged from `frontend-production`: 258 commits exist only on production and 133 only on main.)

**Conventions.**
- `#n` is the `number` column of the CSV (request order in the HAR).
- Time is seconds from the first request (`t`), computed from the `started` column.
- **OBSERVED** means read directly from the sanitized data or the code. **HYPOTHESIS** means an inference, with a confidence level and the check that would confirm or refute it. Every claim in §1–§8 carries one of these labels.
- Hosts are aliases. `domain_001` carries every `/api/*` and `/api/stream/*` call. `domain_002` serves the page, JS, CSS, fonts and images. The analysis tool labels `domain_001` as "third_party_media_cdn_streaming" because it is a different origin from the page. That is a label about origin, not ownership. Its paths match the backend routes in this repo, so it is the app's own API host (HYPOTHESIS, high confidence; OBSERVED that the paths match).

**Limits of the data.** The pack has no response bodies, no request bodies, no response headers beyond the flags listed in the CSV, no TLS details (all TLS columns are empty), no console output, no player state and no server-side timing. Anything that depends on those is marked as a hypothesis and listed in §8.

---

## 1. Executive findings

### 1.1 Capture overview [OBSERVED]

| Metric | Value | Source |
|---|---:|---|
| Requests | 482 | summary |
| Capture span | 998.7 s | aggregates `wall_seconds` |
| Peak / average concurrency | 46 / 2.69 | aggregates |
| Page documents | 3 (`page_01` 0–63 s, `page_02` 66–850 s, `page_03` 861–997 s) | CSV `page_alias` |
| Connections | 1 (`conn_0001`) | CSV |
| Protocols | `domain_001` HTTP/2 (409 responses, 10 without protocol); `domain_002` HTTP/3 (63) | CSV `http_version_resp` |

### 1.2 Resource mix [OBSERVED]

| Resource type | Count | Median ms | p95 ms |
|---|---:|---:|---:|
| xhr | 225 | 1695 | 3473 |
| media | 95 | 5559 | 69545 |
| preflight (OPTIONS) | 76 | 168 | 320 |
| script | 33 | 68 | 161 |
| fetch | 23 | 1732 | 3619 |
| font | 9 | 50 | 147 |
| other / stylesheet / image / document | 21 | 44–98 | 95–328 |

Methods: GET 323, POST 83, OPTIONS 76.

### 1.3 Third-party share and bandwidth [OBSERVED]

- Cross-origin share: `domain_001` 419 of 482 requests (87%). It is the only other origin.
- Bytes: aggregates report 367.4 MB of decoded content. Media stream responses delivered 346.9 MiB (about 363.7 MB, CSV `response_content_size`). That is about 99% of the content and the main bandwidth contributor. Every other resource type together is under 21 MB.
- The "bytes" columns in the summary markdown read 0 because the CSV `response_body_size` and `transfer_size` are 0 for most rows. Use `response_content_size` for volume.

### 1.4 Latency [OBSERVED]

| Scope | p50 | p95 | p99 | max |
|---|---:|---:|---:|---:|
| All requests (`duration_ms`) | 1,642 ms | 36,849 ms | 69,041 ms | 274,617 ms (#153) |
| API non-stream GET/POST (186 requests) | `wait` 1,761 ms; total 1,858 ms | 3,450 ms (wait) | – | – |
| OPTIONS preflight (76) | 168 ms | 320 ms | – | – |
| Static from `domain_002` (63) | 62 ms | 161 ms | – | 386 ms |
| Stream 206 (85): time to first byte (`wait_ms`) | 3,314 ms | 5,489 ms | – | 8,372 ms |
| Stream 206 (85): transfer (`receive_ms`) | 5,021 ms | – | – | 272,657 ms (#153) |

### 1.5 Red flags [OBSERVED]

- **422 on every `GET /api/files/counts`:** 18 of 18 (#32, #74, #98, #101, #366, #370, #375, #377, #381, #383, #387, #389, #392, #394, #401, #403, #441, #477). See §4 F-1.
- **Media stalls:** 43 of 85 stream responses (51%) were cut short by the client (41 partially, 2 with no bytes); 10 more (`status 0`) were cancelled before headers. See §5.
- **Session churn:** 14 starts and 23 stops on `/api/playback/*`. The start/stop pairs repeat about every 22 s from t≈547 s. See §4 F-3.
- **Stream concurrency:** up to 9 media requests in flight at once (t=690.8 s) and up to 4 different media files open at the same moment within `page_02` (t=665 s). See §5.
- **Slow login check:** `verify-code` p50 3,435 ms (5 calls: 3 × 400, 2 × 200).
- **No 5xx** responses, **no redirects**, **no mixed content**, **no cookies**.

---

## 2. Duplicate and redundant requests

### 2.1 Repeated endpoints [OBSERVED]

| Endpoint (sanitized) | Calls | Notes |
|---|---:|---|
| `GET /api/playback/count` | 46 | Polled on a fixed cadence. Median spacing 21.7 s (see §2.3). |
| `POST /api/files/{id}/progress` | 25 | Every ~10 s during playback. Median 2,665 ms, p95 11,036 ms, max 22,782 ms. |
| `POST /api/playback/stop` | 23 | 23 stops for 14 starts. See §4 F-3. |
| `GET /api/files/counts` | 18 | Nine logical requests, each sent twice. See §2.2. |
| `GET /api/files` (`limit,offset`) | 17 (+5 with other query names) | 10 of them in t=57–110 s on the first page load. |
| `POST /api/playback/start` | 14 | Includes restarts after reconnect; see §4 F-3. |
| `POST /api/playback/heartbeat` | 9 | Gaps of 46–68 s in 4 of 8 intervals (§4 F-9). |
| `GET /api/files/{num}` | 7 | Median 2,737 ms. |
| `GET /api/[redacted]/bot/info` | 6 | p50 151 ms but p95 1,160 ms. |
| `POST /api/[redacted]/verify-code` | 5 | 3 × 400 (wrong code), then 2 × 200. Expected user behaviour. |

### 2.2 Retry pairs on `/api/files/counts` [OBSERVED, HYPOTHESIS-confirmed by code]

The 18 counts calls come in nine pairs. Each pair is 2.5–3.3 s apart, about one request duration plus a short delay:

| Pair (t, s) | Gap |
|---|---|
| 60.6 → 63.2 | 2.6 |
| 68.0 → 70.5 | 2.5 |
| 748.5 → 751.4 | 2.9 |
| 761.1 → 763.8 | 2.7 |
| 787.1 → 789.8 | 2.7 |
| 798.1 → 800.8 | 2.7 |
| 830.8 → 833.4 | 2.6 |
| 924.6 → 927.1 | 2.5 |
| 738.0 → 741.3 | 3.3 |

Code: `web/src/lib/api.ts:815–822`. `useFileCounts` sets `retry: 1`, so a 422 is retried once. A 422 is a client-side error that cannot succeed on retry. **HYPOTHESIS (high confidence):** the pairs are the original call and the single retry.

### 2.3 Polling cadence [OBSERVED]

- `GET /api/playback/count`: 46 calls, spacing ≈ 21.7 s over the whole session (t=60.5 → 997.2 s). Code: `web/src/lib/api.ts:1026–1037` (`usePlaybackCount`) sets `refetchInterval` to 20 s while the page is visible. The observed spacing is 20 s plus the ~1.6 s response time.
- `POST /api/files/{id}/progress`: 25 calls at a 10-s cadence while playing (for example 207, 217, 227, 237 s). Code: `web/src/components/MediaPlayer.tsx:2097–2102` saves every 10 000 ms while `playingRef` is true, and skips a save only when the position has moved less than 1 s.
- `POST /api/playback/heartbeat`: 9 calls, expected every 20 s (server default `playback_heartbeat_seconds` = 20, `backend/app/config.py:123`). Intervals were 20, 20, 20, 20 and 47, 46, 68, 54 s (§4 F-9).

### 2.4 Same-key bursts [OBSERVED]

- 24 pairs of identical (method, path, query-names) calls were re-issued within 3 s of the previous one. The counts pairs account for 9 of them (§2.2).
- `GET /api/files` with `limit,offset,param_1` (3 calls) and `limit,offset,sort` (2 calls) fired at t≈88–101 s, right after the first page load. The query-name `param_1` is a sanitizer placeholder; its real meaning is unknown (§8).
- Ten `GET /api/files` calls fired in t=57–110 s, before any user action in the data.

**HYPOTHESIS (medium):** the library query is started from several effects or from query-key changes during page load (search, sort, filter, or first-page prefetch), so the same list is fetched more than once. Confirm with React Query Devtools or a `console.count` in `useLibraryQuery`.

### 2.5 Wasted bytes and time

- Duplicate counts: 9 × (422 response + 1.6–2.3 s) ≈ 15 s of wall-clock across the session, none of it useful.
- Polling: 46 × 1.6 s of backend time on a count query that changes rarely.
- Progress: 25 writes at p50 2.7 s. Each save is a database write.
- Stops: 9 extra stops beyond the 14 starts (§4 F-3).

---

## 3. API audit

### 3.1 Top endpoints by count, duration and errors [OBSERVED]

| Endpoint | Count | p50 total ms | p95 ms | max ms | Errors |
|---|---:|---:|---:|---:|---|
| `/api/stream/{num}` (GET) | 95 | 5,559 | 69,545 | 274,617 | 10 × status 0 |
| `/api/stream/{num}/thumbnail` (GET) | 62 | 166 | 335 | 552 | none |
| `/api/playback/count` | 46 | 1,693 | 2,162 | 12,264 | none |
| `/api/files/{num}/progress` (POST) | 25 | 2,665 | 11,036 | 22,782 | none |
| `/api/playback/stop` | 23 | 1,733 | 3,620 | 3,854 | none (204) |
| `/api/files` (GET) | 22 | 3,172 | 3,692 | 3,834 | none |
| `/api/files/counts` | 18 | 1,690 | 1,996 | 2,286 | 18 × 422 |
| `/api/playback/start` | 14 | 2,118 | 4,193 | 4,442 | none |
| `/api/playback/heartbeat` | 9 | 1,660 | 3,867 | 5,298 (#192) | none (204) |
| `/api/files/{num}` (GET) | 7 | 2,737 | 3,317 | 3,448 | none |
| `POST /api/files/{id}` | 6 | 2,450 | 2,571 | 2,596 | 6 × 207 (partial success) |
| `/api/[redacted]/verify-code` (POST) | 5 | 3,435 | 4,226 | 4,414 (#11) | 3 × 400 |
| `/api/[redacted]/me` | 4 | 1,725 | 1,829 | 1,837 | none |

### 3.2 Slow and sequential calls [OBSERVED]

- **Every API call waits about 1.6–1.8 s before the first byte.** The median `wait_ms` across all 186 non-stream calls is 1,761 ms. The preflight for the same host is answered in 168 ms (median), so the network round trip is around 150 ms. The extra ~1.5 s is spent on the server after the proxy.
- The `/counts` call returns 422 and still takes 1.5–2.3 s. A validation error should return in milliseconds, so the time is spent before the handler runs.
- **HYPOTHESIS (high confidence), F-4:** `get_current_user` runs `select(User)` on every authenticated request (`backend/app/auth.py:438`), and `get_db` opens a new session for every request (`backend/app/database.py:89–99`). Together these add one database round trip (plus connection setup if the pool is cold) to every call, including the ones that then fail validation. Confirm by timing `get_current_user` and `get_db` on the VPS, or by the `Server-Timing` header once it is deployed (§7 F-4).
- Playback start: total p50 2,118 ms (p95 4,193 ms). A stream request follows about 4 s after a start (for example start at 117 s, first stream request at 121 s).

### 3.3 Error distribution [OBSERVED]

| Class | Count | Where |
|---|---:|---|
| 2xx | 392 | 200 (268), 204 (33), 206 (85), 207 (6) |
| 3xx | 59 | all 304 (static only) |
| 4xx | 21 | 422 (18, `/counts`), 400 (3, `verify-code`) |
| 5xx | 0 | – |
| 0 / no response | 10 | all `/api/stream/{num}` |

### 3.4 Auth and session [OBSERVED / HYPOTHESIS]

- No 401 or 403 in the data. The session did not expire in a way the capture shows.
- `/api/[redacted]/logout` (POST, 204 response) and `/api/[redacted]/me` (4 calls, 200) are present.
- Cookies: 0 sent, 0 set. This fits a bearer token in the `Authorization` header. OBSERVED that `Authorization` is allowed by the backend's CORS config (`backend/app/main.py:208–215`); **HYPOTHESIS (high confidence)** that the frontend sends it on API calls, because the preflights are needed only for non-simple headers.
- The heartbeat gaps (§4 F-9) can let a session lapse; the code renews on 410 (heartbeat interval at `MediaPlayer.tsx:1188`).

### 3.5 Caching on API responses [OBSERVED]

- Every API response (186) has no `Cache-Control` recorded in the CSV. Thumbnails are the exception (below).
- Thumbnails: 62 GET responses with `private, max-age=604800` (7 days). Good.
- `/api/stream/…` probes (`bytes 0-262143`) carry `private, no-store` (17 responses). These cannot be cached by the browser. Stream bodies carry `private, max-age=0`.

---

## 4. Failures and bug hypotheses

Each item lists evidence, a root-cause hypothesis, confidence, and what would confirm it. Fix items are in §7.

### F-1 `GET /api/files/counts` returns 422 on every call [OBSERVED; cause HYPOTHESIS]

- **Evidence:** 18 of 18 calls return 422, with no query parameters sent (`query_count` = 0 for all 18; #32, #74, #98, #101, #366, #370, #375, #377, #381, #383, #387, #389, #392, #394, #401, #403, #441, #477). Each is retried once (§2.2). The HAR has no response body, so the 422 detail is not in the data.
- **Current code cannot produce this.** `get_file_counts` (`backend/app/routers/files.py:361–386`) takes only optional query parameters and an authenticated user. A request with no parameters should return 200.
- **Root-cause hypothesis (medium-high confidence):** the **live backend predates the counts endpoint**. The `/counts` route was added on 2026-12-16 (commit `c6b7966`, W3.6.2). Before that, `/{file_id}` (`files.py`) would match `counts` and fail integer validation, returning 422 with `loc: ["path", "file_id"]`. Supporting facts:
  1. The frontend calls `/files/counts` (`web/src/lib/api.ts:810`), added in `598e6a4` on 2026-12-16, so the frontend and the live backend disagree.
  2. HANDOVER `B-32` says the VPS backend redeploy is still pending ("Full server-side paging needs the VPS backend redeploy … deferred until repo work is complete").
  3. The HAR API responses carry no `Server-Timing` header (`server_timing_present` = 0 for all `domain_001` rows). That header was added in PR #149, merged today and not yet deployed.
  4. The endpoints that *are* in the HAR (batch-delete with 207, playback count, heartbeat) all date from 2026-12-13 (`3c8f180`), so a build between 13 and 16 December fits the data.
- **Confirm:** `curl -s https://<API_HOST>/openapi.json | grep -c '/api/files/counts'` returns 0 on the live server; or a request with a valid token returns 422 with `"loc":["path","file_id"]`. Do not paste tokens anywhere.
- **Impact:** the watch-filter chip counts fail. The frontend retries once and then has no counts (`web/src/lib/api.ts:815–822`).

### F-2 Stream responses are cut short by the client; the browser re-requests [OBSERVED]

- **Evidence:** 43 of 85 206 responses delivered less than the requested range (41 partially, 2 with zero bytes), and 10 responses have status 0. Truncated responses delivered 88.3 MiB against 467.2 MiB requested. Examples: #148 (32 KiB of a 16 MiB range), #158, #160, #161, #166; #165 (status 0, 2,007 ms).
- The requested windows are 16 MiB (`bytes N-(N+16777215)`). The backend's maximum window is `MAX_WINDOW = 16 * 1024 * 1024` (`backend/app/routers/streaming.py:104`).
- **Hypothesis (high confidence):** the browser's media pipeline opens a 16 MiB range and aborts it when it has enough data, or when it seeks or reconnects. Each new range costs a new first-byte wait (median 3.3 s, §1.4).
- **Confirm:** in the browser, watch Network for aborted requests and the `video.buffered` ranges over time.

### F-3 Playback session churn: stop and start on every reconnect [OBSERVED; cause in code]

- **Evidence:** 14 starts and 23 stops. Starts at t = 117, 139, 412, 434, 525, 547, 551, 574, 598, 620, 636, 639, 662, 684 s. Stops at 139, 406, 406, 434, 520, 520, 547, 547, 547, 573, 596, 596, 620, 634, 634, 639, 639, 660, 660, 684, 707, 707, 850 s. From t≈547 s the start/stop pairs repeat about every 22 s.
- **Cause in code:** the playback-start effect returns a cleanup that calls `stopPlaybackRequest(deviceId)` (`web/src/components/MediaPlayer.tsx:1171–1176`). Its dependency list includes `attempt`, so every reconnect (the reconnect timer `setAttempt(a => a + 1)` at line 1161, and the manual retry at line 1211) sends a stop and then a new start. A second effect also sends a stop on unmount (`MediaPlayer.tsx:1178–1180`), so closing the player can send two stops.
- **Root-cause hypothesis (high confidence):** the reconnect loop. Buffering for 20 s counts as a dropped stream (`STALL_RECONNECT_MS = 20000`, `MediaPlayer.tsx:329`). The reconnect restarts the playback session, which the cleanup turns into a stop and a start. Each cycle lasts roughly 20 s of stall plus ~2 s of start, which fits the 22 s spacing.
- **Confirm:** correlate the stop/start times with `waiting` events in the browser (the diagnostic page in `tools/playback-check` on branch `u3-1-laptop-playback` records these).

### F-4 Every API call has a ~1.5 s server-side floor [OBSERVED; cause HYPOTHESIS]

- **Evidence:** §3.2. The non-stream API `wait` median is 1,761 ms; the OPTIONS preflight is 168 ms; the static host is 62 ms. The 422 path has the same floor.
- **Hypotheses (confidence in brackets):**
  1. Per-request database work in auth: `select(User)` on every call (`backend/app/auth.py:438`) [high].
  2. A new database session for every request (`backend/app/database.py:89–99`) plus connection setup on a cold pool [medium].
  3. Latency from the VPS to Neon (the deployment notes say the VPS reaches Neon through an IPv6/NAT64 path with WARP for IPv4; `docs/v2/DEPLOY.md:130`) [medium].
- **Confirm:** `Server-Timing` (PR #149) once deployed; time the auth query and the handler separately on the VPS; check Neon's query latency.

### F-5 Progress saves are frequent and slow [OBSERVED]

- **Evidence:** 25 POSTs at 10-s spacing during playback (207–422 s, then 545, 591, 596 s). p50 2,665 ms, p95 11,036 ms, max 22,782 ms.
- **Cause in code:** `MediaPlayer.tsx:2097–2102` saves every 10 s while playing. The position check only skips saves that move less than 1 s.
- **Hypothesis (medium):** each save is an upsert plus a recalculation of the "95% completed" rule on the server (`api.ts:896` says the server owns that rule). The slow tail (up to 23 s) suggests the write waits on a database lock or a cold connection, which fits F-4.

### F-6 Stream concurrency: several files open at once in one page [OBSERVED; cause HYPOTHESIS]

- **Evidence:** all 95 stream requests belong to `page_02` (t 66–850 s). Five distinct file sizes appear: 1,457,243,978 bytes (23 requests), 1,808,780,382 (8), 1,917,268,883 (30), 1,965,389,668 (15), 1,971,058,720 (9). Up to four different files were in flight at the same moment (t=665 s: sizes 1,808,780,382; 1,917,268,883; 1,965,389,668; 1,971,058,720). Up to 9 media requests overlapped (t=690.8 s).
- **Hypotheses:**
  1. The previous media request is not cancelled when the player switches files, so old ranges keep draining Telegram bandwidth [medium].
  2. The same file is reopened by the reconnect loop while the old request is still open, so requests stack up [medium].
  3. The "minimized mini bar" keeps the `<video>` alive (`MediaPlayer.tsx:3746`), so a second element could hold a stream open [low; one `<video>` element exists in the code].
- **Confirm:** log `video.currentSrc` and `loadstart` / `emptied` events with timestamps; check the Network tab for unfinished requests after a file change.
- **Impact:** the shared Telegram download rate is split across the concurrent streams. See §5.

### F-7 Playback quality setting does nothing [OBSERVED in code]

- `switchQuality` only stores the setting (`MediaPlayer.tsx:2679–2682`). The stream URL is built from the file id and the audio index only (`MediaPlayer.tsx:1120–1125`). Auto and Original request the same file.
- This matters for slow links: the user has no lower-bitrate option.

### F-8 Playback never offers a smaller stream, and HEVC and AC-3 fail silently [carried from U3.1]

- Already recorded in U3.1 (PR #154; B-2 and B-30). Relevant here because the stream is always the original file and the laptop browser may be unable to play it. HAR shows no decode errors (the HAR cannot show decoder state), so this is not confirmed for these files.

### F-9 Heartbeat gaps of 46–68 s [OBSERVED; cause HYPOTHESIS]

- **Evidence:** heartbeat times 161, 208, 228, 274, 294, 314, 382, 402, 456 s. Gaps 47, 20, 46, 20, 20, 68, 20, 54 s. The heartbeat should be every 20 s (server default `playback_heartbeat_seconds` = 20, `backend/app/config.py:123`; the value sent to the client comes from `heartbeat_seconds` in the start response, `backend/app/schemas.py:194`).
- **Hypotheses:** (a) heartbeats stop while the stream is stalled, because the code heartbeats only while `isPlaying` (the guard at `MediaPlayer.tsx:614–615`; the interval is at line 1188); (b) browser timers are throttled in background tabs; (c) the request was queued behind the 16 MiB media requests on the same HTTP/2 connection (`conn_0001`).
- **Impact:** a gap longer than the server's session TTL forces a 410 and a renewal (`MediaPlayer.tsx:1188` area), which causes an extra start. That is one source of the churn in F-3.

### F-10 Duplicate `POST /api/files/{id}` with 207 [OBSERVED; identity HYPOTHESIS]

- 6 calls return 207 Multi-Status (partial success). The only 207 path in the backend is batch delete (`backend/app/routers/files.py:625`, `642`, `722`), called from the frontend as `POST /files/batch-delete` (`web/src/lib/api.ts:892`). The sanitized path shows `/api/files/{id}`, so the templating hides the real name.
- A 207 means some files failed to delete on Telegram. The user should see which ones; the code reports the Telegram reason (commit `6dee017`, U2.5.3 partial delete reporting).
- **Confirm:** response body (not in the pack).

### F-11 Login code check is slow [OBSERVED]

- `verify-code` p50 3,435 ms (400 in 2.0–4.4 s; 200 in 3.4–3.5 s). Expected cost: one user lookup and one code check (F-4 applies). Wrong codes (3 × 400) are user error, not a bug.

### F-12 Startup burst on the first page load [OBSERVED]

- In `page_01` and the first part of `page_02` (t=57–110 s): 10 library fetches, 4 playback-count polls, the static assets and the initial `me` and `bot/info`. Library fetches take ~3.2 s each, so the first screen is blocked on the library for several seconds.

---

## 5. Media and streaming diagnostics

### 5.1 Patterns [OBSERVED]

- **Manifests and segments:** none. The stream is a single progressive file served by byte range (`manifest_url_count` = 0, `segment_url_count` = 0). HLS/DASH tuning does not apply. Chunk size is set by the backend's 16 MiB window.
- **Range shapes** (CSV `content_range_shape`): 85 `bytes-range` responses; 10 with no range response (status 0).
- **Three request kinds per file open** (for example the 1,457,243,978-byte file, #148–#161): a 256 KiB head probe (`bytes 0-262143`, `no-store`), a short tail read (`bytes 1457225728-1457243977`, ~18 KB, the end of the file; HYPOTHESIS: the container's index), and 16 MiB body windows starting at offset 32768. The pattern is consistent with the browser's demuxer reading the container (HYPOTHESIS, medium confidence).
- **Complete 16 MiB windows:** 16 of 85. Their transfer time: p50 40.3 s, p95 67.0 s, max 74.1 s. Throughput per window: p10 2.26 Mbps, p50 3.33 Mbps, p90 6.36 Mbps.
- **Time to first byte** of stream responses: p50 3.3 s, p95 5.5 s, max 8.4 s. This is before any data arrives, so it is added to every restart.

### 5.2 Stalls and gaps [OBSERVED]

- Gaps between stream requests are small for the head/tail probes but large for body windows. The longest body window took 274.6 s (#153). Sixteen windows took 38–103 s (#173, #204, #243, #275, #281, #282, #292, #302, #340, #343, #344, #345, #357, #364, #369, #378).
- **Repeated fetches:** the same file receives repeated head probes (`bytes 0-262143`) over time (for example the 1,917,268,883-byte file at 435.8, 513.2, 526.6, 538.9 and 546.5 s: #239, #254, #263, #267, #270). Each reopen of a file repeats the probe and the tail read.
- **Status 0 (10 responses):** #165, #231, #241, #247, #266, #335, #338, #341, #360, #372. Durations 0.8–2,007 ms. Consistent with the browser cancelling a request before headers (seek, file switch, or reconnect).

### 5.3 Throughput and what it means [OBSERVED + HYPOTHESIS]

- Measured delivery rate for complete windows: 2.3–6.4 Mbps (p10–p90), median 3.3 Mbps.
- The file sizes (1.46–1.97 GB) and their durations are not in the pack, so the bitrate cannot be computed exactly. If a film runs 100–120 minutes, its average bitrate is roughly 1.6–2.7 Mbps. The median delivery rate is only 1.2–2× that, and it is shared by every concurrent stream (F-6).
- **HYPOTHESIS (medium-high confidence):** the stalls come from insufficient delivery throughput from the Telegram side (about 3–4 Mbps per stream), made worse by concurrent streams and by aborted windows that restart the first-byte wait.
- **Confirm:** measure `wait` and `receive` for one stream on the VPS with no other traffic; record the file's duration and bitrate with `ffprobe`.

### 5.4 Bitrate and resolution hints [OBSERVED]

- `bitrate_hints` is empty in the aggregates; no resolution or codec data is in the pack. Codec support is covered by U3.1.

---

## 6. Caching, security, protocol and third-party

### 6.1 Caching [OBSERVED]

| Item | Observed | Notes |
|---|---|---|
| Static `domain_002` | 59 × 304, 4 × 200 | 59 revalidations. No `ETag` or `Last-Modified` recorded for the 304s (see §8). |
| `index.html` (`/`) | `public, max-age=0, must-revalidate` (4) | Correct for an HTML entry point. |
| Hashed assets (`/assets/*`: 33 JS, 6 CSS) | No `Cache-Control` recorded for the 59 static `(none)` rows | 30 JS assets come back as 304. Hashed assets should be `immutable`. |
| Fonts (9), logo (4), favicon (3), backgrounds (5) | 304 (most) | Revalidated on every load. |
| Thumbnails | `private, max-age=604800` (62) | Good. |
| API JSON (186) | No `Cache-Control` recorded | Revalidation not possible without ETag; each read goes to the server. |
| Stream head probes | `private, no-store` (17) | Browser cannot reuse the head bytes. |

### 6.2 Security headers by host [OBSERVED]

| Host | CSP | HSTS | X-Frame-Options | X-Content-Type-Options |
|---|---:|---:|---:|---:|
| `domain_001` (API and media, 419) | 190 | 347 | 409 | 409 |
| `domain_002` (page and assets, 63) | 0 | 0 | 0 | 4 |

- **The page host (`domain_002`) shows no CSP, HSTS or frame protection in the HAR** on the 4 responses that carry headers. The 59 revalidations (304) may not record headers, so this is not conclusive (§8). Confirm with `curl -I` on the page URL.
- `domain_001` (the API) has all four headers on most responses.

### 6.3 Protocol [OBSERVED]

- `domain_001`: HTTP/2 (409) and 10 with no protocol recorded (the status-0 responses).
- `domain_002`: HTTP/3 (63). No HTTP/1.1 in the pack.
- Compression: `br` on 3 responses; the aggregates report 0 compressed entries. This is inconsistent and should be checked (§8).

### 6.4 TLS and certificates [NOT IN DATA]

- Protocol, cipher, issuer, and days-remaining columns are all empty. No certificate warning is observable from this pack. Check with `openssl s_client` and the browser security panel.

### 6.5 Cookies [OBSERVED]

- 0 cookies sent, 0 set, 0 flagged. Auth is not cookie-based in this capture. **OBSERVED in code:** the access token is stored in `localStorage` under `access_token` (`ACCESS_KEY` and the write helper in `web/src/lib/api.ts:237–258`); the player reads it at `MediaPlayer.tsx:932` and `:1148`. Anything that runs script on the page can read it, so any XSS would expose the token. The fix is outside this audit (FP-19).

### 6.6 Mixed content and redirects [OBSERVED]

- Mixed content: 0. Redirects: 0.

### 6.7 Third-party cost [OBSERVED]

- The only other origin is the API and media host (`domain_001`), which is the app's own backend (§0). The capture contains no other hosts.
- CORS preflights for that origin: 76 (§6.8).

### 6.8 CORS preflights [OBSERVED + code]

- 76 OPTIONS requests. Each request with a non-simple header (the `Authorization` header is allowed in `backend/app/main.py:208–215`) triggers a preflight.
- Thumbnails: 62 GET and 43 OPTIONS. Browsers cache preflight results per URL (HYPOTHESIS, high confidence, browser behaviour), and each thumbnail has its own URL, so most thumbnails need their own preflight.
- `CORSMiddleware` is not given `max_age`, so Starlette's default (600 s, confirmed on the installed version 0.41.3) applies. Preflights are cheap (168 ms median) but add a round trip per thumbnail.

---

## 7. Prioritised action plan

Severity: **P0** = breaks or visibly degrades playback, or is wrong for every user now. **P1** = significant waste or a user-visible bug with a clear fix. **P2** = optimisation or hardening.

Each item has an ID (FP-n), the problem with evidence, the fix, the files and lines to change, why it helps, and how to verify it. Items marked **owner** need a VPS or Cloudflare action, and per the standing rules they wait for owner approval.

### P0

**FP-1 Stop the reconnect churn (stop and start on every retry).** [F-3]
- *Problem:* 14 starts and 23 stops; the reconnect loop sends a stop and a start each cycle, and close sends two stops.
- *Fix:* in `web/src/components/MediaPlayer.tsx`, remove `attempt` from the cleanup-dependency list that calls `stopPlaybackRequest` (lines ~1171–1176). Send stop only on unmount or when the file or device actually changes. Dedupe the unmount stop with the cleanup stop (lines ~1178–1180) so one close sends at most one stop. On a retry, re-use the existing session (heartbeat) or call start without a stop.
- *Why:* removes the extra stop/start round trips (about 2 s each: medians 1.7 s for stop, 2.1 s for start) and the server-side session churn.
- *Verify:* in a browser test, starts:stops ≈ 1:1 across a forced reconnect; zero stop requests during a retry; one stop per close.

**FP-2 Abort the previous media request on every source change; limit to one stream per page.** [F-6, F-2]
- *Problem:* up to four files in flight at once; 43 truncated windows; 10 cancelled requests.
- *Fix:* in `MediaPlayer.tsx`, on file or attempt change, detach the old source (`video.removeAttribute('src'); video.load();`) before setting the new one, so the browser drops the old range requests. Log `loadstart`/`emptied` with the `currentSrc` for diagnosis. Remove any second media element that may hold a stream (the mini bar uses the same element; confirm).
- *Why:* stops old streams from splitting the Telegram bandwidth; reduces wasted Telegram fetches.
- *Verify:* Playwright with a local range server (the U3.1 harness, `web/e2e/visual/media.audit.u31.spec.ts`): count concurrent `/api/stream` requests per page; expect ≤ 2 (one active plus one probe) during file switches.

**FP-3 Cut first-byte latency on the stream path.** [F-4, §5.1]
- *Problem:* stream time to first byte is p50 3.3 s; each restart pays it again.
- *Fix (investigate first):* measure `get_current_user` and the stream lookup on the VPS. Candidate changes, in order of expected gain: (a) cache the user row for the token's lifetime, or verify the token version from the token claims and skip the `select(User)` on every request (`backend/app/auth.py:438`, `backend/app/routers/streaming.py`); (b) keep the Telegram client warm and reuse the first chunk (the `PREFETCH_CHUNKS` setting in `backend/app/streaming.py:61`).
- *Why:* every start and reconnect pays this cost; the 1.5 s floor also applies to every other call.
- *Verify:* `Server-Timing` (PR #149) and the `stream start … first_byte=` log line on the VPS: p50 first byte under 1 s for a warm stream. **Owner** deploy required.

**FP-4 Confirm and fix the live backend version (422 on `/counts`).** [F-1]
- *Problem:* `/api/files/counts` returns 422 on the live site; the code is correct; the live server predates the route.
- *Fix:* **owner** redeploy the backend (per HANDOVER B-32). Before that, confirm the cause with the `openapi.json` check in F-1. Nothing to change in code on this branch.
- *Verify:* `curl` the counts endpoint → 200 with `{all, unwatched, in_progress, watched}`; the Server-Timing header is present on stream responses.

### P1

**FP-5 Do not retry 4xx responses on counts.** [F-1, §2.2]
- *Problem:* each counts call is sent twice (nine retries).
- *Fix:* `web/src/lib/api.ts:821` — change `retry: 1` to a function that retries only 5xx or network errors once (`retry: (n, err) => n < 1 && !(axios.isAxiosError(err) && err.response && err.response.status < 500)`).
- *Verify:* a 422 produces one request; a 503 still retries once.

**FP-6 Slow the playback-count poll and stop it when idle.** [§2.3]
- *Problem:* 46 polls at 20 s; each costs ~1.6 s of server time and a DB read.
- *Fix:* `web/src/lib/api.ts:1026–1037` — raise `refetchInterval` to 60 s, or stop polling when no playback is active, or fold the count into the heartbeat response.
- *Verify:* ~15 polls per 15 min instead of ~45; the count still updates within a minute.

**FP-7 Save progress less often and only when it matters.** [F-5]
- *Problem:* 25 writes every 10 s; p50 2.7 s; tail 23 s.
- *Fix:* `web/src/components/MediaPlayer.tsx:2098–2100` — change the 10-s interval to 30 s. Keep the existing unmount save (line 2104), the `pagehide` and hidden-tab flush (around lines 2112–2118) and the 60-s pause save (`PAUSE_SAVE_MS`, lines 2106–2110). Add an immediate save on seek. Keep the 1 s position check.
- *Verify:* writes per 10 min of playback drop from 60 to 20; resume position still correct after reload.

**FP-8 De-duplicate library fetches on page load.** [§2.4, F-12]
- *Problem:* 10 `/api/files` calls in ~50 s on first load; 24 same-key pairs within 3 s.
- *Fix:* find the effects or query-key changes that refetch; use a single query per (sort, search, filter) and `placeholderData` for the first page; verify with React Query Devtools.
- *Verify:* first-load `/api/files` count ≤ 2; no same-key repeat within 3 s without a user action.

**FP-9 Explain and fix the heartbeat gaps.** [F-9]
- *Problem:* 4 of 8 gaps are 46–68 s instead of 20 s.
- *Fix:* confirm the cause first (stalled-stream blocking, background throttling, or HTTP/2 queueing). If stream queuing is the cause, move the heartbeat to its own timer that does not wait for media, and make sure the server TTL is longer than two heartbeat intervals. Check the heartbeat effect around `MediaPlayer.tsx:1188`.
- *Verify:* heartbeat gaps ≤ 25 s in a 10-minute playback test; no 410 during playback.

**FP-10 Make the quality setting do something, or hide it.** [F-7]
- *Problem:* Auto and Original request the same stream.
- *Fix:* either hide the quality control until a lower-bitrate source exists (decision for the owner; it belongs with U3.5.4), or remove the menu entries. Do not add an encoder: the owner has ruled out FFmpeg and HLS for now.
- *Verify:* the control either has no effect shown to the user, or changes the request.

**FP-11 Confirm and set security headers on the page host.** [§6.2]
- *Problem:* the 4 recorded page responses show no CSP, HSTS or frame protection.
- *Fix:* `curl -I` the page; if missing, add a `_headers` file under `web/public/` (Cloudflare Pages reads it) with HSTS, `X-Frame-Options`, `X-Content-Type-Options` and a CSP tested against the app. CSP needs care: test with the existing app first.
- *Verify:* `curl -I` shows the headers on every page and asset; the app still loads in the browser with no CSP violations in the console.

**FP-12 Surface the batch-delete partial failure reason.** [F-10]
- *Problem:* 6 partial (207) responses; need to confirm the UI shows which files failed.
- *Fix:* confirm the response body and the UI message (the reporting code is from commit `6dee017`, U2.5.3). No code change unless the message is missing.
- *Verify:* a forced partial delete shows the file names and reasons.

### P2

**FP-13 Cache hashed assets with `immutable`.** [§6.1]
- *Problem:* 30 JS assets revalidated on every load.
- *Fix:* `web/public/_headers`: `/assets/*` → `Cache-Control: public, max-age=31536000, immutable`; keep `/` as `no-cache`.
- *Verify:* second load makes no requests for `/assets/*`.

**FP-14 Explicit CORS `max_age` and fewer preflights.** [§6.8]
- *Problem:* 76 preflights; 43 for thumbnails.
- *Fix:* set `max_age=7200` in `backend/app/main.py:208–215` (Chromium caps preflight caching at 7200 s). Per-URL caching still means one preflight per thumbnail. Option for the owner: serve thumbnails as same-origin paths or signed URLs without `Authorization`, which removes the preflight. That needs a security review first.
- *Verify:* preflight count drops on a second visit.

**FP-15 ETag or conditional caching on API lists.** [§3.5]
- *Problem:* API responses have no cache headers; every library read is a full response.
- *Fix:* ETag from the list version or `Cache-Control: private, no-cache` plus ETag on `/api/files` and `/api/files/counts`.
- *Verify:* a repeat load returns 304 for unchanged lists.

**FP-16 Stop the head probe repeating on reopen.** [§5.2]
- *Problem:* the head (`bytes 0-262143`, `no-store`) and the tail are re-fetched on each reopen.
- *Fix:* the head cache already exists (`backend/app/byte_cache.py:16`, 8 MiB). Allow the browser to cache the probe for a short time (`private, max-age=60`) for the same file id. Keep the total cache limits unchanged (8 MiB per file, 10 entries, 5 minutes).
- *Verify:* a reopen of the same file within 60 s makes no head-probe network request.

**FP-17 Verify-code latency.** [F-11]
- *Problem:* p50 3.4 s.
- *Fix:* after F-4, re-measure. Check the password or code hashing cost if the code check uses one.
- *Verify:* p50 under 1 s.

**FP-18 Fix the analysis tool's role labels.** [§0]
- *Problem:* `domain_001` is labelled third-party because it is a different origin, which is misleading for an app's own API.
- *Fix:* in the HAR tooling, label by origin and by path prefix (`/api` → `first_party_api`), not by origin alone.
- *Verify:* the regenerated pack labels `domain_001` as the API host.

**FP-19 Review token storage.** [§6.5]
- *Problem:* the access token is in `localStorage` (confirmed in code: `web/src/lib/api.ts:237–258`), so script running on the page can read it. Cookies were not used in the capture.
- *Fix:* review in a separate security item; not a change for this branch.

---

## 8. Data gaps and next capture

### 8.1 Cannot be concluded from this pack

| Gap | Affects | Next capture |
|---|---|---|
| Response bodies and error details (422 detail, 207 partial reasons) | F-1, F-10 | Capture the response body for one `/counts` 422 and one 207 (redact the file names and token). |
| Request bodies (file id in `start`, `stop`, `progress`) | F-3, F-5, F-6 | Log the file id and device id in the browser, or capture body sizes plus the player event log. |
| Response headers beyond the flags (`ETag`, `Last-Modified` on the 304s, `Access-Control-Max-Age`, `Server-Timing`) | §6.1, §6.8, F-4 | Capture full response headers for one static, one API and one stream response. |
| TLS details (protocol, cipher, certificate expiry) | §6.4 | `openssl s_client -connect` the API and page hosts. |
| Player state (buffer, `readyState`, decode errors, `waiting`/`stalled` events) | F-2, F-3, §5 | Run `tools/playback-check` (branch `u3-1-laptop-playback`) on the laptop that stutters and send the report. |
| Media duration and bitrate | §5.3 | `ffprobe` on the five files (durations not in the pack). |
| Server-side timing (auth, DB, Telegram) | F-4, FP-3 | Deploy PR #149 and read the `stream start` log line and `Server-Timing` (owner action). |
| Concurrency with page visibility | F-6, F-9 | Record `document.visibilityState` in the log. |
| The sanitized `param_1` and `sort` query names | §2.4 | Capture the real parameter names for `/api/files`. |
| `POST /api/files/{id}` identity (templated) | F-10 | Keep the real path, or confirm it is `/files/batch-delete`. |
| Compression on API JSON | §6.3 | Capture `Content-Encoding` on `/api/files`. The aggregates and the CSV disagree on this. |
| 304 response headers | §6.1, §6.2 | Capture response headers for a 304. |

### 8.2 Analysis-tool issues found while auditing

- The summary markdown shows "bytes 0" for every row because it reads `response_body_size` and `transfer_size`, which are 0 for most rows. Use `response_content_size`.
- Domain roles are derived from origin (§0, FP-18).
- `errors_sanitized.json` and `error_category` are empty for all rows, so error categories (`net::ERR_*`) cannot be grouped from this pack. Status 0 is the only signal.
- The TLS and cookie summaries are empty because the source fields were not exported.

### 8.3 Privacy

`PRIVACY_AUDIT.md` reports PASS with 0 findings across 16 checks. This report contains no hostnames, tokens, IP addresses or file names beyond the sanitized aliases, byte sizes and request numbers.

---

## 9. Implementation checklist

Work through these one at a time, in order. Tick each when merged and verified.

- [ ] **FP-1** Stop/start churn on reconnect (P0, frontend)
- [ ] **FP-2** Abort previous media request; one stream per page (P0, frontend)
- [ ] **FP-3** Cut stream first-byte latency; measure auth and DB first (P0, backend; owner deploy)
- [ ] **FP-4** Confirm and redeploy the live backend; fix the `/counts` 422 (P0, owner)
- [ ] **FP-5** No retry on 4xx for counts (P1, frontend)
- [ ] **FP-6** Slow or stop the playback-count poll (P1, frontend)
- [ ] **FP-7** Save progress every 30 s and on pause, seek, end (P1, frontend)
- [ ] **FP-8** De-duplicate library fetches on page load (P1, frontend)
- [ ] **FP-9** Explain and fix heartbeat gaps (P1, frontend, after confirmation)
- [ ] **FP-10** Quality control: hide or make it work (P1, owner decision; U3.5.4)
- [ ] **FP-11** Security headers on the page host (P1, frontend + Cloudflare config)
- [ ] **FP-12** Partial-delete reason in the UI (P1, verify only)
- [ ] **FP-13** `immutable` caching for hashed assets (P2, `web/public/_headers`)
- [ ] **FP-14** CORS `max_age`; thumbnail preflights (P2; thumbnail option needs review)
- [ ] **FP-15** ETag or conditional caching on API lists (P2, backend)
- [ ] **FP-16** Allow short head-probe caching on reopen (P2, backend; keep cache limits)
- [ ] **FP-17** Verify-code latency (P2, after FP-3)
- [ ] **FP-18** Fix the HAR analysis tool's role labels (P2, tooling)
- [ ] **FP-19** Token storage review (P2, separate security item)
- [ ] **§8.1** Next capture: list the items above and send them with the laptop report (`tools/playback-check`)

### Suggested order

1. FP-4 (owner redeploy, unblocks counts and Server-Timing), then FP-3 measurement.
2. FP-1 and FP-2 (playback stability; the user-visible stalls).
3. FP-5 to FP-8 (cheap, low risk).
4. FP-9 to FP-12.
5. P2 items.

### Notes for the next session

- Owner actions (FP-3 and FP-4 deploys, FP-10 product decision, FP-14 thumbnail option) need approval before any VPS change, per the standing rule.
- Every fix goes on its own branch from `frontend-production`, with a PR into `frontend-production`. The owner merges.

-- U2.4 Library: indexes for server-side search and sort (O-46).
--
-- Owner-run, Postgres only (Neon). The app never runs this at boot (U4.6, K-10).
-- Run it once, in the Neon SQL editor, BEFORE or together with the backend deploy.
-- Every statement is idempotent. CREATE INDEX CONCURRENTLY cannot run inside a
-- transaction block, so run the file statement by statement, or paste it as is
-- into an editor that autocommits.
--
-- Afterwards, verify with the EXPLAIN checks at the bottom and record the result
-- in docs/v2/OWNER_ACTIONS.md.

-- 1. Trigram support so `file_name ILIKE '%term%'` (search) can use an index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Search: substring match on the file name.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_files_file_name_trgm
    ON files USING gin (file_name gin_trgm_ops);

-- 3. Sort newest / oldest: (created_at, id) matches the ORDER BY and the keyset cursor.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_files_created_id
    ON files (created_at, id);

-- 4. Sort title: lower(file_name), id matches ORDER BY lower(file_name), id.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_files_title_id
    ON files (lower(file_name), id);

-- 5. Recent / watch filters: per-user progress lookups.
--    (The unique index idx_watch_user_file already covers user_id + file_id.)
--    updated_at is used for the "recent" order, so index it per user.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_watch_user_updated
    ON watch_progress (user_id, updated_at);

ANALYZE files;
ANALYZE watch_progress;

-- ── Verification (run each and check for an Index Scan / Bitmap Index Scan) ──
-- EXPLAIN ANALYZE SELECT id FROM files WHERE file_name ILIKE '%clip%' LIMIT 25;
-- EXPLAIN ANALYZE SELECT id FROM files ORDER BY created_at DESC, id DESC LIMIT 25;
-- EXPLAIN ANALYZE SELECT id FROM files ORDER BY lower(file_name), id LIMIT 25;
-- EXPLAIN ANALYZE SELECT f.id FROM files f LEFT JOIN watch_progress w
--     ON w.file_id = f.id AND w.user_id = 1 ORDER BY w.updated_at DESC NULLS LAST LIMIT 25;

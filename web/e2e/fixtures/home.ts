import type { Page, Route } from '@playwright/test';

// E3.0.1: the fixed library used by every home-screen check. Generic titles only (no real films).
// Thumbnails are empty, so every card shows the generated artwork and screenshots stay repeatable.
// 14 files: a mix of formats (12 MKV and 2 MP4), heights, and
// watched, in-progress and unwatched states. One file is in progress (continue watching).

export interface FixtureFile {
  id: number;
  file_name: string;
  file_type: 'video';
  file_size: number;
  mime_type: string;
  duration: number;
  width: number;
  height: number;
  thumbnail_url: null;
  created_at: string;
  last_pos: number;
  completed: boolean;
}

const MIN = 60;
const base = (id: number, name: string, mime: string, height: number, duration: number, last_pos: number, completed: boolean): FixtureFile => ({
  id,
  file_name: name,
  file_type: 'video',
  file_size: Math.round(duration * height * 1900),
  mime_type: mime,
  duration,
  width: Math.round((height * 16) / 9),
  height,
  thumbnail_url: null,
  created_at: `2026-11-${String(id).padStart(2, '0')}T10:00:00Z`,
  last_pos,
  completed,
});

const MKV = 'video/x-matroska';
const MP4 = 'video/mp4';

export const FIXTURE_FILES: FixtureFile[] = [
  base(1, 'Harbour Lights', MKV, 1080, 96 * MIN, 0, false),
  base(2, 'The Quiet Orchard', MKV, 720, 88 * MIN, 0, true),
  base(3, 'Mountain Road', MKV, 2160, 112 * MIN, 0, false),
  base(4, 'Market Day', MP4, 480, 24 * MIN, 0, true),
  base(5, 'Night Train', MKV, 1080, 101 * MIN, 0, false),
  base(6, 'Small Kitchen', MKV, 720, 42 * MIN, 0, true),
  base(7, 'River Crossing', MKV, 1080, 93 * MIN, 1500, false), // in progress: continue watching
  base(8, 'Paper Kites', MKV, 480, 36 * MIN, 0, false),
  base(9, 'Winter Garden', MKV, 1080, 110 * MIN, 0, false),
  base(10, 'Long Way Home', MKV, 720, 118 * MIN, 0, true),
  base(11, 'Glass Bridge', MP4, 1080, 52 * MIN, 0, false),
  base(12, 'The Last Tram', MKV, 2160, 97 * MIN, 0, false),
  base(13, 'Field Notes', MKV, 720, 61 * MIN, 0, false),
  base(14, 'Lantern Street', MKV, 1080, 89 * MIN, 0, false),
];

export const CONTINUE_FILES = FIXTURE_FILES.filter((f) => f.last_pos > 3 && !f.completed && f.last_pos < f.duration * 0.95);

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

// W5.7: the design's own sample library (the V2 design SAMPLE_FILES), 12 files with the
// same names, sizes, durations, positions and heights. The visual check serves this library so the app
// shows what the design shows. Same order and created_at rule as the design.
const designFile = (
  id: number, name: string, duration: number, position: number, completed: boolean,
  size: number, height: number, format: 'MP4' | 'MKV',
): FixtureFile => ({
  id,
  file_name: name,
  file_type: 'video',
  file_size: size,
  mime_type: format === 'MKV' ? MKV : MP4,
  duration,
  width: Math.round((height * 16) / 9),
  height,
  thumbnail_url: null,
  created_at: `2026-12-${String(14 - (id % 12)).padStart(2, '0')}T10:00:00Z`,
  last_pos: position,
  completed,
});

export const SAMPLE_LIBRARY: FixtureFile[] = [
  designFile(1, 'Harbour Lights.mp4', 5400, 2100, false, 2.1e9, 1080, 'MP4'),
  designFile(2, 'The Quiet Orchard.mkv', 4200, 4200, true, 0.9e9, 720, 'MKV'),
  designFile(3, 'Mountain Road.mp4', 6720, 0, false, 3.8e9, 2160, 'MP4'),
  designFile(4, 'Market Day.mkv', 1440, 620, false, 620e6, 480, 'MKV'),
  designFile(5, 'Night Train.mkv', 6060, 0, false, 1.7e9, 1080, 'MKV'),
  designFile(6, 'Small Kitchen.mp4', 2520, 2520, true, 780e6, 720, 'MP4'),
  designFile(7, 'River Crossing.mkv', 5580, 870, false, 1.4e9, 1080, 'MKV'),
  designFile(8, 'Paper Kites.mp4', 2160, 0, false, 480e6, 480, 'MP4'),
  designFile(9, 'Winter Garden.mkv', 6600, 0, false, 2.4e9, 1080, 'MKV'),
  designFile(10, 'Long Way Home.mkv', 7080, 0, false, 1.9e9, 720, 'MKV'),
  designFile(11, 'Glass Bridge.mp4', 3120, 0, false, 960e6, 1080, 'MP4'),
  designFile(12, 'The Last Tram.mkv', 5820, 0, false, 2.8e9, 2160, 'MKV'),
];

export interface HomeApiOptions {
  /** The library the /files endpoint serves. Default: the shared fixture. */
  library?: FixtureFile[];
  /** Active streams shown by the header. Default: 0. */
  activeStreams?: number;
  /** false = an older server that ignores sort and does not echo it (the sort control must stay hidden). Default: true. */
  sortEcho?: boolean;
}

/**
 * The server's ordering for each sort (U2.4.1), as the backend applies it. `recent` is approximated
 * here: the fixture has no watch timestamps, so started or finished files come first, newest first.
 * The backend tests cover the real recent order.
 */
export function orderLibrary(list: FixtureFile[], sort: string): FixtureFile[] {
  const newest = (a: FixtureFile, b: FixtureFile) => b.created_at.localeCompare(a.created_at) || b.id - a.id;
  if (sort === 'oldest') return [...list].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
  if (sort === 'title') {
    return [...list].sort((a, b) =>
      a.file_name.toLowerCase().localeCompare(b.file_name.toLowerCase()) || a.id - b.id);
  }
  if (sort === 'recent') {
    const touched = (f: FixtureFile) => (f.completed || f.last_pos > 0 ? 1 : 0);
    return [...list].sort((a, b) => touched(b) - touched(a) || newest(a, b));
  }
  return [...list].sort(newest);
}

// The same responses for the design (served from a local origin) and for the app.
export async function homeApi(route: Route, role: 'admin' | 'guest', opts: HomeApiOptions = {}): Promise<void> {
  const url = new URL(route.request().url());
  const p = url.pathname;
  const library = opts.library ?? FIXTURE_FILES;
  if (p.endsWith('/auth/me')) return json(route, { id: role === 'admin' ? 1 : 2, role });
  if (p.endsWith('/auth/bot/info')) return json(route, { username: 'hearth_bot' });
  if (p.endsWith('/playback/count')) return json(route, { active: opts.activeStreams ?? 0, limit: 2 });
  if (p.endsWith('/playback/active')) return json(route, { sessions: [] });
  if (p.endsWith('/files/continue-watching')) return json(route, { files: CONTINUE_FILES });
  if (p.endsWith('/files/counts')) {
    const inProgress = library.filter((f) => !f.completed && f.last_pos > 0).length;
    const watched = library.filter((f) => f.completed).length;
    return json(route, { all: library.length, in_progress: inProgress, unwatched: library.length - watched - inProgress, watched });
  }
  if (p.endsWith('/files')) {
    // The watch chips (W3.6.1) are applied here as the server applies them, so the fixture cannot hide a
    // filter that the app never sends: watched = completed; in progress = not completed, position > 0;
    // unwatched = neither.
    const watch = url.searchParams.get('watch') ?? 'all';
    const shown = library.filter((f) => {
      if (watch === 'watched') return f.completed;
      if (watch === 'in_progress') return !f.completed && f.last_pos > 0;
      if (watch === 'unwatched') return !f.completed && f.last_pos === 0;
      return true;
    });
    const term = (url.searchParams.get('search') ?? '').trim().toLowerCase();
    const searched = term ? shown.filter((f) => f.file_name.toLowerCase().includes(term)) : shown;
    // An older server ignores `sort` entirely (sortEcho false), so the fake does too.
    const sort = opts.sortEcho === false ? 'newest' : (url.searchParams.get('sort') ?? 'newest');
    const ordered = orderLibrary(searched, sort);
    // Keyset cursors (U2.4.2) are simulated as an opaque `c:<offset>` token. Real keyset paging is covered
    // by the backend tests. `recent` issues no cursor, as the backend does.
    const cursor = url.searchParams.get('cursor');
    // The app pages with offset and limit (api.ts); page and per_page are accepted too.
    if (cursor || url.searchParams.has('offset') || url.searchParams.has('limit')) {
      const offset = cursor ? Number(cursor.replace(/^c:/, '')) : Number(url.searchParams.get('offset') ?? '0');
      const limit = Number(url.searchParams.get('limit') ?? '24');
      const end = offset + limit;
      const body: Record<string, unknown> = {
        files: ordered.slice(offset, end),
        total: ordered.length,
        page: Math.floor(offset / limit) + 1,
        per_page: limit,
      };
      if (opts.sortEcho !== false) {
        body.sort = sort;
        body.next_cursor = sort !== 'recent' && end < ordered.length ? `c:${end}` : null;
      }
      return json(route, body);
    }
    const page = Number(url.searchParams.get('page') ?? '1');
    const per = Number(url.searchParams.get('per_page') ?? '24');
    const start = (page - 1) * per;
    return json(route, { files: shown.slice(start, start + per), total: shown.length, page, per_page: per });
  }
  return json(route, {});
}

// Installs the home API mock on a page. Use with a route pattern for the app's API or the design origin.
export async function mockHome(page: Page, role: 'admin' | 'guest', origin: string): Promise<void> {
  await page.route(`${origin}/**`, (route) => {
    const u = route.request().url();
    if (u.includes('/api/')) return homeApi(route, role);
    return route.fallback();
  });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
}

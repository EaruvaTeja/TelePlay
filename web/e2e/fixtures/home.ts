import type { Page, Route } from '@playwright/test';

// E3.0.1: the fixed library used by every home-screen check. Generic titles only (no real films).
// Thumbnails are empty, so every card shows the generated artwork and screenshots stay repeatable.
// 14 files: a mix of formats (12 MKV, which the design flags as risky, and 2 MP4), heights, and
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

// The same responses for the design (served from a local origin) and for the app.
export async function homeApi(route: Route, role: 'admin' | 'guest'): Promise<void> {
  const url = new URL(route.request().url());
  const p = url.pathname;
  if (p.endsWith('/auth/me')) return json(route, { role });
  if (p.endsWith('/auth/bot/info')) return json(route, { username: 'hearth_bot' });
  if (p.endsWith('/playback/count')) return json(route, { active: 0, limit: 2 });
  if (p.endsWith('/playback/active')) return json(route, { sessions: [] });
  if (p.endsWith('/files/continue-watching')) return json(route, { files: CONTINUE_FILES });
  if (p.endsWith('/files')) {
    const page = Number(url.searchParams.get('page') ?? '1');
    const per = Number(url.searchParams.get('per_page') ?? '24');
    const start = (page - 1) * per;
    return json(route, { files: FIXTURE_FILES.slice(start, start + per), total: FIXTURE_FILES.length, page, per_page: per });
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

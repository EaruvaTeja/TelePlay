import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.5.2: an expired stream token (401) renews the stream through a new playback session, and playback
// resumes at the saved position. Without this, a shorter token lifetime would end long films with an error.

const APP = 'http://localhost:4173';
const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples', 'h264_aac.mp4');
const FILE_ID = 3;
const RESUME_AT = 8;

async function serve(route: Route) {
  const body = fs.readFileSync(SAMPLE);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
}

test('an expired stream token renews through a new session and resumes (T-U3.5.2-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.skip(!fs.existsSync(SAMPLE), 'run web/e2e/media/make-samples.sh first');
  test.setTimeout(120_000);
  let starts = 0;
  const tokensSeen: string[] = [];
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); localStorage.removeItem('hearth_resume_v1'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route(new RegExp(`/api/files/${FILE_ID}$`), (r) => {
    const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, last_pos: RESUME_AT, duration: 20, completed: false }) });
  });
  await page.route('**/api/playback/start', (r) => {
    starts += 1;
    const t = starts === 1 ? 'OLD_TOKEN' : 'NEW_TOKEN';
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 7200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=${t}` }) });
  });
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => {
    const t = new URL(r.request().url()).searchParams.get('t') ?? '';
    tokensSeen.push(t);
    if (t === 'OLD_TOKEN') return r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"expired"}' });
    return serve(r);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /u }).click();

  const video = page.locator('video').first();
  await expect.poll(async () => starts, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.readyState >= 2), { timeout: 30_000 }).toBe(true);
  expect(tokensSeen).toContain('NEW_TOKEN');
  await expect(page.getByRole('alert', { name: 'Playback error' })).toHaveCount(0);
  await expect.poll(async () => Math.abs((await video.evaluate((v: HTMLVideoElement) => v.currentTime)) - RESUME_AT), { timeout: 20_000 }).toBeLessThanOrEqual(1.5);
});

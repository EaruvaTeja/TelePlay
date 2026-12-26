import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.4.11 (HB-9): heartbeats during steady playback should come every beat interval (20 s), with no long gaps.
// Measures the real gaps over about 70 s of playback on the local build. Samples are git-ignored.

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const FILE_ID = 3;
const BEAT_SECONDS = 20;
const RUN_MS = 70_000;

async function serveFile(route: Route, file: string, mime: string) {
  const body = fs.readFileSync(file);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: mime, headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({ status: 206, contentType: mime, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
}

test('heartbeats keep their interval during steady playback (T-U3.4.11-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.setTimeout(RUN_MS + 60_000);
  const source = path.join(SAMPLES, 'h264_aac.mp4');
  test.skip(!fs.existsSync(source), 'run web/e2e/media/make-samples.sh first');
  const beats: number[] = [];
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: BEAT_SECONDS, stream_url: `/api/stream/${FILE_ID}?t=HB_TOKEN` }) }));
  await page.route('**/api/playback/heartbeat', (r) => { beats.push(Date.now()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, source, 'video/mp4'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /ui }).click();
  const video = page.locator('video').first();
  await video.evaluate((v: HTMLVideoElement) => { v.loop = true; v.muted = true; return v.play(); });
  await page.waitForTimeout(RUN_MS);
  const gaps = beats.slice(1).map((t, i) => (t - beats[i]) / 1000);
  console.log('HEARTBEAT_GAPS_S', JSON.stringify(gaps.map((g) => Math.round(g))), 'count', beats.length);
  expect(beats.length, 'beats during 70 s of playback').toBeGreaterThanOrEqual(2);
  expect(Math.max(0, ...gaps), 'longest gap between heartbeats (s)').toBeLessThanOrEqual(BEAT_SECONDS + 5);
});

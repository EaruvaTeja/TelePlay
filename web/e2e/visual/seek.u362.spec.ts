import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.6.2: seek and resume accuracy. Seek lands within 1 s of the target, the first frame after a seek comes
// within 2 s (the benchmark target on a local server), and the saved position matches the seek.

const APP = 'http://localhost:4173';
const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples', 'h264_aac.mp4');
const FILE_ID = 3;
const TARGET = 12;

async function serve(route: Route) {
  const body = fs.readFileSync(SAMPLE);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
}

test('a seek lands within 1 s, shows a frame within 2 s, and saves that position (T-U3.6.2-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.skip(!fs.existsSync(SAMPLE), 'run web/e2e/media/make-samples.sh first');
  const saved: number[] = [];
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); localStorage.removeItem('hearth_resume_v1'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=SEEK_TOKEN` }) }));
  await page.route(`**/api/files/${FILE_ID}/progress`, (r) => {
    if (r.request().method() === 'POST') saved.push(Number((r.request().postDataJSON() as { position: number }).position));
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{"position":0,"duration":20,"completed":false}' });
  });
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serve(r));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /u }).click();

  const video = page.locator('video').first();
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.readyState >= 2), { timeout: 15_000 }).toBe(true);
  const target = Math.min(TARGET, (await video.evaluate((v: HTMLVideoElement) => v.duration)) - 2);

  const started = Date.now();
  await video.evaluate((v: HTMLVideoElement, t: number) => { v.pause(); v.currentTime = t; }, target);
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.seeking === false && v.readyState >= 2), { timeout: 5_000 }).toBe(true);
  const frameMs = Date.now() - started;
  const at = await video.evaluate((v: HTMLVideoElement) => v.currentTime);

  expect(Math.abs(at - target), 'seek lands within 1 s').toBeLessThanOrEqual(1);
  expect(frameMs, 'frame after seek, ms').toBeLessThanOrEqual(2000);

  // Pausing saves the position; it must match the seek within 1 s.
  await page.waitForTimeout(300);
  await video.evaluate((v: HTMLVideoElement) => v.dispatchEvent(new Event('pause')));
  await expect.poll(() => saved.some((p) => Math.abs(p - target) <= 1), { timeout: 5_000 }).toBe(true);
});

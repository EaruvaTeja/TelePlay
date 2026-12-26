import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.5.7.1: a buffer stall shows one message with one accurate line, and no "session dropped" wording.
// Seeking into a range that does not arrive for longer than the stall threshold (20 s) makes a real stall.

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const FILE_ID = 3;
const FIRST_CHUNK = 96 * 1024;
const STALL_COPY = 'The stream stopped responding. Reconnecting automatically.';

async function serveFile(route: Route, file: string, mime: string, hangMs: number) {
  const body = fs.readFileSync(file);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: mime, headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  // The first range gets only its opening part, so the rest must come from later requests, which hang.
  if (start === 0 && hangMs > 0) {
    const first = Math.min(FIRST_CHUNK - 1, body.length - 1);
    return route.fulfill({ status: 206, contentType: mime, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes 0-${first}/${body.length}` }, body: body.subarray(0, first + 1) });
  }
  if (hangMs > 0) await new Promise((res) => setTimeout(res, hangMs));
  return route.fulfill({ status: 206, contentType: mime, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
}

test('a buffer stall shows one message and one accurate line (T-U3.5.7.1-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.setTimeout(120_000);
  const source = path.join(SAMPLES, 'h264_aac.mp4');
  test.skip(!fs.existsSync(source), 'run web/e2e/media/make-samples.sh first');
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=STALL_TOKEN` }) }));
  // Later ranges hang for 30 s, longer than the 20 s stall threshold, so playback runs out of data.
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, source, 'video/mp4', 30_000));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /ui }).click();
  const video = page.locator('video').first();
  await video.evaluate((v: HTMLVideoElement) => new Promise<void>((res) => {
    if (v.readyState >= 1) return res();
    v.addEventListener('loadedmetadata', () => res(), { once: true });
  }));
  await video.evaluate((v: HTMLVideoElement) => { v.play().catch(() => {}); });
  const overlay = page.locator('.hp-reconnect');
  await expect(overlay).toBeVisible({ timeout: 45_000 });
  await expect(overlay.locator('.hp-reconnect-title')).toHaveText('Playback interrupted');
  await expect(overlay.locator('.hp-reconnect-sub')).toHaveText(STALL_COPY);
  await expect(page.getByText('The stream session dropped', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('alert', { name: 'Playback error' })).toHaveCount(0);
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.4.7 / U3.4.10.1: one playback session per open, retried starts do not stop the session,
// closing the player stops it once, and a seek saves progress at once.
// Uses a small H.264/AAC sample from web/e2e/media/make-samples.sh (git-ignored). Skipped when absent.

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const FILE_ID = 3;
const TITLE = 'Mountain Road';

function samplePath(name: string): string | null {
  const p = path.join(SAMPLES, name);
  return fs.existsSync(p) ? p : null;
}

async function serveFile(route: Route, file: string, mime: string) {
  const body = fs.readFileSync(file);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: mime, headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({
    status: 206, contentType: mime,
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` },
    body: body.subarray(start, end + 1),
  });
}

async function openPlayer(page: Page, source: string, startStatuses: number[]) {
  const counts = { start: 0, stop: 0, progress: 0 };
  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'T');
    localStorage.removeItem('hearth_player_prefs');
  });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => {
    const status = startStatuses[Math.min(counts.start, startStatuses.length - 1)];
    counts.start += 1;
    if (status !== 200) return r.fulfill({ status, contentType: 'application/json', body: '{"error":"telegram"}' });
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=SESSION_TOKEN` }),
    });
  });
  await page.route('**/api/playback/stop', (r) => { counts.stop += 1; return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await page.route(new RegExp(`/api/files/${FILE_ID}/progress$`), (r) => {
    if (r.request().method() === 'POST') counts.progress += 1;
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, source, 'video/mp4'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`^Play .* ${TITLE} `) }).click();
  return counts;
}

test.describe('U3.4 playback session churn', () => {
  test('a retried start does not stop the session, and closing stops it once (T-U3.4.7-E2E-01)', async ({ page }) => {
    const source = samplePath('h264_aac.mp4');
    test.skip(!source, 'run web/e2e/media/make-samples.sh first');
    const counts = await openPlayer(page, source!, [503, 200]);
    await expect.poll(() => counts.start, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    expect(counts.stop, 'a retried start must not stop the session').toBe(0);
    await page.getByRole('button', { name: 'Back to library' }).click();
    await expect.poll(() => counts.stop, { timeout: 5_000 }).toBe(1);
    await page.waitForTimeout(1_000);
    expect(counts.stop, 'closing must stop the session exactly once').toBe(1);
  });

  test('a seek saves progress at once, not on the 30 s timer (T-U3.4.10-E2E-01)', async ({ page }) => {
    const source = samplePath('h264_aac.mp4');
    test.skip(!source, 'run web/e2e/media/make-samples.sh first');
    const counts = await openPlayer(page, source!, [200]);
    const video = page.locator('video').first();
    await video.evaluate((v: HTMLVideoElement) => new Promise<void>((res) => {
      if (v.readyState >= 1) return res();
      v.addEventListener('loadedmetadata', () => res(), { once: true });
    }));
    const before = counts.progress;
    await video.evaluate((v: HTMLVideoElement) => { v.currentTime = Math.min(3, Math.max(0, v.duration / 2)); });
    await expect.poll(() => counts.progress, { timeout: 5_000 }).toBeGreaterThan(before);
  });
});

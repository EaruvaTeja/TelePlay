import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.6.4: a dropped connection recovers by itself. The first two follow-up requests fail, then the stream
// serves again: playback resumes, no error card appears, and the reconnect overlay goes away.

const APP = 'http://localhost:4173';
const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples', 'h264_aac.mp4');
const FILE_ID = 3;
const FIRST_CHUNK = 96 * 1024;

test('a dropped stream recovers by itself and playback continues (T-U3.6.4-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.skip(!fs.existsSync(SAMPLE), 'run web/e2e/media/make-samples.sh first');
  test.setTimeout(120_000);
  const body = fs.readFileSync(SAMPLE);
  let followUps = 0;
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=RECOVER_TOKEN` }) }));
  await page.route(`**/api/stream/${FILE_ID}?**`, async (r: Route) => {
    const range = r.request().headers()['range'];
    // The opening request gets only its first chunk, so the player must ask for more.
    if (!range || /^bytes=0-/.test(range)) {
      const first = Math.min(FIRST_CHUNK - 1, body.length - 1);
      return r.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes 0-${first}/${body.length}` }, body: body.subarray(0, first + 1) });
    }
    followUps += 1;
    if (followUps <= 2) return r.abort('connectionreset');
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = m && m[2] ? Number(m[2]) : body.length - 1;
    return r.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /u }).click();

  const video = page.locator('video').first();
  await video.evaluate((v: HTMLVideoElement) => { v.play().catch(() => {}); });
  await expect.poll(() => followUps, { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 60_000 }).toBeGreaterThan(3);
  await expect(page.getByRole('alert', { name: 'Playback error' })).toHaveCount(0);
  await expect(page.locator('.hp-reconnect')).toHaveCount(0, { timeout: 15_000 });
});

import { test, expect } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';
import { readFileSync, statSync } from 'node:fs';

// U2.6 (playback reconnect): a stream that plays a moment and then fails again must not restart forever.
// The retry budget refills only after playback runs for a while, so the error card appears.
// Media is real: set PLAYBACK_MEDIA to a local test file (not committed). Skipped when it is absent.
const MEDIA = process.env.PLAYBACK_MEDIA ?? '';

test('a stream that keeps failing after a brief start ends in the error card (U2.6 retry budget)', async ({ page }, info) => {
  test.skip(!MEDIA, 'set PLAYBACK_MEDIA to a local H.264 MKV to run');
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.setTimeout(180_000);
  const data = readFileSync(MEDIA);
  const size = statSync(MEDIA).size;
  const CHUNK = 524288;
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: '/api/stream/1?t=FIXTURE_STREAM_TOKEN' }) }));
  await page.route('**/api/stream/**', (r) => {
    const m = /bytes=(\d*)-/.exec(r.request().headers()['range'] ?? 'bytes=0-')!;
    const start = m[1] ? Number(m[1]) : 0;
    if (start > 0) return r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"telegram"}' });
    const end = Math.min(CHUNK - 1, size - 1);
    return r.fulfill({ status: 206, contentType: 'video/x-matroska', headers: { 'Content-Range': `bytes 0-${end}/${size}`, 'Accept-Ranges': 'bytes' }, body: data.subarray(0, end + 1) });
  });
  await page.goto('http://localhost:4173/', { waitUntil: 'load' });
  await page.locator('.card').first().waitFor();
  await page.getByRole('button', { name: /^Play Harbour Lights/ }).click();

  // Advance the player's own timers (retry backoff, watchdogs) until the error card appears.
  let shown = false;
  for (let i = 0; i < 400 && !shown; i += 1) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(20);
    shown = (await page.getByRole('alert', { name: 'Playback error' }).count()) > 0;
  }
  expect(shown, 'the error card must appear after the retry budget').toBe(true);
  await expect(page.getByRole('alert', { name: 'Playback error' })).toContainText("We couldn't get this video back");
  const paused = await page.locator('video').evaluate((v: HTMLVideoElement) => v.paused);
  expect(paused, 'nothing keeps playing behind the error card').toBe(true);
});

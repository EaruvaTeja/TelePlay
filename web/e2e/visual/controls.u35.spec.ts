import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.5 playback controls and session: resume accuracy (U3.5.3), another device taking the session (U3.5.1),
// the TV keyboard/D-pad map (U3.5.6) and the error card (U3.5.7). Samples are git-ignored; tests skip without them.

const APP = 'http://localhost:4173';
const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples', 'h264_aac.mp4');
const FILE_ID = 3;
const TITLE = /^Play .* Mountain Road /u;

async function serve(route: Route) {
  const body = fs.readFileSync(SAMPLE);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
}

async function open(page: Page, opts: {
  lastPos?: number;
  heartbeatStatus?: number;
  heartbeatSeconds?: number;
  streamStatus?: number;
  startStatus?: number;
  abortStream?: boolean;
}) {
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); localStorage.removeItem('hearth_resume_v1'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  if (opts.lastPos !== undefined) {
    await page.route(new RegExp(`/api/files/${FILE_ID}$`), (r) => {
      const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, last_pos: opts.lastPos, duration: 20, completed: false }) });
    });
  }
  await page.route('**/api/playback/start', (r) => (opts.startStatus
    ? r.fulfill({ status: opts.startStatus, contentType: 'application/json', body: '{"error":"telegram"}' })
    : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: opts.heartbeatSeconds ?? 20, stream_url: `/api/stream/${FILE_ID}?t=CTRL_TOKEN` }) })));
  await page.route('**/api/playback/heartbeat', (r) => r.fulfill({ status: opts.heartbeatStatus ?? 200, contentType: 'application/json', body: opts.heartbeatStatus === 410 ? '{"detail":"gone"}' : '{}' }));
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => {
    if (opts.abortStream) return r.abort('connectionreset');
    return opts.streamStatus ? r.fulfill({ status: opts.streamStatus, contentType: 'application/json', body: '{"error":"x"}' }) : serve(r);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: TITLE }).click();
}

const skipNoSample = () => test.skip(!fs.existsSync(SAMPLE), 'run web/e2e/media/make-samples.sh first');

test('resume starts within 1 s of the saved position (T-U3.5.3-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  skipNoSample();
  await open(page, { lastPos: 8 });
  const video = page.locator('video').first();
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.readyState >= 1), { timeout: 15_000 }).toBe(true);
  const at = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
  // Resume may be applied after the first frame, so poll briefly.
  await expect.poll(async () => Math.abs((await video.evaluate((v: HTMLVideoElement) => v.currentTime)) - 8), { timeout: 10_000 }).toBeLessThanOrEqual(1);
  expect(at).toBeGreaterThanOrEqual(0);
});

test('another device taking the session shows the playback-stopped card (T-U3.5.1-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  skipNoSample();
  await open(page, { heartbeatStatus: 410, heartbeatSeconds: 5 });
  await expect(page.getByText('Another device took over this session.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Watch here again' })).toBeVisible();
});

test('TV keys: Space toggles play, ArrowRight seeks forward (T-U3.5.6-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'tv', 'tv only');
  skipNoSample();
  await open(page, {});
  const video = page.locator('video').first();
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.readyState >= 2), { timeout: 15_000 }).toBe(true);
  // Whatever the starting state (the player may autoplay), one Space must flip it, and a second must flip it back.
  const start = await video.evaluate((v: HTMLVideoElement) => v.paused);
  await page.keyboard.press('Space');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused), { timeout: 5_000 }).toBe(!start);
  await page.keyboard.press('Space');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused), { timeout: 5_000 }).toBe(start);
  const before = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 5_000 }).toBeGreaterThan(before + 1);
});

test('a stream that returns 404 shows one error message (T-U3.5.7-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  skipNoSample();
  await open(page, { streamStatus: 404 });
  const alert = page.getByRole('alert', { name: 'Playback error' });
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await expect(alert).toHaveCount(1);
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('a token that stays rejected ends in one error message (T-U3.5.7-E2E-02)', async ({ page }, info) => {
  // A 401 renews the stream once per reconnect (U3.5.2). If every new token is refused too, the reconnect budget runs out.
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.setTimeout(180_000);
  skipNoSample();
  await page.clock.install();
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 7200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=REJECTED` }) }));
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"expired"}' }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: TITLE }).click();
  let shown = false;
  for (let i = 0; i < 400 && !shown; i += 1) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(20);
    shown = (await page.getByRole('alert', { name: 'Playback error' }).count()) > 0;
  }
  expect(shown, 'the error card must appear after the retry budget').toBe(true);
  const alert = page.getByRole('alert', { name: 'Playback error' });
  await expect(alert).toHaveCount(1);
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('a session that cannot start shows one error message (T-U3.5.7-E2E-03)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  skipNoSample();
  await open(page, { startStatus: 503 });
  const alert = page.getByRole('alert', { name: 'Playback error' });
  await expect(alert).toBeVisible({ timeout: 60_000 });
  await expect(alert).toHaveCount(1);
});

test('a network drop reconnects, then shows one error message (T-U3.5.7-E2E-04)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.setTimeout(180_000);
  skipNoSample();
  await page.clock.install();
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=NET_TOKEN` }) }));
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => r.abort('internetdisconnected'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: TITLE }).click();
  let shown = false;
  for (let i = 0; i < 400 && !shown; i += 1) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(20);
    shown = (await page.getByRole('alert', { name: 'Playback error' }).count()) > 0;
  }
  expect(shown, 'the error card must appear after the retry budget').toBe(true);
  await expect(page.getByRole('alert', { name: 'Playback error' })).toHaveCount(1);
});

// Phone mode is chosen by user agent (lib/device.ts), so this test runs with an iPhone user agent.
test.describe('phone player mode', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  test('lock controls hides the controls and the unlock handle restores them (T-U3.5.5-E2E-01)', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'phone only');
    skipNoSample();
    // lastPos 0 serves the file as unwatched; the fixture's own file is marked watched, which opens the Finished card.
    await open(page, { lastPos: 0 });
    // The 20 s sample would autoplay to its end (the Finished card hides the controls), so pause it, then reveal the controls.
    const video = page.locator('video').first();
    await expect.poll(async () => video.evaluate((v: HTMLVideoElement) => v.readyState >= 1), { timeout: 15_000 }).toBe(true);
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    // A tap toggles the controls, so tap until the Lock button is visible.
    const lockBtn = page.getByRole('button', { name: 'Lock controls' });
    for (let i = 0; i < 4 && !(await lockBtn.isVisible()); i += 1) {
      await video.tap();
      await page.waitForTimeout(300);
    }
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    await lockBtn.click();
    const handle = page.locator('[data-hp-lock-handle]');
    await expect(handle).toBeAttached();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0);
    await handle.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Lock controls' })).toBeVisible({ timeout: 5_000 });
  });
});

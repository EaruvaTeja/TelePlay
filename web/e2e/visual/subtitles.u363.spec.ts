import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.6.3 / O-50: subtitles list only English tracks, Off is the default, choosing English shows its cue.
// A non-English track on the file must not appear in the list. Samples are git-ignored; tests skip without them.

const APP = 'http://localhost:4173';
const SAMPLE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples', 'h264_aac.mp4');
const FILE_ID = 3;
const EN_ID = 7;
const TE_ID = 8;
const CUE = 'English line for the subtitle check';
const VTT = `WEBVTT\n\n00:00:00.000 --> 00:00:30.000\n${CUE}\n`;

async function serve(route: Route) {
  const body = fs.readFileSync(SAMPLE);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({ status: 206, contentType: 'video/mp4', headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
}

async function open(page: import('@playwright/test').Page) {
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route(new RegExp(`/api/files/${FILE_ID}$`), (r) => {
    const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, audio_tracks: [], subtitles: [
      { id: EN_ID, language: 'en', label: 'English captions' },
      { id: TE_ID, language: 'te', label: 'Telugu' },
    ] }) });
  });
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=SUB_TOKEN` }) }));
  await page.route(`**/api/files/${FILE_ID}/subtitles/${EN_ID}`, (r) => r.fulfill({ status: 200, contentType: 'text/vtt', body: VTT }));
  await page.route(`**/api/files/${FILE_ID}/subtitles/${TE_ID}`, (r) => r.fulfill({ status: 200, contentType: 'text/vtt', body: VTT }));
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serve(r));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /u }).click();
}

test('subtitles list English only, default to Off, and English shows its cue (T-U3.6.3-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.skip(!fs.existsSync(SAMPLE), 'run web/e2e/media/make-samples.sh first');
  await open(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const group = page.getByRole('radiogroup', { name: 'Subtitles' });
  await expect(group).toBeVisible();
  await expect(group.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByRole('radio', { name: /English/ })).toHaveCount(1);
  await expect(group.getByRole('radio', { name: /Telugu/ })).toHaveCount(0);
  // Choosing a subtitle closes the settings panel; the caption is what shows the choice took effect.
  await group.getByRole('radio', { name: /English/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Subtitles' })).toHaveCount(0);
  const video = page.locator('video').first();
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 1; v.play().catch(() => {}); });
  await expect(page.locator('.hp-caption')).toHaveText(CUE, { timeout: 15_000 });
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.3.1.2: a file this device cannot decode shows the one clear message, never a silent black screen.
// Samples come from web/e2e/media/make-samples.sh (git-ignored). HEVC is not decodable in this browser
// build; the test checks the message that the player shows for it, not what the codec is.

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const FILE_ID = 3;
const TITLE = 'Mountain Road';
const CANT_DECODE = "This device can't decode this file's format.";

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

async function openHevc(page: Page, source: string, mime: string) {
  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'T');
    localStorage.removeItem('hearth_player_prefs');
  });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route(new RegExp(`/api/files/${FILE_ID}$`), (r) => {
    const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        ...base,
        audio_tracks: [{ index: 0, label: 'English', language: 'eng', codec: 'ac3', channels: 6, default: true }],
        subtitles: [],
      }),
    });
  });
  await page.route('**/api/playback/start', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=HEVC_TOKEN` }),
  }));
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, source, mime));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`^Play .* ${TITLE} `) }).click();
}

test.describe('U3.3.1 unplayable formats show one clear message', () => {
  for (const [file, mime] of [['hevc_ac3.mp4', 'video/mp4'], ['hevc_ac3.mkv', 'video/x-matroska']] as const) {
    test(`${file} shows the "can't decode" message, not a black screen (T-U3.3.1-E2E-${file.endsWith('mp4') ? '01' : '02'})`, async ({ page }) => {
      const source = samplePath(file);
      test.skip(!source, 'run web/e2e/media/make-samples.sh first');
      await openHevc(page, source!, mime);
      await expect(page.getByText(CANT_DECODE)).toBeVisible({ timeout: 20_000 });
      // Only the one message is the error: no other error text appears.
      // The error card's own title is the only other error text; any further error text fails the test.
      const errorText = await page.getByText(/Could not|Something went wrong|couldn't|can't play/i).allTextContents();
      expect(errorText).toEqual(["Can't play this video"]);
      // No picture played: let playback settle, then read the element. A missing element means no picture either.
      await page.waitForTimeout(2_000);
      const video = page.locator('video');
      if ((await video.count()) > 0) {
        const state = await video.first().evaluate((v: HTMLVideoElement) => {
          const w = v as HTMLVideoElement & { webkitVideoDecodedByteCount?: number };
          return { currentTime: v.currentTime, decodedBytes: w.webkitVideoDecodedByteCount ?? 0 };
        });
        expect(state.currentTime).toBe(0);
        expect(state.decodedBytes).toBe(0);
      }
    });
  }
});

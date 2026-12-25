import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.2.4.2: the caption line follows the design on every device.
// Font size = 1.1 × the device's own font token (--hp-fs, scaled per screen). Above the bottom bar while the
// controls show. Stays on while the phone is locked. The browser never draws the subtitle itself.
// Needs ffmpeg on PATH; the sample is generated once and is git-ignored (web/e2e/media/samples).

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const SOURCE = path.join(SAMPLES, 'caption_layout.mkv');
const FILE_ID = 1;
const SUB_ID = 7;
const TITLE = 'Harbour Lights';
const CUE = 'Caption line for the layout check';
const DEVICES = ['tv', 'laptop', 'phone'];

const VTT = `WEBVTT\n\n00:00:00.000 --> 00:00:30.000\n${CUE}\n`;

function ffmpegAvailable(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

function buildSample() {
  fs.mkdirSync(SAMPLES, { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25',
    '-c:a', 'aac', SOURCE,
  ]);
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

test.describe('U3.2.4.2 caption line on every device', () => {
  test.beforeAll(() => {
    test.skip(!ffmpegAvailable(), 'ffmpeg is needed to build the sample');
    buildSample();
  });

  test('caption uses the device size, sits above the bar, and the browser draws no subtitle', async ({ page }, testInfo) => {
    const device = testInfo.project.name;
    test.skip(!DEVICES.includes(device), 'caption layout is checked on tv, laptop and phone');

    // English is the selected subtitle from the start. The player names each English track en-<id>.
    await page.addInitScript((lang: string) => {
      localStorage.setItem('access_token', 'T');
      localStorage.setItem('hearth_player_prefs', JSON.stringify({ subtitleLang: lang }));
    }, `en-${SUB_ID}`);
    await page.addInitScript(SEEDED_RANDOM);
    if (device === 'phone') {
      // The player picks its phone layout from the user agent (lib/device.ts): send an iPhone agent.
      await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      }));
    }
    await page.route(/^https:\/\/fonts\./, (r) => r.abort());
    await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
    await page.route(new RegExp(`/api/files/${FILE_ID}$`), (r) => {
      const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
      return r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ...base, audio_tracks: [], subtitles: [{ id: SUB_ID, language: 'en', label: 'English captions' }] }),
      });
    });
    await page.route('**/api/playback/start', (r) => r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=CAPTION_TOKEN` }),
    }));
    await page.route(`**/api/files/${FILE_ID}/subtitles/${SUB_ID}`, (r) => r.fulfill({ status: 200, contentType: 'text/vtt', body: VTT }));
    await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, SOURCE, 'video/x-matroska'));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.locator('.card').first()).toBeVisible();
    await page.getByRole('button', { name: new RegExp(`^Play .* ${TITLE} `) }).click();

    const video = page.locator('video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement & { webkitVideoDecodedByteCount?: number }) => v.webkitVideoDecodedByteCount ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);

    // The browser keeps the cues but draws nothing: the track is 'hidden', never 'showing'.
    const mode = await video.evaluate((v: HTMLVideoElement) => {
      const tracks = Array.from(v.textTracks).filter((t) => t.kind === 'subtitles');
      return tracks.map((t) => t.mode);
    });
    expect(mode).toContain('hidden');
    expect(mode).not.toContain('showing');

    const caption = page.locator('.hp-caption');
    await expect(caption).toHaveText(CUE, { timeout: 15_000 });

    // Size: 1.1 × the device's font size.
    // The contract is 1.1 × the device's own font token (--hp-fs), which the player scales per screen.
    const tokenFs = await page.locator('[data-hp-root]').first().evaluate((el) =>
      parseFloat(getComputedStyle(el).getPropertyValue('--hp-fs')));
    expect(tokenFs).toBeGreaterThan(0);
    const fontPx = await caption.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(Math.abs(fontPx - tokenFs * 1.1)).toBeLessThan(0.25);

    // Position: above the bottom bar while the controls show.
    await page.mouse.move(200, 200);
    const bar = page.locator('.hp-bottom-panel').first();
    await expect(bar).toBeVisible();
    const capBox = await caption.boundingBox();
    const barBox = await bar.boundingBox();
    expect(capBox && barBox && capBox.y + capBox.height <= barBox.y + 1).toBe(true);

    // Set CAPTION_SHOT_DIR to keep the picture for owner approval (Playwright drops attachments of passing tests).
    const shotDir = process.env.CAPTION_SHOT_DIR;
    await page.screenshot({ path: shotDir ? path.join(shotDir, `caption-${device}.png`) : testInfo.outputPath(`caption-${device}.png`) });

    // Phone only: locked controls do not hide the caption line (subtitles keep showing while the touch lock is on).
    if (device === 'phone') {
      // On a phone the controls hide when idle: a tap on the picture shows them, then the lock button is reachable.
      await page.locator('[data-hp-root] video').first().tap({ position: { x: 195, y: 300 } });
      await expect(page.locator('[data-hp-wrap][data-on="1"]').first()).toBeVisible();
      await page.getByRole('button', { name: 'Lock controls' }).click();
      await expect(caption).toHaveText(CUE);
    }
  });
});

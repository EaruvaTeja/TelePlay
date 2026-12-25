import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.2.5 fallbacks: a missing or failing optional track never shows the error card.
//  U3.2.5.1  a failing subtitle turns Off with a short note; a saved subtitle the file lacks turns Off silently;
//            a saved audio track the file lacks plays the default.
//  U3.2.5.2  a picture that decodes with no audio shows "Audio can't play in this browser for this file."
// Needs ffmpeg on PATH to build the samples (web/e2e/media/samples, git-ignored).

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const GOOD_SOURCE = path.join(SAMPLES, 'caption_layout.mkv');   // H.264 + AAC, decodable
const SILENT_SOURCE = path.join(SAMPLES, 'silent_audio.mkv');   // H.264 + WMA, audio Chrome cannot decode
const FILE_ID = 1;
const SUB_ID = 7;
const TITLE = 'Harbour Lights';
const CUE = 'Fallback check line';
const VTT = `WEBVTT\n\n00:00:00.000 --> 00:00:30.000\n${CUE}\n`;
const ERROR_CARD_TEXT = /Something went wrong|couldn't get this video back|Could not start playback|can't decode this file/;

function ffmpegAvailable(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

function buildSilentSample() {
  if (fs.existsSync(SILENT_SOURCE)) return;
  fs.mkdirSync(SAMPLES, { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25',
    '-c:a', 'wmav2', SILENT_SOURCE,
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

type Setup = {
  source: string;
  audioTracks: unknown[];
  subtitles: unknown[];
  prefs: Record<string, unknown>;
  subtitleStatus?: number;
};

async function openPlayer(page: import('@playwright/test').Page, s: Setup) {
  await page.addInitScript((prefs: Record<string, unknown>) => {
    localStorage.setItem('access_token', 'T');
    localStorage.setItem('hearth_player_prefs', JSON.stringify(prefs));
  }, s.prefs);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route(new RegExp(`/api/files/${FILE_ID}$`), (r) => {
    const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ...base, audio_tracks: s.audioTracks, subtitles: s.subtitles }),
    });
  });
  await page.route('**/api/playback/start', (r) => r.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=FALLBACK_TOKEN` }),
  }));
  await page.route(`**/api/files/${FILE_ID}/subtitles/${SUB_ID}`, (r) => (s.subtitleStatus
    ? r.fulfill({ status: s.subtitleStatus, contentType: 'application/json', body: '{"detail":"Not Found"}' })
    : r.fulfill({ status: 200, contentType: 'text/vtt', body: VTT })));
  await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, s.source, 'video/x-matroska'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`^Play .* ${TITLE} `) }).click();
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 })
    .toBeGreaterThan(0.3);
}

const ENGLISH_SUB = [{ id: SUB_ID, language: 'en', label: 'English captions' }];
const ONE_AUDIO = [{ index: 0, label: 'English', language: 'eng', codec: 'aac', channels: 2, default: true }];

test.describe('U3.2.5 fallbacks for missing or failing tracks', () => {
  test.beforeAll(() => {
    test.skip(!ffmpegAvailable(), 'ffmpeg is needed to build the silent sample');
    buildSilentSample();
  });

  test('U3.2.5.1 a failing subtitle turns Off with a short note and no error card (T-U3.2.5.1-E2E-01)', async ({ page }) => {
    await openPlayer(page, {
      source: GOOD_SOURCE, audioTracks: ONE_AUDIO, subtitles: ENGLISH_SUB,
      prefs: { subtitleLang: `en-${SUB_ID}` }, subtitleStatus: 404,
    });
    await expect(page.getByText("Subtitles couldn't load. Playing without them.")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(ERROR_CARD_TEXT)).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hearth_player_prefs') ?? '{}'));
    expect(saved.subtitleLang).toBe('off');
    // Playback goes on.
    const before = await page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime);
    await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 })
      .toBeGreaterThan(before + 0.5);
  });

  test('U3.2.5.1 a saved subtitle the file does not have turns Off silently (T-U3.2.5.1-E2E-02)', async ({ page }) => {
    await openPlayer(page, {
      source: GOOD_SOURCE, audioTracks: ONE_AUDIO, subtitles: [],
      prefs: { subtitleLang: `en-${SUB_ID}` },
    });
    await expect(page.getByText(ERROR_CARD_TEXT)).toHaveCount(0);
    await expect(page.getByText(/Subtitles couldn't load/)).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hearth_player_prefs') ?? '{}'));
    expect(saved.subtitleLang).toBe('off');
  });

  test('U3.2.5.1 a saved audio track the file does not have plays the default (T-U3.2.5.1-E2E-03)', async ({ page }) => {
    await openPlayer(page, {
      source: GOOD_SOURCE, audioTracks: ONE_AUDIO, subtitles: [],
      prefs: { audioIndex: 5 },
    });
    await expect(page.getByText(ERROR_CARD_TEXT)).toHaveCount(0);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hearth_player_prefs') ?? '{}'));
    expect(saved.audioIndex ?? null).toBeNull();
  });

  test('U3.2.5.2 a picture with no audio shows the note, not the error card (T-U3.2.5.2-E2E-01)', async ({ page }, testInfo) => {
    await openPlayer(page, { source: SILENT_SOURCE, audioTracks: ONE_AUDIO, subtitles: [], prefs: {} });
    await expect(page.getByText("Audio can't play in this browser for this file.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(ERROR_CARD_TEXT)).toHaveCount(0);
    // Set CAPTION_SHOT_DIR to keep the picture for the owner's device check (OWNER_ACTIONS P).
    const shotDir = process.env.CAPTION_SHOT_DIR;
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `silent-note-${testInfo.project.name}.png`) });
  });

  test('U3.2.5.2 a file whose audio plays shows no note (T-U3.2.5.2-E2E-02)', async ({ page }) => {
    await openPlayer(page, { source: GOOD_SOURCE, audioTracks: ONE_AUDIO, subtitles: [], prefs: {} });
    await page.waitForTimeout(4_000);
    await expect(page.getByText("Audio can't play in this browser for this file.")).toHaveCount(0);
  });
});

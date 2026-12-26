import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.2.1 — audio-track switching through the remux path (real player, local media).
// The remux responses are produced by the same ffmpeg arguments as backend/app/remux.py
// (copy video, copy or AAC-transcode one audio track, fragmented MP4, start 0).
// Laptop project only. Needs ffmpeg and ffprobe on PATH; skipped otherwise.

const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');
const SOURCE = path.join(SAMPLES, 'lang_multi.mkv');
const FILE_ID = 9;
const TITLE = 'Winter Garden';

// Track ordinal → what the file carries. Track 0 is Chinese and is the default.
const TRACKS = [
  { index: 0, label: 'Chinese', language: 'zho', codec: 'aac', channels: 2, default: true, out: 'lang_t0.mp4', transcode: false },
  { index: 1, label: 'Telugu', language: 'tel', codec: 'aac', channels: 2, default: false, out: 'lang_t1.mp4', transcode: false },
  { index: 2, label: 'Hindi', language: 'hin', codec: 'ac3', channels: 2, default: false, out: 'lang_t2.mp4', transcode: true },
  { index: 3, label: 'English', language: 'eng', codec: 'aac', channels: 2, default: false, out: 'lang_t3.mp4', transcode: false },
];

function samplePath(name: string) {
  return path.join(SAMPLES, name);
}

function ffmpegAvailable(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Build the source and the per-track remux outputs exactly as the backend does (start 0). */
function buildFixtures(): string {
  fs.mkdirSync(SAMPLES, { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=880:duration=12',
    '-f', 'lavfi', '-i', 'sine=frequency=990:duration=12',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:a', '-map', '4:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '3.1',
    '-c:a:0', 'aac', '-c:a:1', 'aac', '-c:a:2', 'ac3', '-c:a:3', 'aac',
    '-metadata:s:a:0', 'language=zho', '-metadata:s:a:1', 'language=tel',
    '-metadata:s:a:2', 'language=hin', '-metadata:s:a:3', 'language=eng',
    '-disposition:a:0', 'default', '-disposition:a:1', '0', '-disposition:a:2', '0', '-disposition:a:3', '0',
    SOURCE,
  ]);
  for (const t of TRACKS) {
    const audio = t.transcode ? ['-c:a', 'aac', '-b:a', '160k', '-ac', '2'] : ['-c:a', 'copy'];
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-copyts', '-i', SOURCE,
      '-map', '0:v:0', '-map', `0:a:${t.index}`, '-sn', '-dn', '-c:v', 'copy', ...audio,
      '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', samplePath(t.out),
    ]);
  }
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', SOURCE]).toString());
  const v = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const profile = ({ High: 0x64, Main: 0x4d, Baseline: 0x42, 'Constrained Baseline': 0x42 } as Record<string, number>)[v.profile];
  return `avc1.${profile.toString(16).padStart(2, '0')}00${Number(v.level).toString(16).padStart(2, '0')}`;
}

async function serveFile(route: Route, file: string, mime: string) {
  const body = fs.readFileSync(file);
  const range = route.request().headers()['range'];
  if (!range) return route.fulfill({ status: 200, contentType: mime, headers: { 'Accept-Ranges': 'bytes' }, body });
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const start = m && m[1] ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : body.length - 1;
  return route.fulfill({
    status: 206,
    contentType: mime,
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}` },
    body: body.subarray(start, end + 1),
  });
}

test.describe('U3.2.1 audio switching through the remux path (real player)', () => {
  let videoCodec = '';
  // Playwright needs an object pattern as the first argument; the fixtures are not requested here.
  // eslint-disable-next-line no-empty-pattern
  test.beforeAll(({}, workerInfo) => {
    // Checked before any fixture is written: the other projects would rewrite the same files concurrently.
    test.skip(workerInfo.project.name !== 'laptop', 'audio switching runs once, on the laptop project');
    test.skip(!ffmpegAvailable(), 'ffmpeg and ffprobe are needed');
    videoCodec = buildFixtures();
  });

  test('menu shows only Original/Default and preferred tracks; switching works and keeps position (T-U3.2.1-E2E-01)', async ({ page }) => {
    test.setTimeout(120_000);
    const remuxRequests: string[] = [];

    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.addInitScript(SEEDED_RANDOM);
    await page.route(/^https:\/\/fonts\./, (r) => r.abort());
    await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
    // File details carry the probed audio tracks (the library fixture has none).
    await page.route(new RegExp(`/api/files/${FILE_ID}$`), async (r) => {
      const base = FIXTURE_FILES.find((f) => f.id === FILE_ID) as Record<string, unknown>;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...base, audio_tracks: TRACKS.map(({ out: _out, transcode: _transcode, ...t }) => t) }) });
    });
    await page.route('**/api/playback/start', (r) => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${FILE_ID}?t=AUDIT_TOKEN` }),
    }));
    // Direct stream (default track). Registered before the remux route, so the remux route wins.
    await page.route(`**/api/stream/${FILE_ID}?**`, (r) => serveFile(r, SOURCE, 'video/x-matroska'));
    await page.route(`**/api/stream/${FILE_ID}/remux**`, (r) => {
      const url = new URL(r.request().url());
      const track = Number(url.searchParams.get('track'));
      const t = TRACKS.find((x) => x.index === track);
      remuxRequests.push(`track=${track} start=${url.searchParams.get('start')}`);
      if (!t) return r.fulfill({ status: 404 });
      return r.fulfill({
        status: 200,
        contentType: 'video/mp4',
        headers: {
          'Cache-Control': 'no-store',
          'X-Remux-Codecs': `${videoCodec},mp4a.40.2`,
          'X-Remux-Start': '0.000',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'X-Remux-Codecs, X-Remux-Start',
        },
        body: fs.readFileSync(samplePath(t.out)),
      });
    });

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.locator('.card').first()).toBeVisible();
    await page.getByRole('button', { name: new RegExp(`^Play .* ${TITLE} `) }).click();

    const video = page.locator('video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement & { webkitVideoDecodedByteCount?: number }) => v.webkitVideoDecodedByteCount ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
    await page.keyboard.press('Escape').catch(() => undefined);

    // Open settings and check the audio options (Chinese is hidden, Original/Default is shown once).
    await page.getByRole('button', { name: 'Settings' }).click();
    const group = page.getByRole('radiogroup', { name: 'Audio tracks' });
    await expect(group.getByRole('radio')).toHaveText(['Original / Default · AAC · Stereo', 'Telugu · AAC · Stereo', 'Hindi · AC-3 · Stereo', 'English · AAC · Stereo']);
    expect(remuxRequests).toEqual([]); // default track plays directly

    // Telugu: remux (stream-copy audio). Playback must be on the MSE source and produce audio.
    await group.getByRole('radio', { name: 'Telugu' }).click();
    await expect.poll(() => video.evaluate((v) => v.currentSrc.startsWith('blob:')), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) => v.webkitAudioDecodedByteCount ?? 0), { timeout: 20_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(2500);
    const beforeSwitch = await video.evaluate((v) => v.currentTime);
    expect(beforeSwitch).toBeGreaterThan(1);
    expect(remuxRequests.some((x) => x.startsWith('track=1 '))).toBe(true);

    // Hindi (AC-3 source, transcoded to AAC): the new session must be the one playing, with its own audio,
    // and the position must carry over within bounds.
    const teluguSrc = await video.evaluate((v) => v.currentSrc);
    const audioBefore = await video.evaluate((v: HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) => v.webkitAudioDecodedByteCount ?? 0);
    await group.getByRole('radio', { name: 'Hindi' }).click();
    await expect.poll(() => remuxRequests.some((x) => x.startsWith('track=2 ')), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => video.evaluate((v) => v.currentSrc), { timeout: 20_000 }).not.toBe(teluguSrc);
    await expect.poll(() => video.evaluate((v) => v.currentSrc.startsWith('blob:')), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) => v.webkitAudioDecodedByteCount ?? 0), { timeout: 20_000 }).toBeGreaterThan(audioBefore);
    await expect.poll(() => video.evaluate((v) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(beforeSwitch + 0.3);
    const afterSwitch = await video.evaluate((v) => v.currentTime);
    expect(afterSwitch).toBeGreaterThanOrEqual(beforeSwitch - 1.5);
    expect(afterSwitch).toBeLessThan(beforeSwitch + 6);

    // Back to Original / Default: the direct stream again (not blob, no new remux request).
    const remuxCount = remuxRequests.length;
    await group.getByRole('radio', { name: 'Original / Default' }).click();
    await expect.poll(() => video.evaluate((v) => v.currentSrc.startsWith('blob:')), { timeout: 20_000 }).toBe(false);
    expect(remuxRequests.length).toBe(remuxCount);

    await expect(page.getByRole('alert', { name: 'Playback error' })).toHaveCount(0);
  });
});

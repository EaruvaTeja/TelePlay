import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Route } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.1 Audit and reproduction (U3.1.1 compatibility matrix, U3.1.2 playback baseline).
// These tests RECORD measurements. They do not gate on the known gaps (B-2, B-4, U3.3.1);
// those are decided and fixed in U3.2 and U3.3. Samples come from web/e2e/media/make-samples.sh.
// Local measurements are a lower bound: no Telegram, no VPS, no real network.
const APP = 'http://localhost:4173';
const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples');

function samplePath(name: string): string | null {
  const p = path.join(SAMPLES, name);
  return fs.existsSync(p) ? p : null;
}

// Serves a local sample with HTTP range support, like the backend's byte-range stream.
async function serveSample(route: Route, file: string, mime: string) {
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

const CODEC_CASES: Array<{ file: string; mime: string }> = [
  { file: 'h264_aac.mp4', mime: 'video/mp4' },
  { file: 'h264_aac.mkv', mime: 'video/x-matroska' },
  { file: 'h264_ac3.mkv', mime: 'video/x-matroska' },
  { file: 'hevc_ac3.mp4', mime: 'video/mp4' },
  { file: 'hevc_ac3.mkv', mime: 'video/x-matroska' },
  { file: 'multi_audio.mkv', mime: 'video/x-matroska' },
  { file: 'vp9_opus.webm', mime: 'video/webm' },
];

test.describe('U3.1.1 compatibility matrix (bare media element)', () => {
  test.beforeEach(() => {
    const testInfo = test.info();
    test.skip(testInfo.project.name !== 'laptop', 'the matrix runs once, on the laptop project');
    test.skip(!samplePath('h264_aac.mp4'), 'run web/e2e/media/make-samples.sh first');
  });

  test('records what this browser decodes for each sample (T-U3.1.1-01)', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.route(/^https:\/\/fonts\./, (r) => r.abort());
    await page.route('**/__samples/**', (r) => {
      const name = decodeURIComponent(new URL(r.request().url()).pathname.replace('/__samples/', ''));
      const c = CODEC_CASES.find((x) => x.file === name);
      const file = samplePath(name);
      if (!c || !file) return r.fulfill({ status: 404 });
      return serveSample(r, file, c.mime);
    });
    await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' });

    const rows: string[] = [];
    for (const c of CODEC_CASES) {
      const res = await page.evaluate(async (src) => {
        const v = document.createElement('video');
        v.muted = false; v.volume = 0.01; v.preload = 'auto'; v.src = src;
        const t0 = performance.now();
        const frame = new Promise<'frame'>((res) => {
          if ('requestVideoFrameCallback' in v) (v as HTMLVideoElement & { requestVideoFrameCallback: (cb: () => void) => void }).requestVideoFrameCallback(() => res('frame'));
          else v.addEventListener('loadeddata', () => res('frame'), { once: true });
        });
        const err = new Promise<string>((res) => v.addEventListener('error', () => res(`error:${v.error?.code ?? '?'}`), { once: true }));
        const outcome = await Promise.race([frame, err, new Promise<string>((r) => setTimeout(() => r('timeout'), 15000))]);
        const ttff = outcome === 'frame' ? Math.round(performance.now() - t0) : null;
        if (outcome === 'frame') { await v.play().catch(() => undefined); await new Promise((r) => setTimeout(r, 2000)); }
        const w = v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number; webkitVideoDecodedByteCount?: number };
        return {
          outcome, ttff,
          canPlay: document.createElement('video').canPlayType(src.endsWith('.webm') ? 'video/webm; codecs="vp9, opus"' : 'video/mp4'),
          videoBytes: w.webkitVideoDecodedByteCount ?? null,
          audioBytes: w.webkitAudioDecodedByteCount ?? null,
          size: `${v.videoWidth}x${v.videoHeight}`,
        };
      }, `/__samples/${encodeURIComponent(c.file)}`);
      rows.push(`${c.file} | frame: ${res.outcome} | first frame ${res.ttff ?? '-'} ms | video bytes ${res.videoBytes} | audio bytes ${res.audioBytes} | ${res.size}`);
    }
    const report = `Compatibility matrix (${testInfo.project.name}, ${await page.evaluate(() => navigator.userAgent)}):\n${rows.join('\n')}`;
    testInfo.annotations.push({ type: 'matrix', description: report });
    console.log(report);
    // Harness sanity only: the plain H.264/AAC MP4 must decode here, or the matrix means nothing.
    expect(rows.find((r) => r.startsWith('h264_aac.mp4'))).toContain('frame: frame');
  });
});

const BASELINE: Array<{ id: number; file: string; mime: string; title: string }> = [
  { id: 4, file: 'h264_aac.mp4', mime: 'video/mp4', title: 'Market Day' },
  { id: 1, file: 'h264_aac.mkv', mime: 'video/x-matroska', title: 'Harbour Lights' },
  { id: 6, file: 'h264_ac3.mkv', mime: 'video/x-matroska', title: 'Small Kitchen' },
  { id: 3, file: 'hevc_ac3.mkv', mime: 'video/x-matroska', title: 'Mountain Road' },
  { id: 9, file: 'multi_audio.mkv', mime: 'video/x-matroska', title: 'Winter Garden' },
];

test.describe('U3.1.2 playback baseline (real player, local media)', () => {
  test.beforeEach(() => {
    const testInfo = test.info();
    test.skip(testInfo.project.name !== 'laptop', 'the baseline runs once, on the laptop project');
    test.skip(!samplePath('h264_aac.mp4'), 'run web/e2e/media/make-samples.sh first');
  });

  test('time to first frame, rebuffers and seek latency per file (T-U3.1.2-01)', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.addInitScript(SEEDED_RANDOM);
    await page.route(/^https:\/\/fonts\./, (r) => r.abort());
    await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
    await page.route('**/api/playback/start', (r) => {
      const id = Number(JSON.parse(r.request().postData() ?? '{}').file_id);
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${id}?t=AUDIT_TOKEN` }),
      });
    });
    await page.route('**/api/stream/**', (r) => {
      const id = Number(new URL(r.request().url()).pathname.split('/').pop());
      const c = BASELINE.find((b) => b.id === id);
      const file = c && samplePath(c.file);
      if (!c || !file) return r.fulfill({ status: 404 });
      return serveSample(r, file, c.mime);
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.locator('.card').first()).toBeVisible();

    const rows: string[] = [];
    for (const c of BASELINE) {
      await page.evaluate(() => {
        const w = window as unknown as { __rebuffer: number; __playing: boolean; __seekStart: number | null; __seekMs: number | null; __playMs: number | null };
        w.__rebuffer = 0; w.__playing = false; w.__seekStart = null; w.__seekMs = null; w.__playMs = null;
        document.addEventListener('playing', () => { w.__playing = true; }, true);
        document.addEventListener('waiting', () => { if (w.__playing) w.__rebuffer += 1; }, true);
        document.addEventListener('seeked', () => { if (w.__seekStart !== null && w.__seekMs === null) w.__seekMs = performance.now() - w.__seekStart; }, true);
      });
      const card = page.getByRole('button', { name: new RegExp(`^Play .* ${c.title} `) });
      await card.scrollIntoViewIfNeeded();
      const t0 = await page.evaluate(() => performance.now());
      await card.click();
      let ttff: number | null = null;
      let alertText = '';
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const alert = page.getByRole('alert', { name: 'Playback error' });
        if (await alert.count()) { alertText = ((await alert.first().textContent()) ?? '').trim(); break; }
        const decoded = await page.evaluate(() => {
          const v = document.querySelector('video') as (HTMLVideoElement & { webkitVideoDecodedByteCount?: number }) | null;
          return v && (v.webkitVideoDecodedByteCount ?? 0) > 0 ? performance.now() : null;
        });
        if (decoded !== null) { ttff = Math.round(decoded - t0); break; }
        await page.waitForTimeout(100);
      }
      if (ttff !== null) {
        await page.evaluate(() => { const v = document.querySelector('video'); if (v && v.paused) void v.play().catch(() => undefined); });
        await page.waitForTimeout(4000);
        const audioBytes = await page.evaluate(() => (document.querySelector('video') as (HTMLVideoElement & { webkitAudioDecodedByteCount?: number }) | null)?.webkitAudioDecodedByteCount ?? null);
        await page.evaluate(() => { const v = document.querySelector('video'); if (v) { (window as unknown as { __seekStart: number }).__seekStart = performance.now(); v.currentTime = 12; } });
        await page.waitForTimeout(3000);
        const seek = await page.evaluate(() => (window as unknown as { __seekMs: number | null }).__seekMs);
        const stats = await page.evaluate(() => (window as unknown as { __rebuffer: number }).__rebuffer);
        rows.push(`${c.file} | first frame ${ttff} ms | audio bytes after 4 s ${audioBytes} | rebuffers ${stats} | seek to 12 s ${seek === null ? 'not seen' : Math.round(seek) + ' ms'}`);
      } else {
        rows.push(`${c.file} | no first frame | ${alertText ? `error card: "${alertText.slice(0, 80)}"` : 'no error card within 30 s'}`);
      }
      await page.keyboard.press('Escape');
      await expect(page.locator('video')).toHaveCount(0, { timeout: 8000 }).catch(() => undefined);
      await page.waitForTimeout(200);
    }
    const report = `Playback baseline (local media, laptop Chrome, not Telegram):\n${rows.join('\n')}`;
    testInfo.annotations.push({ type: 'baseline', description: report });
    console.log(report);
    expect(rows.find((r) => r.startsWith('h264_aac.mp4'))).toContain('first frame');
  });
});

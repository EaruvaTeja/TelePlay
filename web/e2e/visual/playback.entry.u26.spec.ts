import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U2.6.2: every library card opens a playable source or a clear error; none is left blank or loading.
// T-U2.6.2-01: each card reaches one of two outcomes. A real codec check needs real media, so the stream
// here is not a video: the browser refuses it, and the player must show its clear error ("Can't play this video").
const APP = 'http://localhost:4173';

type Outcome = { kind: 'source' | 'error' | 'stuck'; text: string };

async function outcomeOf(page: Page): Promise<Outcome> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const alert = page.getByRole('alert', { name: 'Playback error' });
    if (await alert.count()) {
      return { kind: 'error', text: ((await alert.first().textContent({ timeout: 2000 }).catch(() => '')) ?? '').trim() };
    }
    await page.waitForTimeout(200);
  }
  const srcs = await page.locator('video').evaluateAll((els) => els.map((v) => (v as HTMLVideoElement).currentSrc || (v as HTMLVideoElement).src)).catch(() => [] as string[]);
  return srcs.some(Boolean) ? { kind: 'source', text: '' } : { kind: 'stuck', text: '' };
}

test('every library card opens a playable source or a clear error (U2.6.2)', async ({ page }, testInfo) => {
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
      body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: `/api/stream/${id}?t=FIXTURE_STREAM_TOKEN` }),
    });
  });
  await page.route('**/api/stream/**', (r) => r.fulfill({ status: 200, contentType: 'video/mp4', body: 'not-a-real-video' }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();

  const cards = page.getByRole('button', { name: /^Play / });
  const total = await cards.count();
  expect(total).toBe(FIXTURE_FILES.length);

  const report: string[] = [];
  for (let i = 0; i < total; i += 1) {
    const label = (await cards.nth(i).getAttribute('aria-label')) ?? `card ${i}`;
    await cards.nth(i).scrollIntoViewIfNeeded();
    await cards.nth(i).click({ timeout: 5000 });
    const result = await outcomeOf(page);
    report.push(`${label} -> ${result.kind}${result.text ? `: ${result.text.slice(0, 80)}` : ''}`);
    await page.keyboard.press('Escape');
    await expect(page.locator('video')).toHaveCount(0, { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(150);
  }
  console.log(`${testInfo.project.name}\n${report.join('\n')}`);
  expect(report.filter((r) => r.includes('-> stuck'))).toEqual([]);
  expect(report.filter((r) => r.includes('-> error: ') === false)).toEqual([]);
});

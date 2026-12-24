import { test, expect } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U2.6.1 (bug B-6): hovering or focusing a card must not open a playback session.
// T-U2.6.1-01: hover and focus on 20 cards -> no /playback/start request, so no device slot is used.
const APP = 'http://localhost:4173';

test('hover and focus on 20 cards start no playback session (U2.6.1)', async ({ page }, testInfo) => {
  const startRequests: string[] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => {
    const req = r.request();
    if (req.method() === 'POST' && req.url().includes('/playback/start')) startRequests.push(req.url());
    return homeApi(r, 'admin', { library: FIXTURE_FILES });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();

  const cards = page.getByRole('button', { name: /^Play / });
  const count = Math.min(20, await cards.count());
  expect(count).toBeGreaterThan(0);

  for (let i = 0; i < count; i += 1) {
    const card = cards.nth(i);
    await card.scrollIntoViewIfNeeded();
    await card.hover({ timeout: 5000 });
    await card.focus();
  }
  await page.waitForTimeout(600); // longer than the old 220 ms prewarm delay

  expect(startRequests, `${testInfo.project.name}: hover/focus must not start playback`).toEqual([]);
});

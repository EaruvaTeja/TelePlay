import { test, expect } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U2.5.5: a guest sees no delete controls and never sends a delete request.
const APP = 'http://localhost:4173';

test('a guest has no delete or manage controls and sends no delete request (U2.5.5)', async ({ page }, testInfo) => {
  const deleteRequests: string[] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => {
    const req = r.request();
    if (req.method() === 'DELETE' || req.url().includes('/batch-delete')) deleteRequests.push(`${req.method()} ${req.url()}`);
    return homeApi(r, 'guest', { library: FIXTURE_FILES });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('h2.card-title').first()).toBeVisible();

  // The Manage menu is for everyone (thumbnails), but the library items are admin-only.
  if (testInfo.project.name === 'phone') {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
  }
  await expect(page.getByText('Manage videos', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Add videos', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  await expect(page.locator('.card').first()).toHaveAttribute('aria-label', /^Play /);

  await page.keyboard.press('Escape'); // close the Manage or More menu before touching the list
  await page.locator('.card').first().click({ timeout: 5000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(deleteRequests).toEqual([]);
});

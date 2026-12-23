import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, type FixtureFile } from '../fixtures/home';

// U2.5.3: a partial delete names the videos that were not deleted.
const APP = 'http://localhost:4173';

function library(count: number): FixtureFile[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    file_name: `Clip ${String(i + 1).padStart(2, '0')}.mp4`,
    file_type: 'video',
    file_size: 1000 + i,
    mime_type: 'video/mp4',
    duration: 600,
    width: 1280,
    height: 720,
    thumbnail_url: null,
    created_at: `2026-11-01T10:00:${String(i).padStart(2, '0')}Z`,
    last_pos: 0,
    completed: false,
  }));
}

test('a partial delete names the videos that were not deleted (U2.5.3)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the names are the same on every size; laptop is enough here');
  const lib = library(30);
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => {
    if (r.request().url().includes('/files/batch-delete') && r.request().method() === 'POST') {
      const ids = JSON.parse(r.request().postData() ?? '[]') as number[];
      // Telegram confirms nothing: every selected video is reported as not deleted.
      return r.fulfill({
        status: 207,
        contentType: 'application/json',
        body: JSON.stringify({ deleted: [], failed_telegram: ids, failed_db: [], message: 'partial', telegram_reasons: {} }),
      });
    }
    return homeApi(r, 'admin', { library: lib });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('h2.card-title').first()).toBeVisible();
  await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
  await page.getByRole('menu', { name: 'Manage library' }).getByText('Manage videos', { exact: true }).click();
  const first = await page.locator('.grid .card').nth(0).locator('h2.card-title').textContent();
  const second = await page.locator('.grid .card').nth(1).locator('h2.card-title').textContent();
  await page.locator('.grid .card').nth(0).click();
  await page.locator('.grid .card').nth(1).click();
  await page.getByRole('button', { name: /^Delete selected/ }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: /^Delete videos/ }).click();
  await expect(dialog.getByRole('alert')).toContainText(`Not deleted: ${first}, ${second}.`);
  await expect(dialog).toBeVisible();
});

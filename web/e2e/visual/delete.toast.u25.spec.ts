import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, type FixtureFile } from '../fixtures/home';

// U2.5.4: one toast per delete outcome, and no duplicate request or toast from a double press.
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

async function openSelection(page: Page, testInfo: { project: { name: string } }, count: number) {
  let lib = library(count);
  const requests: number[][] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', async (r) => {
    if (r.request().url().includes('/files/batch-delete') && r.request().method() === 'POST') {
      const ids = JSON.parse(r.request().postData() ?? '[]') as number[];
      requests.push(ids);
      await new Promise((resolve) => setTimeout(resolve, 150)); // a real request takes time
      lib = lib.filter((f) => !ids.includes(f.id));
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ deleted: ids, failed_telegram: [], failed_db: [], message: 'ok' }),
      });
    }
    return homeApi(r, 'admin', { library: lib });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('h2.card-title').first()).toBeVisible();
  if (testInfo.project.name === 'phone') {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('dialog', { name: 'More actions' }).getByText('Manage videos', { exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
    await page.getByRole('menu', { name: 'Manage library' }).getByText('Manage videos', { exact: true }).click();
  }
  await page.locator('.grid .card').nth(0).click();
  await page.locator('.grid .card').nth(1).click();
  await page.getByRole('button', { name: /^Delete selected/ }).click();
  return { dialog: page.getByRole('alertdialog'), requests };
}

test('a double press of Delete sends one request and shows one toast (U2.5.4)', async ({ page }, testInfo) => {
  const { dialog, requests } = await openSelection(page, testInfo, 6);
  const confirm = dialog.getByRole('button', { name: /^Delete videos/ });
  await confirm.dblclick();
  await expect(dialog).toBeHidden();
  await expect.poll(() => requests.length).toBe(1);
  await page.waitForTimeout(400);
  expect(requests).toHaveLength(1);
  const toasts = page.locator('[role="status"], [role="alert"]').filter({ hasText: 'deleted from your library' });
  await expect(toasts).toHaveCount(1);
});

test('a successful batch delete shows exactly one success toast (U2.5.4)', async ({ page }, testInfo) => {
  const { dialog, requests } = await openSelection(page, testInfo, 6);
  await dialog.getByRole('button', { name: /^Delete videos/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => requests.length).toBe(1);
  const toasts = page.locator('[role="status"], [role="alert"]').filter({ hasText: 'deleted from your library' });
  await expect(toasts).toHaveCount(1);
  await expect(toasts.first()).toContainText('2 videos deleted from your library and Telegram.');
});

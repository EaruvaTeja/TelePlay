import { test, expect, type Page } from '@playwright/test';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// E3.3 behaviour on the home screen (admin): manage mode, several-select, the batch confirmation.
const APP = 'http://localhost:4173';

async function openAdminHome(page: Page, batchBodies: number[][]) {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route(`${APP}/api/**`, (r) => {
    if (r.request().url().includes('/files/batch-delete') && r.request().method() === 'POST') {
      batchBodies.push(JSON.parse(r.request().postData() ?? '[]') as number[]);
      return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    return homeApi(r, 'admin');
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
}

test('several-select, a single confirmation, Cancel focused, Escape closes, one batch request (E3.3)', async ({ page }) => {
  const bodies: number[][] = [];
  await openAdminHome(page, bodies);
  await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
  await page.getByRole('button', { name: 'Select several', exact: true }).click();
  await expect(page.getByText('Select videos to delete', { exact: true })).toBeVisible();
  await page.locator('.grid .card').nth(0).click();
  await page.locator('.grid .card').nth(2).click();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete selected', exact: true }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('heading', { name: 'Delete 2 videos?' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(bodies).toHaveLength(0);
  await page.getByRole('button', { name: 'Delete selected', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toHaveLength(2);
});

test('the Add sheet opens from the header, names the bot, and Escape closes it (E3.3.2)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'phone reaches Add through the More menu');
  await openAdminHome(page, []);
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add videos' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('Forward a video to @hearth_bot on Telegram', { exact: false })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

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

test('several-select, a single confirmation, Cancel focused, Escape closes, one batch request (E3.3)', async ({ page }, testInfo) => {
  const bodies: number[][] = [];
  await openAdminHome(page, bodies);
  if (testInfo.project.name === 'phone') {
    // below 60rem the admin actions live in the More menu
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('dialog', { name: 'More actions' }).getByRole('button', { name: 'Manage', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
  }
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

// E3.4 states
test('a search that matches nothing shows the design panel; Clear restores the library (E3.4.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the search field is the same on every size; laptop is enough here');
  await openAdminHome(page, []);
  await page.getByRole('searchbox').fill('zzz-no-such-title');
  await expect(page.getByRole('heading', { name: 'No videos match "zzz-no-such-title".' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
});

test('a guest sees the empty-library wording without admin instructions (E3.4.1)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route(`${APP}/api/**`, (r) => {
    const u = r.request().url();
    if (u.includes('/auth/me')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"role":"guest"}' });
    if (u.includes('/files')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ files: [], total: 0, page: 1, per_page: 24 }) });
    return homeApi(r, 'guest');
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'Your library is empty' })).toBeVisible();
  await expect(page.getByText('Ask the family to add a video.', { exact: true })).toBeVisible();
  await expect(page.getByText('Forward any video file', { exact: false })).toHaveCount(0);
});

test('a failed first load shows the design error panel, and Try again loads the library (E3.4.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'laptop is enough for the state panels');
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  // the server is down: every library request fails, the app's own retries included
  let down = true;
  await page.route(`${APP}/api/**`, (r) => {
    if (r.request().url().includes('/files?') && down) {
      return r.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    }
    return homeApi(r, 'admin');
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: "Couldn't reach your library" })).toBeVisible({ timeout: 30_000 });
  down = false; // the server is back
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
});

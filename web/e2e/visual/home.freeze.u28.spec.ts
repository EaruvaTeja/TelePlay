// U2.8.4 — the Home suite gaps the freeze needs: admin empty library, loading and error states
// in both themes, and the delete dialog in light theme. The rest of the Home behaviour is in
// home.behaviour, themes.behaviour, post-login.behaviour, library.u24 and delete.*.u25.
import { test, expect } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

const APP = 'http://localhost:4173';

// A new visit always starts dark (O-40), so light is chosen with the switch, as a user does.
// The helper asserts the theme it ends on, so a light case cannot pass while running dark.
async function setup(page: import('@playwright/test').Page) {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
}

async function openHome(page: import('@playwright/test').Page, theme: 'dark' | 'light', url = `${APP}/`) {
  await page.goto(url, { waitUntil: 'load' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  if (theme === 'light') {
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

for (const theme of ['dark', 'light'] as const) {
  test(`admin with an empty library is told how to add a video (${theme}) (U2.8.4)`, async ({ page }) => {
    await setup(page);
    await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: [] }));
    await openHome(page, theme);
    await expect(page.getByRole('heading', { name: 'Your library is empty' })).toBeVisible();
    // The bot name comes from /auth/bot/info (fixture: hearth_bot).
    await expect(page.getByText('Forward any video file to @hearth_bot on Telegram.', { exact: false })).toBeVisible();
  });

  test(`the loading skeleton shows while the library loads, then the cards (${theme}) (U2.8.4)`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'the skeleton is the same grid on every size; laptop is enough');
    await setup(page);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/**', async (r) => {
      if (r.request().url().includes('/files?')) await gate;
      return homeApi(r, 'admin');
    });
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.getByRole('status', { name: 'Loading your library' })).toBeVisible();
    if (theme === 'light') await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    release();
    await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading your library' })).toHaveCount(0);
  });

  test(`a failed first load shows the error panel and Try again works (${theme}) (U2.8.4)`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'laptop is enough for the state panels');
    await setup(page);
    let down = true;
    await page.route('**/api/**', (r) => {
      if (r.request().url().includes('/files?') && down) {
        return r.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
      }
      return homeApi(r, 'admin');
    });
    await openHome(page, theme);
    await expect(page.getByRole('heading', { name: "Couldn't reach your library" })).toBeVisible({ timeout: 30_000 });
    down = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  });
}

test('the delete dialog opens and its actions are usable in light theme (U2.8.4)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'laptop', 'hold-to-open is exercised on laptop; touch and TV are in delete.u25 and home.behaviour');
  await setup(page);
  await page.route('**/api/**', (r) => homeApi(r, 'admin'));
  await openHome(page, 'light');
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();

  const card = page.locator('.grid .card').first();
  await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();

  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('heading', { name: 'Delete this video?' })).toBeVisible();
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  const remove = dialog.getByRole('button', { name: 'Delete video', exact: true });
  await expect(cancel).toBeVisible();
  await expect(remove).toBeVisible();
  await expect(cancel).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await cancel.click();
  await expect(dialog).toHaveCount(0);
});

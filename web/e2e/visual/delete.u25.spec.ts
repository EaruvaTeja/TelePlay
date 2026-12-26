import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, type FixtureFile } from '../fixtures/home';

// U2.5 Delete flows. B-3: batch delete must remove the deleted cards on every page, not only page 1.
const APP = 'http://localhost:4173';

function bigLibrary(count: number): FixtureFile[] {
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
    created_at: `2026-11-01T10:00:${String(i).padStart(2, '0')}Z`, // later id = newer = earlier in the list
    last_pos: 0,
    completed: false,
  }));
}

async function openAdminWithPages(page: Page, count: number) {
  // A stateful fake: a batch delete removes the files from the library the list endpoint serves.
  let library = bigLibrary(count);
  const deleteBodies: number[][] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', async (r) => {
    if (r.request().url().includes('/files/batch-delete') && r.request().method() === 'POST') {
      const ids = JSON.parse(r.request().postData() ?? '[]') as number[];
      deleteBodies.push(ids);
      library = library.filter((f) => !ids.includes(f.id));
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ deleted: ids, failed_telegram: [], failed_db: [], message: `Deleted ${ids.length} file(s)` }),
      });
    }
    return homeApi(r, 'admin', { library });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('h2.card-title').first()).toBeVisible();
  await expect.poll(() => page.locator('h2.card-title').count()).toBe(24);
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect.poll(() => page.locator('h2.card-title').count()).toBe(count);
  return { deleteBodies };
}

test('batch delete of files on page 2 removes their cards and the count (B-3, U2.5.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the phone Manage entry is the More sheet; covered by home.behaviour on phone');
  const { deleteBodies } = await openAdminWithPages(page, 30);
  await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
  await page.getByRole('menu', { name: 'Manage library' }).getByText('Manage videos', { exact: true }).click();

  // Two cards from page 2 (positions 25 and 26 of 30, both after the first 24).
  await page.locator('.grid .card').nth(25).click();
  await page.locator('.grid .card').nth(26).click();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  const doomed = await page.locator('.grid .card').nth(25).locator('h2.card-title').textContent();
  const doomed2 = await page.locator('.grid .card').nth(26).locator('h2.card-title').textContent();

  await page.getByRole('button', { name: /^Delete selected/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete videos', exact: true }).click();
  await expect.poll(() => deleteBodies.length).toBe(1);

  await expect(page.locator('h2.card-title', { hasText: doomed! })).toHaveCount(0);
  await expect(page.locator('h2.card-title', { hasText: doomed2! })).toHaveCount(0);
  await expect(page.locator('h2.card-title')).toHaveCount(28);
  await expect(page.getByText('28 videos', { exact: false }).first()).toBeVisible();
});

// ── U2.5.2 modal: focus trap, Escape, busy state, error and retry, focus return, touch ─────────────

type Gate = { release: () => void; wait: Promise<void> };
function gate(): Gate {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

async function openSelectionDelete(
  page: Page,
  testInfo: { project: { name: string } },
  opts: { failTimes?: number; hold?: Gate } = {},
) {
  let library = bigLibrary(30);
  const attempts: number[][] = [];
  let failures = opts.failTimes ?? 0;
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', async (r) => {
    if (r.request().url().includes('/files/batch-delete') && r.request().method() === 'POST') {
      const ids = JSON.parse(r.request().postData() ?? '[]') as number[];
      attempts.push(ids);
      if (opts.hold) await opts.hold.wait;
      if (failures > 0) {
        failures -= 1;
        return r.fulfill({
          status: 207,
          contentType: 'application/json',
          body: JSON.stringify({ deleted: [], failed_telegram: ids, failed_db: [], message: 'failed', telegram_reasons: {} }),
        });
      }
      library = library.filter((f) => !ids.includes(f.id));
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ deleted: ids, failed_telegram: [], failed_db: [], message: 'ok' }),
      });
    }
    return homeApi(r, 'admin', { library });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('h2.card-title').first()).toBeVisible();
  await expect.poll(() => page.locator('h2.card-title').count()).toBe(24);
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect.poll(() => page.locator('h2.card-title').count()).toBe(30);
  if (testInfo.project.name === 'phone') {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('dialog', { name: 'More actions' }).getByText('Manage videos', { exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
    await page.getByRole('menu', { name: 'Manage library' }).getByText('Manage videos', { exact: true }).click();
  }
  await page.locator('.grid .card').nth(0).click();
  await page.locator('.grid .card').nth(1).click();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Delete selected/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  return { dialog, attempts };
}

test('Tab and Shift+Tab stay inside the delete dialog (U2.5.2 focus trap)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keyboard trap is checked on laptop and TV');
  const { dialog } = await openSelectionDelete(page, testInfo);
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role="alertdialog"]'));
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(await inside()).toBe(true);
  }
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
});

test('Escape cannot close the dialog while the delete runs; busy disables the actions (U2.5.2)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keyboard behaviour is checked on laptop and TV');
  const hold = gate();
  const { dialog, attempts } = await openSelectionDelete(page, testInfo, { hold });
  await dialog.getByRole('button', { name: /^Delete videos/ }).click();
  await expect(dialog).toHaveAttribute('aria-busy', 'true');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: /Deleting/ })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  // The request is in flight (the route records it asynchronously), so poll rather than read once.
  await expect.poll(() => attempts.length).toBe(1);
  hold.release();
  await expect(dialog).toBeHidden();
});

test('a failed delete shows the reason in the dialog, and Try again removes the cards (U2.5.2 error and retry)', async ({ page }, testInfo) => {
  const { dialog, attempts } = await openSelectionDelete(page, testInfo, { failTimes: 1 });
  await dialog.getByRole('button', { name: /^Delete videos/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('Telegram did not confirm deletion for 2 videos');
  const retry = dialog.getByRole('button', { name: 'Try again', exact: true });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(dialog).toBeHidden();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(page.locator('h2.card-title')).toHaveCount(28);
});

test('Cancel returns focus to the control that opened the dialog (U2.5.2)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keyboard focus return is checked on laptop and TV');
  const { dialog } = await openSelectionDelete(page, testInfo);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect(focused).toMatch(/Delete selected/);
});

test('touch: tapping Cancel closes the dialog and tapping Delete removes the cards (U2.5.2 touch)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch is checked on the phone project');
  const { dialog, attempts } = await openSelectionDelete(page, testInfo);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(dialog).toBeHidden();
  expect(attempts).toHaveLength(0);
  await page.getByRole('button', { name: /^Delete selected/ }).tap();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^Delete videos/ }).tap();
  await expect(dialog).toBeHidden();
  await expect(page.locator('h2.card-title')).toHaveCount(28);
});

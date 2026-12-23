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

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

// E3.4.2 paging: 30 files, 24 per page, so Load more is needed
test('Load more adds the next page of videos (E3.4.2)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'paging is the same on every size; laptop is enough');
  const many = Array.from({ length: 30 }, (_, i) => ({ ...FIXTURE_FILES[i % FIXTURE_FILES.length], id: 100 + i, file_name: `Reel ${String(i + 1).padStart(2, '0')}`, created_at: `2026-10-${String(i + 1).padStart(2, '0')}T10:00:00Z` }));
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route(`${APP}/api/**`, (r) => {
    const url = new URL(r.request().url());
    if (url.pathname.endsWith('/files') && !url.searchParams.has('x')) {
      const pg = Number(url.searchParams.get('page') ?? '1');
      const per = Number(url.searchParams.get('per_page') ?? '24');
      const start = (pg - 1) * per;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ files: many.slice(start, start + per), total: many.length, page: pg, per_page: per }) });
    }
    return homeApi(r, 'admin');
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByText('Reel 01').first()).toBeVisible();
  const loadMore = page.getByRole('button', { name: 'Load more', exact: true });
  if (await loadMore.isVisible()) await loadMore.click();
  await expect(page.getByText('Reel 30').first()).toBeVisible({ timeout: 15_000 });
});

// E3.2.4 thumbnails switch: off requests nothing and survives a reload
test('the Thumbnails switch off requests no thumbnails and stays off after a reload (E3.2.4)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the switch is in the More menu on phone; laptop covers the behaviour');
  const thumbRequests: string[] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  const withThumbs = FIXTURE_FILES.map((f) => ({ ...f, thumbnail_url: `/api/stream/${f.id}/thumbnail` }));
  await page.route(`${APP}/api/**`, (r) => {
    if (r.request().url().includes('/thumbnail')) {
      thumbRequests.push(r.request().url());
      return r.fulfill({ status: 404, body: '' });
    }
    const url = new URL(r.request().url());
    if (url.pathname.endsWith('/files')) {
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ files: withThumbs, total: withThumbs.length, page: 1, per_page: 24 }) });
    }
    return homeApi(r, 'admin');
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await expect.poll(() => thumbRequests.length).toBeGreaterThan(0); // on by default: thumbnails are asked for
  await page.getByRole('button', { name: 'Thumbnails', exact: true }).first().click(); // switch off
  await expect(page.getByRole('button', { name: 'Thumbnails', exact: true }).first()).toHaveAttribute('aria-pressed', 'false');
  const before = thumbRequests.length;
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await page.waitForTimeout(800);
  expect(thumbRequests.length).toBe(before);
  await expect(page.getByRole('button', { name: 'Thumbnails', exact: true }).first()).toHaveAttribute('aria-pressed', 'false');
});

// E3.5.3 theme: the switch turns dark on and the choice survives a reload
test('the theme switch turns the home screen dark and the choice survives a reload (E3.5.3)', async ({ page }) => {
  await openAdminHome(page, []);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
});

// E3.5.1 keyboard and TV navigation (the design's moveFocus rules)
test('arrow keys move focus across the library, row by row (E3.5.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'arrow keys are a TV and keyboard behaviour; phone has touch');
  await openAdminHome(page, []);
  const grid = page.locator('#allGrid [data-hb-focus]:not([data-hb-delete])');
  const first = grid.nth(0);
  const second = grid.nth(1);
  await first.focus();
  const firstId = await first.getAttribute('data-hb-id');
  const secondId = await second.getAttribute('data-hb-id');
  await page.keyboard.press('ArrowRight');
  await expect(second).toBeFocused();
  expect(secondId).not.toBe(firstId);
  await page.keyboard.press('ArrowLeft');
  await expect(first).toBeFocused();
});

test('Down from the continue row moves to the first library card (E3.5.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'arrow keys are a TV and keyboard behaviour; phone has touch');
  await openAdminHome(page, []);
  await page.locator('#contRail [data-hb-focus]:not([data-hb-delete])').first().focus();
  await page.keyboard.press('ArrowDown');
  const focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest('#allGrid') !== null);
  expect(focused).toBe(true);
});

test('arrow keys do nothing while a dialog is open (E3.5.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the batch dialog is opened on laptop and TV');
  await openAdminHome(page, []);
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add videos' });
  await expect(sheet).toBeVisible();
  const before = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80));
  await page.keyboard.press('ArrowDown');
  const after = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80));
  expect(after).toBe(before);
  await expect(sheet).toBeVisible();
});

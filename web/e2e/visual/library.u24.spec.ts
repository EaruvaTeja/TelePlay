import { test, expect, type Page, type Request } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, orderLibrary, FIXTURE_FILES, type FixtureFile } from '../fixtures/home';

// U2.4 Library: server sort (U2.4.1), keyset paging (U2.4.2) and the search that goes to the server.
// The fake API in fixtures/home.ts applies sort, search and cursor the way the backend does.
const APP = 'http://localhost:4173';

/** A library larger than one page (24), with distinct dates and names so every order is different. */
function bigLibrary(count: number): FixtureFile[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return {
      id: n,
      file_name: `Film ${String(count - i).padStart(2, '0')} part.mp4`, // reversed names vs ids
      file_type: 'video',
      file_size: 1000 + n,
      mime_type: 'video/mp4',
      duration: 600,
      width: 1280,
      height: 720,
      thumbnail_url: null,
      created_at: `2026-11-${String(1 + (n % 28)).padStart(2, '0')}T10:00:${String(n).padStart(2, '0')}Z`,
      last_pos: 0,
      completed: false,
    };
  });
}

async function openLibrary(page: Page, opts: { library?: FixtureFile[]; sortEcho?: boolean } = {}) {
  const fileRequests: Request[] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => {
    if (new URL(r.request().url()).pathname.endsWith('/files')) fileRequests.push(r.request());
    return homeApi(r, 'admin', opts);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('h2.card-title').first()).toBeVisible();
  return fileRequests;
}

const titles = (page: Page) => page.locator('h2.card-title').allTextContents();

test('without the server echo the sort applies to the loaded files and offers no Recently watched (U2.4.1)', async ({ page }) => {
  const library = bigLibrary(30);
  await openLibrary(page, { library, sortEcho: false });
  const sortButton = page.getByRole('button', { name: 'Sort order' });
  await expect(sortButton).toHaveText('Sort: Newest');
  await sortButton.click();
  await expect(sortButton).toHaveText('Sort: Oldest');
  await sortButton.click();
  await expect(sortButton).toHaveText('Sort: Title A to Z');
  await sortButton.click();
  await expect(sortButton).toHaveText('Sort: Newest'); // Recently watched is not offered without the server

  await sortButton.click();
  await sortButton.click();
  // The first 24 newest are loaded; they are then sorted by title on the client.
  const loaded = orderLibrary(library, 'newest').slice(0, 24).map((f) => f.file_name);
  const expected = [...loaded].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  await expect.poll(() => titles(page)).toEqual(expected);
});

test('Title A to Z is ordered by the server across the whole library (U2.4.1)', async ({ page }) => {
  const library = bigLibrary(30);
  const requests = await openLibrary(page, { library });
  const sortButton = page.getByRole('button', { name: 'Sort order' });
  await expect(sortButton).toHaveText('Sort: Newest');

  await sortButton.click(); // Newest -> Oldest
  await expect(sortButton).toHaveText('Sort: Oldest');
  await sortButton.click(); // Oldest -> Title A to Z
  await expect(sortButton).toHaveText('Sort: Title A to Z');

  const expected = orderLibrary(library, 'title').slice(0, 24).map((f) => f.file_name);
  await expect.poll(() => titles(page)).toEqual(expected);
  expect(requests.some((r) => new URL(r.url()).searchParams.get('sort') === 'title')).toBe(true);
});

test('paging uses the cursor, shows every file once and never asks for an offset (U2.4.2)', async ({ page }) => {
  const library = bigLibrary(30);
  const requests = await openLibrary(page, { library });
  await expect.poll(() => page.locator('h2.card-title').count()).toBe(24);

  await page.getByRole('button', { name: 'Load more', exact: true }).click();

  await expect.poll(() => page.locator('h2.card-title').count()).toBe(30);
  const shown = await titles(page);
  expect(new Set(shown).size).toBe(30);
  expect(shown).toEqual(orderLibrary(library, 'newest').map((f) => f.file_name));

  const second = requests.map((r) => new URL(r.url()).searchParams).find((p) => p.has('cursor'));
  expect(second?.get('cursor')).toBe('c:24');
  expect(requests.some((r) => new URL(r.url()).searchParams.get('offset') === '24')).toBe(false);
});

test('search is applied by the server with the typed term (U2.4.1)', async ({ page }) => {
  const requests = await openLibrary(page, { library: FIXTURE_FILES });
  const term = 'river';
  await page.getByPlaceholder('Search your library').fill(term);
  await expect.poll(() => requests.some((r) => new URL(r.url()).searchParams.get('search') === term)).toBe(true);
});

test('card art keeps a 16:9 frame, so cards do not shift when images arrive (U2.4.5)', async ({ page }) => {
  await openLibrary(page, { library: FIXTURE_FILES });
  const art = page.locator('.card .art').first();
  const box = await art.boundingBox();
  expect(box, 'card art is rendered').not.toBeNull();
  expect(Math.abs(box!.width / box!.height - 16 / 9)).toBeLessThan(0.02);
  // Thumbnails load lazily and decode off the main thread (U2.4.5).
  const img = art.locator('img.thumb-img');
  if (await img.count()) {
    await expect(img).toHaveAttribute('loading', 'lazy');
    await expect(img).toHaveAttribute('decoding', 'async');
  }
});

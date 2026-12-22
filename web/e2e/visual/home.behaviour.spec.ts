import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// E3.3 behaviour on the home screen (admin): manage mode, several-select, the batch confirmation.
const APP = 'http://localhost:4173';

// W5.7: admin actions live in the Manage menu (laptop, TV) or the More sheet (phone), as in the design.
async function openManageMenu(page: Page, project: string) {
  if (project === 'phone') {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    return page.getByRole('dialog', { name: 'More actions' });
  }
  await page.getByRole('button', { name: 'Manage', exact: true }).first().click();
  return page.getByRole('menu', { name: 'Manage library' });
}

async function openAdminHome(page: Page, batchBodies: number[][]) {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => {
    if (r.request().url().includes('/files/batch-delete') && r.request().method() === 'POST') {
      const ids = JSON.parse(r.request().postData() ?? '[]') as number[];
      batchBodies.push(ids);
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          deleted: ids,
          failed_telegram: [],
          failed_db: [],
          message: `Deleted ${ids.length} file(s)`,
        }),
      });
    }
    return homeApi(r, 'admin');
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
}

test('initial library load uses a full skeleton without a duplicate centre loader', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  let releaseFiles!: () => void;
  const filesGate = new Promise<void>((resolve) => { releaseFiles = resolve; });
  await page.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).pathname.endsWith('/files')) await filesGate;
    return homeApi(route, 'admin');
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });

  const skeleton = page.locator('.home-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(page.getByRole('status', { name: 'Loading your library' })).toBeVisible();
  await expect(page.getByText('Opening Hearth', { exact: true })).toHaveCount(0);
  await expect(skeleton.locator('.skeleton-count')).toBeVisible();
  await expect(skeleton.locator('.skeleton-sort')).toBeVisible();
  await expect(skeleton.locator('.skeleton-search-field')).toBeVisible();
  await expect(skeleton.locator('.skeleton-chip')).toHaveCount(4);
  await expect(skeleton.locator('.skeleton-card')).toHaveCount(10); // U2.2.1: ten placeholders; the visible count per breakpoint is tested in post-login.behaviour

  const selectors = ['.page-head', '.tools', '.block .grid'];
  const before = await Promise.all(selectors.map((selector) => skeleton.locator(selector).boundingBox()));
  releaseFiles();
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await expect(page.getByText('in library', { exact: true })).toBeVisible();
  const after = await Promise.all(selectors.map((selector) => page.locator(`.hb-body:not(.home-skeleton) ${selector}`).boundingBox()));
  before.forEach((box, index) => {
    expect(box).not.toBeNull();
    expect(after[index]).not.toBeNull();
    expect(Math.abs(after[index]!.x - box!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after[index]!.width - box!.width)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(after[index]!.y - box!.y),
      `${selectors[index]} should keep its vertical position while loading: ${JSON.stringify(before)} => ${JSON.stringify(after)}`,
    ).toBeLessThanOrEqual(1);
  });

  const overflow = await page.evaluate(() => {
    const main = document.querySelector('main.hb-scroll')!;
    return {
      documentX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      documentY: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      bodyX: document.body.scrollWidth - document.body.clientWidth,
      bodyY: document.body.scrollHeight - document.body.clientHeight,
      mainOverflowX: getComputedStyle(main).overflowX,
      scrollbarColor: getComputedStyle(main).scrollbarColor,
    };
  });
  expect(overflow).toEqual({
    documentX: 0,
    documentY: 0,
    bodyX: 0,
    bodyY: 0,
    mainOverflowX: 'hidden',
    scrollbarColor: 'rgb(37, 54, 77) rgb(8, 14, 24)',
  });
});

test('search and filter requests show the top bar without the refresh pill', async ({ page }) => {
  await openAdminHome(page, []);
  let holdNextFileRequest = false;
  let requestHeld = false;
  let releaseRequest: (() => void) | undefined;
  let requestGate: Promise<void> | undefined;

  await page.route(/\/api\/files(?:\?|$)/, async (route) => {
    if (holdNextFileRequest) {
      holdNextFileRequest = false;
      requestHeld = true;
      await requestGate;
    }
    await route.fallback();
  });

  const checkBarOnly = async (trigger: () => Promise<unknown>) => {
    requestHeld = false;
    requestGate = new Promise<void>((resolve) => { releaseRequest = resolve; });
    holdNextFileRequest = true;
    await trigger();
    await expect.poll(() => requestHeld).toBe(true);

    const loader = page.locator('.ld-screen');
    await expect(loader).toHaveClass(/open/);
    await expect(page.locator('.ld-top')).toBeVisible();
    await expect(page.locator('.ld')).toHaveCount(0);
    await expect(page.getByText('Refreshing your library', { exact: true })).toHaveCount(0);

    releaseRequest?.();
    releaseRequest = undefined;
    await expect(loader).toHaveAttribute('aria-hidden', 'true', { timeout: 5000 });
  };

  await checkBarOnly(() => page.getByPlaceholder('Search your library').fill('Harbour'));
  await checkBarOnly(() =>
    page.getByRole('group', { name: 'Filter videos' }).getByRole('button', { name: /Watched/ }).click(),
  );
});

// B-32 (owner report 21-12-2026): every filter chip must change the result set, not only the loader.
// The expected set is computed from the same rules the server uses: watched = completed,
// in progress = not completed and position > 0, unwatched = not completed and position 0.
test('each filter chip shows exactly its own videos (watch filter, B-32)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'filter chips are checked on laptop and TV; the phone sheet is covered elsewhere');
  await openAdminHome(page, []);
  const listUrls: string[] = [];
  page.on('request', (r) => {
    if (/\/api\/files\?/.test(r.url())) listUrls.push(r.url());
  });
  const filters = page.getByRole('group', { name: 'Filter videos' });
  // "All" is selected at load, so it goes last: every click must change the filter.
  const cases: Array<{ label: RegExp; watch: string | null; expected: (f: (typeof FIXTURE_FILES)[number]) => boolean }> = [
    { label: /Watched/, watch: 'watched', expected: (f) => f.completed },
    { label: /In progress/, watch: 'in_progress', expected: (f) => !f.completed && f.last_pos > 0 },
    { label: /Unwatched/, watch: 'unwatched', expected: (f) => !f.completed && f.last_pos === 0 },
    { label: /^All\b/, watch: null, expected: () => true },
  ];
  for (const { label, watch, expected } of cases) {
    const before = listUrls.length;
    await filters.getByRole('button', { name: label }).click();
    await expect(filters.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    // A filtered chip sends its watch value. "All" reuses the cached unfiltered list, so it sends nothing new.
    if (watch) {
      await expect.poll(() => listUrls.slice(before).some((u) => new URL(u).searchParams.get('watch') === watch)).toBe(true);
    }
    for (const file of FIXTURE_FILES) {
      const card = page.getByText(file.file_name, { exact: true });
      if (expected(file)) await expect(card.first(), `${label.source} should show ${file.file_name}`).toBeVisible();
      else await expect(card, `${label.source} should hide ${file.file_name}`).toHaveCount(0);
    }
  }
});

// B-32 fallback: a server that ignores `watch` (the live VPS until it is redeployed) must still give correct chips.
// The request's watch value is removed before the fixture sees it, so the server returns the whole library.
test('filter chips narrow the list even when the server ignores the watch value (B-32 fallback)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'filter chips are checked on laptop and TV; the phone sheet is covered elsewhere');
  await openAdminHome(page, []);
  await page.route(/\/api\/files\?/, (route) => {
    const u = new URL(route.request().url());
    if (!u.searchParams.has('watch')) return route.fallback();
    u.searchParams.delete('watch');
    return route.fallback({ url: u.toString() });
  });
  const filters = page.getByRole('group', { name: 'Filter videos' });
  const cases: Array<{ label: RegExp; expected: (f: (typeof FIXTURE_FILES)[number]) => boolean }> = [
    { label: /Watched/, expected: (f) => f.completed },
    { label: /In progress/, expected: (f) => !f.completed && f.last_pos > 0 },
    { label: /Unwatched/, expected: (f) => !f.completed && f.last_pos === 0 },
    { label: /^All\b/, expected: () => true },
  ];
  for (const { label, expected } of cases) {
    await filters.getByRole('button', { name: label }).click();
    await expect(filters.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    for (const file of FIXTURE_FILES) {
      const card = page.getByText(file.file_name, { exact: true });
      if (expected(file)) await expect(card.first(), `${label.source} should show ${file.file_name}`).toBeVisible();
      else await expect(card, `${label.source} should hide ${file.file_name}`).toHaveCount(0);
    }
  }
});

// U2.1.4 (DESIGN.md section 7, updated): the footer shows the release version, the brand line, the stream note and
// Back to top only. Sign out and the theme switch are in the top bar.
test('footer shows the version and Back to top; no sign out or theme button in the footer (U2.1.4)', async ({ page }) => {
  await openAdminHome(page, []);
  const foot = page.locator('footer.foot');
  await expect(foot.getByText('v2.0.0', { exact: true })).toBeVisible();
  await expect(foot.getByRole('button', { name: 'Back to top' })).toBeVisible();
  await expect(foot.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(1);
});

// The page subtitle is a shimmer bar while the library loads (the sentence is not drawn in the skeleton).
test('the page subtitle is a skeleton bar while the library loads', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  let releaseFiles!: () => void;
  const filesGate = new Promise<void>((resolve) => { releaseFiles = resolve; });
  await page.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).pathname.endsWith('/files')) await filesGate;
    return homeApi(route, 'admin');
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.skeleton-subtitle-bar')).toBeVisible();
  await expect(page.getByText('Everything in one place', { exact: false })).toHaveCount(0);
  releaseFiles();
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await expect(page.getByText('Everything in one place', { exact: false })).toHaveCount(1);
});

test('holding a card opens the single delete dialog without starting playback', async ({ page }, testInfo) => {
  await openAdminHome(page, []);
  const card = page.locator('.grid .card').first();
  await card.scrollIntoViewIfNeeded();
  const cardLabel = await card.getAttribute('aria-label');
  const expectedName = cardLabel?.replace(/^Play /, '').replace(/^Manage /, '').replace(/ — press.*$/, '');
  expect(expectedName).toBeTruthy();
  if (testInfo.project.name === 'tv') {
    await card.focus();
    await page.keyboard.down('Enter');
    await page.waitForTimeout(600);
    await page.keyboard.up('Enter');
  } else if (testInfo.project.name === 'phone') {
    const box = await card.boundingBox();
    expect(box).not.toBeNull();
    await card.dispatchEvent('pointerdown', {
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: box!.x + box!.width / 2,
      clientY: box!.y + box!.height / 2,
    });
    await page.waitForTimeout(600);
    await card.dispatchEvent('pointerup', {
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    });
  } else {
    const box = await card.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(600);
    await page.mouse.up();
  }
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('heading', { name: 'Delete this video?' })).toBeVisible();
  await expect(dialog.locator('.file-name')).toHaveText(expectedName!);
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeFocused();
  await expect.poll(() => cancel.evaluate((el) => getComputedStyle(el).outlineColor)).not.toBe('rgb(94, 234, 212)');
  await expect(page.locator('video')).toHaveCount(0);
});

test('TV Menu key opens the same delete dialog', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'tv', 'the Menu key behavior is specific to TV remotes');
  await openAdminHome(page, []);
  await page.locator('.grid .card').first().focus();
  await page.keyboard.press('ContextMenu');
  await expect(page.getByRole('alertdialog').getByRole('heading', { name: 'Delete this video?' })).toBeVisible();
});

test('Manage Videos card delete uses the same single-delete dialog', async ({ page }, testInfo) => {
  await openAdminHome(page, []);
  const menu = await openManageMenu(page, testInfo.project.name);
  await menu.getByText('Manage videos', { exact: true }).click();
  const card = page.locator('.grid .card').first();
  const cardLabel = await card.getAttribute('aria-label');
  const expectedName = cardLabel?.replace(/^Play /, '').replace(/^Manage /, '').replace(/ — press.*$/, '');
  await card.locator('.card-delete').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('heading', { name: 'Delete this video?' })).toBeVisible();
  await expect(dialog.locator('.file-name')).toHaveText(expectedName!);
});

test('sign out shows its transition before returning to login', async ({ page }) => {
  await openAdminHome(page, []);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByText('Logging out...', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in to Hearth.' })).toBeVisible();
});

test('mobile More sheet has an opaque themed surface', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the More sheet is phone-only');
  await openAdminHome(page, []);
  const sheet = await openManageMenu(page, testInfo.project.name);
  const styles = await sheet.evaluate((element) => {
    const computed = getComputedStyle(element);
    return { background: computed.backgroundColor, radius: computed.borderRadius };
  });
  expect(styles.background).not.toBe('rgba(0, 0, 0, 0)');
  expect(styles.background).not.toBe('transparent');
  expect(styles.radius).not.toBe('0px');
});

test('several-select, a single confirmation, Cancel focused, Escape closes, one batch request (E3.3)', async ({ page }, testInfo) => {
  const bodies: number[][] = [];
  await openAdminHome(page, bodies);
  const menu = await openManageMenu(page, testInfo.project.name);
  await menu.getByText('Manage videos', { exact: true }).click();
  await expect(page.getByText('Select videos to delete.', { exact: true })).toBeVisible();
  await page.locator('.grid .card').nth(0).click();
  await page.locator('.grid .card').nth(2).click();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Delete selected/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('heading', { name: 'Delete 2 videos?' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(bodies).toHaveLength(0);
  await page.getByRole('button', { name: /^Delete selected/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete videos', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toHaveLength(2);
});

test('the Add sheet opens from the Manage menu, names the bot, and Escape closes it (E3.3.2)', async ({ page }, testInfo) => {
  await openAdminHome(page, []);
  const menu = await openManageMenu(page, testInfo.project.name);
  await menu.getByText('Add videos', { exact: true }).click();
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
  // the mock filters on the server's search parameter: a search term matches nothing
  await page.route(/\/api\/files\?/, (r) => {
    if (new URL(r.request().url()).searchParams.get('search')) {
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ files: [], total: 0, page: 1, per_page: 24 }) });
    }
    return r.fallback();
  });
  await page.getByRole('searchbox').fill('zzz-no-such-title');
  await expect(page.getByRole('heading', { name: 'No videos match "zzz-no-such-title".' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
});

test('a guest sees the empty-library wording without admin instructions (E3.4.1)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => {
    const u = r.request().url();
    if (u.includes('/auth/me')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"role":"guest"}' });
    return homeApi(r, 'guest', { library: [] });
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
  await page.route('**/api/**', (r) => {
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
  await page.route('**/api/**', (r) => {
    const url = new URL(r.request().url());
    if (url.pathname.endsWith('/files')) {
      // the app pages with offset and limit
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const limit = Number(url.searchParams.get('limit') ?? '24');
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ files: many.slice(offset, offset + limit), total: many.length, page: Math.floor(offset / limit) + 1, per_page: limit }) });
    }
    return homeApi(r, 'admin');
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByText('Reel 01').first()).toBeVisible();
  const loadMore = page.getByRole('button', { name: 'Load more', exact: true });
  await expect(loadMore).toBeVisible();
  await loadMore.click();
  await expect(page.getByText('Reel 30').first()).toBeVisible({ timeout: 15_000 });
});

// E3.2.4 thumbnails switch: off requests nothing and survives a reload
test('the Thumbnails switch off requests no thumbnails and stays off after a reload (E3.2.4)', async ({ page }, testInfo) => {
  const thumbRequests: string[] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  const withThumbs = FIXTURE_FILES.map((f) => ({ ...f, thumbnail_url: `/api/stream/${f.id}/thumbnail` }));
  await page.route('**/api/**', (r) => {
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
  let menu = await openManageMenu(page, testInfo.project.name);
  await menu.getByRole('switch', { name: 'Thumbnails' }).click(); // switch off
  await expect(menu.getByRole('switch', { name: 'Thumbnails' })).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  const before = thumbRequests.length;
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await page.waitForTimeout(800);
  expect(thumbRequests.length).toBe(before);
  menu = await openManageMenu(page, testInfo.project.name);
  await expect(menu.getByRole('switch', { name: 'Thumbnails' })).toHaveAttribute('aria-checked', 'false');
});

// E3.5.3 theme: the home screen starts dark (owner decision); the switch turns it light and the choice survives a reload
test('the home screen starts dark and the theme switch turns it light, surviving a reload (E3.5.3)', async ({ page }) => {
  await openAdminHome(page, []);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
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

test('arrow keys do nothing while a dialog is open (E3.5.1)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the batch dialog is opened on laptop and TV');
  await openAdminHome(page, []);
  const menu = await openManageMenu(page, testInfo.project.name);
  await menu.getByText('Add videos', { exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Add videos' });
  await expect(sheet).toBeVisible();
  const before = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80));
  await page.keyboard.press('ArrowDown');
  const after = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80));
  expect(after).toBe(before);
  await expect(sheet).toBeVisible();
});

// W5.8: Manage mode stays on while the admin picks cards, and turns off on a press anywhere else.
test('manage mode stays on for card presses and turns off for a press outside the cards (W5.8)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'phone uses the More sheet; covered by the desktop project');
  await openAdminHome(page, []);
  const menu = await openManageMenu(page, testInfo.project.name);
  await menu.getByText('Manage videos', { exact: true }).click();
  await expect(page.getByText('Select videos to delete.', { exact: true })).toBeVisible();
  await page.locator('.grid .card').nth(1).click();
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  await expect(page.getByText('Select videos to delete.', { exact: true })).toHaveCount(0);
  await page.locator('.foot').click({ position: { x: 5, y: 5 } });
  await expect(page.getByText('Manage videos is off.', { exact: true })).toBeVisible();
  await expect(page.getByText('1 selected', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Manage videos' })).toHaveCount(0);
});

// W5.8: a search shows the short corner loader and keeps the cards on screen; the full-page centre loader does not come back.
test('a search keeps the page and shows only the short loader (W5.8)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'desktop layout check');
  await openAdminHome(page, []);
  await page.getByPlaceholder('Search your library').fill('Harbour');
  await expect(page.locator('.grid .card').first()).toBeVisible();
  await expect(page.locator('.cload.open')).toHaveCount(0);
});

// U2.1.1 (DESIGN.md section 5, O-23): the light home background is the static image, chosen by
// screen size, and the canvas blobs, dot grid and grain are not shown in light theme.
test('light home background loads the static image and hides the animated layers (U2.1.1)', async ({ page }, testInfo) => {
  const requested: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/bg/')) requested.push(r.url().split('/bg/')[1]);
  });
  await openAdminHome(page, []);
  await page.evaluate(() => localStorage.setItem('hearth_theme', 'light'));
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();

  const expected = testInfo.project.name === 'phone' ? /^home-light-portrait-1080\.(avif|webp)$/ : /^home-light-(1280|1920|2560)\.(avif|webp)$/;
  await expect.poll(() => requested.some((f) => expected.test(f))).toBe(true);

  const layers = await page.evaluate(() => {
    const bg = document.querySelector('.hb-home .bg') as HTMLElement;
    const canvas = document.querySelector('.hb-home .bg canvas') as HTMLElement | null;
    return {
      theme: document.documentElement.dataset.theme ?? '',
      image: getComputedStyle(bg).backgroundImage,
      canvas: canvas ? getComputedStyle(canvas).display : 'none',
      dots: getComputedStyle(bg, '::before').display,
      grain: getComputedStyle(bg, '::after').display,
    };
  });
  expect(layers.theme).not.toBe('dark');
  expect(layers.image).toContain('image-set(');
  expect(layers.canvas).toBe('none');
  expect(layers.dots).toBe('none');
  expect(layers.grain).toBe('none');
});

// U2.1.2 (DESIGN.md section 4, O-23): the dark home background is the static dark image, chosen by screen size,
// with the canvas and the CSS texture layers not drawn.
test('dark home background loads the static dark image and draws no canvas or texture layer (U2.1.2)', async ({ page }, testInfo) => {
  const requested: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/bg/')) requested.push(r.url().split('/bg/')[1]);
  });
  await openAdminHome(page, []);
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await page.evaluate(() => localStorage.setItem('hearth_theme', 'dark'));
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();

  const expected = testInfo.project.name === 'phone' ? /^home-dark-portrait-1080\.(avif|webp)$/ : /^home-dark-(1280|1920|2560)\.(avif|webp)$/;
  await expect.poll(() => requested.some((f) => expected.test(f))).toBe(true);

  // The dark image sits on .bg::before (blurred layer); .bg itself has no image and ::after is not drawn.
  const layers = await page.evaluate(() => {
    const bg = document.querySelector('.hb-home .bg') as HTMLElement;
    return {
      theme: document.documentElement.dataset.theme ?? '',
      bgImage: getComputedStyle(bg).backgroundImage,
      image: getComputedStyle(bg, '::before').backgroundImage,
      blurLayer: getComputedStyle(bg, '::before').display,
      canvas: document.querySelectorAll('.hb-home .bg canvas').length,
      grain: getComputedStyle(bg, '::after').display,
    };
  });
  expect(layers.theme).toBe('dark');
  expect(layers.bgImage).toBe('none');
  expect(layers.image).toContain('image-set(');
  expect(layers.blurLayer).toBe('block');
  expect(layers.canvas).toBe(0);
  expect(layers.grain).toBe('none');
});

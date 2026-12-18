import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { DESIGN_LIBRARY, homeApi } from '../fixtures/home';

const APP = 'http://localhost:4173';
const LIBRARY = DESIGN_LIBRARY.map((file) => ({
  ...file,
  thumbnail_url: `/api/stream/${file.id}/thumbnail`,
}));

async function openHome(page: Page) {
  let delayFiles = false;
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.route(/^https:\/\/fonts\./, (route) => route.abort());
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/thumbnail')) {
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#346fc2"/></svg>',
      });
    }
    if (url.pathname.endsWith('/files') && delayFiles) {
      await new Promise((resolve) => setTimeout(resolve, 650));
    }
    return homeApi(route, 'admin', { library: LIBRARY });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.hb-page .grid .card').first()).toBeVisible();
  await expect(page.locator('.art[data-has-thumb="true"] img').first()).toBeVisible();
  return {
    delayFiles: (value: boolean) => { delayFiles = value; },
  };
}

async function thumbnailSwitch(page: Page, testInfo: TestInfo) {
  if (testInfo.project.name === 'phone') {
    await page.getByRole('button', { name: 'More options' }).click();
    return page.getByRole('dialog', { name: 'More actions' }).getByRole('switch', { name: 'Thumbnails' });
  }
  await page.getByRole('button', { name: 'Manage', exact: true }).click();
  return page.getByRole('menu', { name: 'Manage library' }).getByRole('switch', { name: 'Thumbnails' });
}

async function expectLoaderTopCenter(page: Page) {
  const loader = page.locator('.ld-screen.open .ld');
  await expect(loader).toBeVisible();
  const rect = await loader.boundingBox();
  if (!rect) throw new Error('Loading indicator has no rendered bounds');
  const center = rect.x + rect.width / 2;
  expect(Math.abs(center - (await page.evaluate(() => innerWidth / 2)))).toBeLessThan(12);
  expect(rect.y).toBeLessThan(120);
}

test('home fits the viewport and local search filters immediately on phone, desktop and TV', async ({ page }) => {
  const requests = await openHome(page);

  const layout = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.hb-page')!;
    const main = root.querySelector<HTMLElement>('.hb-scroll')!;
    const footer = main.querySelector<HTMLElement>('.foot')!;
    return {
      viewportWidth: document.documentElement.clientWidth,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight,
      viewportHeight: innerHeight,
      rootWidth: root.clientWidth,
      rootScrollWidth: root.scrollWidth,
      mainWidth: main.clientWidth,
      mainScrollWidth: main.scrollWidth,
      rootBottom: root.getBoundingClientRect().bottom,
      footerRight: footer.getBoundingClientRect().right,
    };
  });
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.documentHeight).toBeLessThanOrEqual(layout.viewportHeight + 1);
  expect(layout.rootScrollWidth).toBeLessThanOrEqual(layout.rootWidth + 1);
  expect(layout.mainScrollWidth).toBeLessThanOrEqual(layout.mainWidth + 1);
  expect(layout.rootBottom).toBeLessThanOrEqual(layout.viewportHeight + 1);
  expect(layout.footerRight).toBeLessThanOrEqual(layout.viewportWidth + 1);

  requests.delayFiles(true);
  const started = Date.now();
  await page.getByPlaceholder('Search your library').fill('Quiet Orchard');
  await expect(page.locator('.grid .card')).toHaveCount(1, { timeout: 500 });
  expect(Date.now() - started).toBeLessThan(500);
  await expectLoaderTopCenter(page);
});

test('refresh loader is top-centered and the thumbnail switch updates cards with a transient loader', async ({ page }, testInfo) => {
  const requests = await openHome(page);
  requests.delayFiles(true);

  await page.getByRole('button', { name: 'Refresh library' }).click();
  await expectLoaderTopCenter(page);
  await expect(page.locator('.ld-screen.open')).toHaveCount(1);

  requests.delayFiles(false);
  const toggle = await thumbnailSwitch(page, testInfo);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.art[data-has-thumb="true"]')).toHaveCount(0);
  await expect(page.locator('.art > svg')).toHaveCount(LIBRARY.length);
  await expectLoaderTopCenter(page);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.art[data-has-thumb="true"] img').first()).toBeVisible();
  await expect(page.locator('.ld-screen.open')).toHaveCount(0, { timeout: 5000 });
});

test('boot loader is blue and login instructions have no background card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.route(/^https:\/\/fonts\./, (route) => route.abort());
  await page.route('**/api/auth/me', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"expired"}' });
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });

  await expect(page.locator('.cload.open')).toBeVisible();
  const loaderBounds = await page.locator('.cload.open').boundingBox();
  expect(loaderBounds).not.toBeNull();
  if (loaderBounds) {
    expect(Math.abs(loaderBounds.x + loaderBounds.width / 2 - (await page.evaluate(() => innerWidth / 2)))).toBeLessThan(6);
    expect(Math.abs(loaderBounds.y + loaderBounds.height / 2 - (await page.evaluate(() => innerHeight / 2)))).toBeLessThan(1);
  }
  const spinnerColor = await page.locator('.cl-meter i').first().evaluate(
    (element) => getComputedStyle(element).backgroundImage,
  );
  expect(spinnerColor).toContain('rgb(61, 146, 255)');

  const instructions = page.locator('.hl-login .instructions');
  await expect(instructions).toBeVisible();
  const styles = await instructions.evaluate((element) => {
    const computed = getComputedStyle(element);
    return {
      background: computed.backgroundColor,
      border: computed.borderTopWidth,
      backdropFilter: computed.backdropFilter,
    };
  });
  expect(styles.background).toBe('rgba(0, 0, 0, 0)');
  expect(styles.border).toBe('0px');
  expect(styles.backdropFilter).toBe('none');

  await expect(page.locator('.hl-login .foot')).toContainText('video library.');
});

// W5.9: the first screens (site open) must be readable and must offer a clear retry when the server
// cannot be reached. The loader colours must not depend on home-only theme tokens.
import { test, expect } from '../fixtures/network';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

const APP = 'http://localhost:4173';
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '../../..');

test.describe('W5.9 site open', () => {
  test('the static blue loader appears before the app script loads', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.route(/^https:\/\/fonts\./, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.abort();
    });
    await page.route('**/api/auth/me', () => undefined);
    await page.route('**/*.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.goto(`${APP}/`, { waitUntil: 'commit' });

    const fallback = page.locator('#boot-loader');
    await expect(fallback).toBeVisible();
    await expect(fallback).toContainText('Opening Hearth');
    await expect(fallback).toContainText('Preparing your library');
    const spinner = await page.locator('#boot-loader .boot-meter i').first().evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    expect(spinner).toContain('rgb(61, 146, 255)');

    await expect(fallback).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator('.cload.open .cl-title')).toHaveText('Opening Hearth');
  });

  test('the static login loader shows only Loading... before the app script loads', async ({ page }) => {
    await page.route(/^https:\/\/fonts\./, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.abort();
    });
    await page.route('**/*.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.goto(`${APP}/`, { waitUntil: 'commit' });

    const fallback = page.locator('#boot-loader');
    await expect(fallback).toBeVisible();
    await expect(fallback.locator('.boot-login')).toHaveText('Loading...');
    await expect(fallback.locator('.boot-home')).toBeHidden();
    await expect(fallback.locator('.boot-sub')).toBeHidden();
    await expect(fallback.locator('.boot-bar')).toBeHidden();
    await expect(fallback.locator('.boot-meter i').first()).toBeVisible();

    await expect(fallback).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator('[data-hl-login]')).toBeVisible();
  });

  test('a sessionless refresh shows the simple login loader before login', async ({ page }) => {
    await page.route(/^https:\/\/fonts\./, (route) => route.abort());
    const startedAt = Date.now();
    await page.goto(`${APP}/`, { waitUntil: 'load' });

    const loader = page.locator('.cload.open');
    await expect(loader).toBeVisible();
    await expect(loader.locator('.cl-title')).toHaveText('Loading...');
    await expect(loader.locator('.cl-sub')).toHaveCount(0);
    await expect(loader).not.toHaveClass(/has-bar/);
    const spinner = await page.locator('.cl-meter i').first().evaluate(
      (element) => getComputedStyle(element).backgroundImage,
    );
    expect(spinner).toContain('rgb(61, 146, 255)');
    await expect(page.locator('[data-hl-login]')).toBeVisible();
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(600);
  });

  test('loader CSS uses no token without a fallback (boot screens render before home tokens exist)', () => {
    const css = readFileSync(path.join(REPO, 'web/src/components/loaders/loaders.css'), 'utf8');
    expect(css.match(/var\(--[a-z0-9-]+\)/g) ?? []).toEqual([]);
  });

  test('the first paint is dark by default, so text is never black on black (K-32)', () => {
    const html = readFileSync(path.join(REPO, 'web/index.html'), 'utf8');
    // K-32: U2.3 moved the boot colours to tokens. The dark defaults and the body rule that uses them are checked.
    expect(html).toMatch(/:root\{--boot-bg:#070b0b;--boot-ink:#e8f1ef/);
    expect(html).toMatch(/html,body\{background:var\(--boot-bg\);color:var\(--boot-ink\)/);
  });

  test('while the session is checked the loader text and meter are visible', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.addInitScript(SEEDED_RANDOM);
    await page.route(/^https:\/\/fonts\./, (r) => r.abort());
    // Hold the session check open so the loader stays on screen.
    await page.route('**/api/auth/me', () => undefined);
    await page.goto(`${APP}/`, { waitUntil: 'domcontentloaded' });
    const loader = page.locator('.cload.open');
    await expect(loader.locator('.cl-title')).toHaveText('Opening Hearth');
    await expect(page.locator('.cload.open .cl-sub')).toHaveText('Preparing your library');
    await expect(loader).toHaveClass(/has-bar/);
    await expect(page.locator('.cload.open .cl-bar')).toBeVisible();
    const bounds = await loader.boundingBox();
    expect(bounds).not.toBeNull();
    if (bounds) {
      expect(Math.abs(bounds.x + bounds.width / 2 - (await page.evaluate(() => innerWidth / 2)))).toBeLessThan(6);
      expect(Math.abs(bounds.y + bounds.height / 2 - (await page.evaluate(() => innerHeight / 2)))).toBeLessThan(1);
    }
    const colours = await page.evaluate(() => {
      const title = getComputedStyle(document.querySelector('.cl-title')!);
      const bar = document.querySelector('.cl-meter i') as HTMLElement;
      const barStyle = getComputedStyle(bar);
      const rgb = (s: string) => (s.match(/\d+/g) ?? []).slice(0, 3).map(Number);
      return {
        title: rgb(title.color),
        titleOpacity: Number(getComputedStyle(document.querySelector('.cl-title')!).opacity),
        barBackground: barStyle.backgroundImage,
        meterHeight: document.querySelector('.cl-meter')!.getBoundingClientRect().height,
      };
    });
    const [r, g, b] = colours.title;
    expect(r + g + b, `title colour ${colours.title}`).toBeGreaterThan(500);
    expect(colours.titleOpacity).toBe(1);
    expect(colours.barBackground).toMatch(/gradient/);
    expect(colours.meterHeight).toBeGreaterThan(20);
  });

  test('an unreachable server shows the connection panel, and Try again recovers', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.addInitScript(SEEDED_RANDOM);
    await page.route(/^https:\/\/fonts\./, (r) => r.abort());
    await page.route('**/api/**', (r) => r.abort('timedout'));
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Connection problem');
    await expect(alert).toContainText('Could not reach the server');
    const retry = page.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeFocused();

    // Server back: the next attempt loads the library.
    await page.unroute('**/api/**');
    await page.route('**/api/**', (r) => homeApi(r, 'admin'));
    await retry.click();
    await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  });
});

import { test, expect, type BrowserContext } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';
import { SEEDED_RANDOM } from './pixel-diff';

// U2.3 Themes (PLAN section U2.3, TEST_PLAN T-U2.3.x). Each test uses a fresh browser context, so the
// saved theme (localStorage key hearth_theme) starts empty unless the test sets it.

const DARK_BOOT_BG = 'rgb(7, 11, 11)';
const LIGHT_BOOT_BG = 'rgb(244, 248, 255)';

async function signedIn(context: BrowserContext, savedTheme?: 'light' | 'dark') {
  await context.addInitScript((theme: string | undefined) => {
    localStorage.setItem('access_token', 'T');
    if (theme) localStorage.setItem('hearth_theme', theme);
  }, savedTheme);
  await context.addInitScript(SEEDED_RANDOM);
  await context.route(/^https:\/\/fonts\./, (r) => r.abort());
  await context.route('**/api/**', (r) => homeApi(r, 'admin'));
}

// T-U2.3.1-01: a first visit with no saved choice opens dark, before the page is painted.
test('a first visit with no saved theme opens dark (T-U2.3.1-01)', async ({ context, page }) => {
  await signedIn(context);
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      (window as unknown as { __themeAtLoad: string }).__themeAtLoad = document.documentElement.dataset.theme ?? '';
    });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();

  expect(await page.evaluate(() => (window as unknown as { __themeAtLoad: string }).__themeAtLoad)).toBe('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
});

// T-U2.3.2-01: the switch changes the page in place, the choice survives a reload, and an open second tab follows it.
test('the switch changes the theme without a page load, persists, and another open tab follows (T-U2.3.2-01)', async ({ context, page }) => {
  await signedIn(context);
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __marker: number }).__marker = 42;
  });
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // Same JavaScript context: no navigation happened.
  expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(42);
  expect(await page.evaluate(() => localStorage.getItem('hearth_theme'))).toBe('light');

  await page.reload({ waitUntil: 'load' });
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // A second tab in the same browser profile follows a change made in the first tab.
  const second = await context.newPage();
  await second.emulateMedia({ reducedMotion: 'reduce' });
  await second.goto('/', { waitUntil: 'load' });
  await expect(second.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await expect(second.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(second.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(second.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
  await second.close();
});

// T-U2.3.3-01: the theme is set on <html> before the first paint, so the boot screen matches the saved theme.
test('the boot screen matches the saved theme before first paint (T-U2.3.3-01)', async ({ context, page }) => {
  await signedIn(context, 'light');
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const boot = document.getElementById('boot-loader');
      const w = window as unknown as { __atLoad: { theme: string; bg: string } };
      w.__atLoad = {
        theme: document.documentElement.dataset.theme ?? '',
        bg: boot ? getComputedStyle(boot).backgroundColor : '',
      };
    });
  });
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  const atLoad = await page.evaluate(() => (window as unknown as { __atLoad: { theme: string; bg: string } }).__atLoad);
  expect(atLoad.theme).toBe('light');
  expect(atLoad.bg).toBe(LIGHT_BOOT_BG);
});

test('a saved dark theme gives a dark boot screen before first paint (T-U2.3.3-01)', async ({ context, page }) => {
  await signedIn(context, 'dark');
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const boot = document.getElementById('boot-loader');
      const w = window as unknown as { __atLoad: { theme: string; bg: string } };
      w.__atLoad = {
        theme: document.documentElement.dataset.theme ?? '',
        bg: boot ? getComputedStyle(boot).backgroundColor : '',
      };
    });
  });
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  const atLoad = await page.evaluate(() => (window as unknown as { __atLoad: { theme: string; bg: string } }).__atLoad);
  expect(atLoad.theme).toBe('dark');
  expect(atLoad.bg).toBe(DARK_BOOT_BG);
});

// U2.3.4 guard: with no session the sign-in path keeps its own boot screen (dark) and the frozen light login.
test('without a session the boot screen stays dark and the login page is not themed (U2.3.4 guard)', async ({ context, page }) => {
  await context.addInitScript(() => localStorage.setItem('hearth_theme', 'light'));
  await context.addInitScript(SEEDED_RANDOM);
  await context.route(/^https:\/\/fonts\./, (r) => r.abort());
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"Not authenticated"}' }));
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const boot = document.getElementById('boot-loader');
      (window as unknown as { __boot: string }).__boot = boot ? getComputedStyle(boot).backgroundColor : '';
    });
  });
  await page.goto('/', { waitUntil: 'load' });
  expect(await page.evaluate(() => (window as unknown as { __boot: string }).__boot)).toBe(DARK_BOOT_BG);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
});

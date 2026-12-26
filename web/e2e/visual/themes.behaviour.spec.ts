import { test, expect, type BrowserContext } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';
import { SEEDED_RANDOM } from './pixel-diff';

// U2.3 Themes, with the O-40 rules (owner, 22-12-2026): dark is the default on every visit, login and logout.
// A new tab (first load in that tab) starts dark. A reload in the same tab keeps the saved choice (hearth_theme),
// and other open tabs follow a change. Logout and the next login reset the choice to dark.
// Test IDs: T-U2.3.x-nn in TEST_PLAN.md.

const DARK_BOOT_BG = 'rgb(7, 11, 11)';
const LIGHT_BOOT_BG = 'rgb(244, 248, 255)';
const DARK_LOGIN_PAPER = '#070b12';

// sameTab: the page is a reload in a tab that has loaded before (sets the per-tab flag that index.html reads).
async function signedIn(context: BrowserContext, savedTheme?: 'light' | 'dark', sameTab = false) {
  await context.addInitScript(
    ({ theme, seen }: { theme: string | undefined; seen: boolean }) => {
      localStorage.setItem('access_token', 'T');
      if (theme) localStorage.setItem('hearth_theme', theme);
      if (seen) sessionStorage.setItem('hearth_tab_seen', '1');
    },
    { theme: savedTheme, seen: sameTab },
  );
  await context.addInitScript(SEEDED_RANDOM);
  await context.route(/^https:\/\/fonts\./, (r) => r.abort());
  await context.route('**/api/**', (r) => homeApi(r, 'admin'));
}

// Records the theme and the boot screen colour at DOMContentLoaded (before React renders).
async function recordAtLoad(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const boot = document.getElementById('boot-loader');
      (window as unknown as { __atLoad: { theme: string; bg: string } }).__atLoad = {
        theme: document.documentElement.dataset.theme ?? '',
        bg: boot ? getComputedStyle(boot).backgroundColor : '',
      };
    });
  });
}
async function atLoad(page: import('@playwright/test').Page) {
  return page.evaluate(() => (window as unknown as { __atLoad: { theme: string; bg: string } }).__atLoad);
}

// T-U2.3.1-01: a first visit with no saved choice opens dark, before the page is painted.
test('a first visit with no saved theme opens dark (T-U2.3.1-01)', async ({ context, page }) => {
  await signedIn(context);
  await recordAtLoad(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();

  expect((await atLoad(page)).theme).toBe('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
});

// T-U2.3.2-01: the switch changes the page in place, a reload in the same tab keeps it, a new tab starts dark,
// and open tabs follow each other's changes.
test('the switch works without a page load, a same-tab reload keeps it, a new tab starts dark, and open tabs follow (T-U2.3.2-01)', async ({ context, page }) => {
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

  // A new tab is a new visit: it starts dark even though the saved choice is light.
  const second = await context.newPage();
  await second.emulateMedia({ reducedMotion: 'reduce' });
  await second.goto('/', { waitUntil: 'load' });
  await expect(second.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await expect(second.locator('html')).toHaveAttribute('data-theme', 'dark');

  // A change in the second tab reaches the first tab, and the other way round.
  await second.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(second.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(second.locator('html')).toHaveAttribute('data-theme', 'dark');
  await second.close();
});

// T-U2.3.3-01: the theme is set on <html> before the first paint, so the boot screen matches the saved choice
// on a same-tab reload.
test('a same-tab reload gives a light boot screen before first paint when light is saved (T-U2.3.3-01)', async ({ context, page }) => {
  await signedIn(context, 'light', true);
  await recordAtLoad(page);
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  const loaded = await atLoad(page);
  expect(loaded.theme).toBe('light');
  expect(loaded.bg).toBe(LIGHT_BOOT_BG);
});

test('a same-tab reload gives a dark boot screen before first paint when dark is saved (T-U2.3.3-01)', async ({ context, page }) => {
  await signedIn(context, 'dark', true);
  await recordAtLoad(page);
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  const loaded = await atLoad(page);
  expect(loaded.theme).toBe('dark');
  expect(loaded.bg).toBe(DARK_BOOT_BG);
});

// T-U2.3.5-01 (O-40): a new visit starts dark even when light was saved; the choice holds through a same-tab reload;
// sign-out resets the saved choice to dark.
test('a new visit starts dark, a reload keeps the choice, and sign-out resets it to dark (T-U2.3.5-01)', async ({ context, page }) => {
  await signedIn(context, 'light');
  await recordAtLoad(page);
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  expect((await atLoad(page)).theme).toBe('dark');

  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Hearth.' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('hearth_theme'))).toBe('dark');
  // O-42: the sign-in page starts light again after sign-out
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'light');
});

// T-U2.3.4-01 (O-42): the sign-in screen starts light on every visit, with a light boot screen. Its own
// top-bar switch works for that tab and never changes the home theme (hearth_theme).
test('the sign-in screen starts light and its switch does not change the home theme (T-U2.3.4-01)', async ({ context, page }) => {
  await context.addInitScript(() => localStorage.setItem('hearth_theme', 'dark'));
  await context.addInitScript(SEEDED_RANDOM);
  await context.route(/^https:\/\/fonts\./, (r) => r.abort());
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"Not authenticated"}' }));
  await recordAtLoad(page);
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'Sign in to Hearth.' })).toBeVisible();
  expect((await atLoad(page)).bg).toBe(LIGHT_BOOT_BG);
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'light');

  await page.click('.hl-login .theme-btn');
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('hearth_theme'))).toBe('dark');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-paper').trim())).toBe(DARK_LOGIN_PAPER);
});

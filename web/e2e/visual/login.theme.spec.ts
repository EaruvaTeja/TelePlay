import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';

// U2.3 follow-up, O-42 (owner, 23-12-2026): the sign-in screen starts light, has a theme button in its top bar on
// every device, and the button switches it for this tab only. Dark keeps the card text and the sign-in button
// readable. Test IDs T-U1.4.7-nn. Colours are converted to RGB in the browser through a 1px canvas, so oklch and
// oklab values from the tokens are handled exactly as the screen paints them.

type RGB = [number, number, number];

function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

async function openSignIn(page: Page) {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"Not authenticated"}' }));
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  // the background scene starts in an idle callback
  await page.waitForFunction(() => document.querySelector('.hl-login')?.hasAttribute('data-scene') ?? false);
}

// The scene is rebuilt in an idle callback after a theme switch: wait until its card face has the new palette.
async function waitForScene(page: Page, theme: 'light' | 'dark') {
  await page.waitForFunction((t: string) => {
    const layer = document.querySelector('.scene') as HTMLElement | null;
    const root = document.querySelector('.hl-login');
    if (!layer || !root || !root.hasAttribute('data-scene')) return false;
    const face = getComputedStyle(layer).getPropertyValue('--scene-face').trim();
    return t === 'dark' ? face === '#15243b' : face.includes('99.4%');
  }, theme);
}

// Reads the scene colours and the sign-in button colours as RGB. `enable` removes aria-disabled in the DOM first,
// so the enabled look can be read without typing a code.
async function readColours(page: Page, enable = false) {
  return page.evaluate((enableButton: boolean) => {
    const toRgb = (value: string): [number, number, number] => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = '#000';
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    };
    const layer = document.querySelector('.scene') as HTMLElement;
    const button = document.querySelector('.hl-login .submit') as HTMLElement;
    if (enableButton) button.removeAttribute('aria-disabled');
    const style = getComputedStyle(button);
    const token = (name: string) => getComputedStyle(layer).getPropertyValue(name).trim();
    return {
      theme: document.documentElement.dataset.loginTheme ?? '',
      sceneFace: toRgb(token('--scene-face')),
      sceneInk: toRgb(token('--scene-ink')),
      submitBg: toRgb(style.backgroundColor),
      submitInk: toRgb(style.color),
      disabled: button.getAttribute('aria-disabled'),
    };
  }, enable);
}

// T-U1.4.7-01: the sign-in screen starts light, with the theme button in its top bar.
test('the sign-in screen starts light and shows the theme button in its top bar (T-U1.4.7-01)', async ({ page }) => {
  await openSignIn(page);
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'light');
  const button = page.locator('.hl-login .top .theme-btn');
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toHaveAttribute('aria-label', 'Switch to dark theme');
});

// T-U1.4.7-02: the switch turns the whole sign-in screen dark and back, and the button state follows.
test('the switch turns the sign-in screen dark and back, with the button state updated (T-U1.4.7-02)', async ({ page }) => {
  await openSignIn(page);
  await page.click('.hl-login .top .theme-btn');
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'dark');
  await expect(page.locator('.hl-login .top .theme-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hl-login .top .theme-btn')).toHaveAttribute('aria-label', 'Switch to light theme');
  await waitForScene(page, 'dark');
  expect(luminance((await readColours(page)).sceneFace)).toBeLessThan(0.02);

  await page.click('.hl-login .top .theme-btn');
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'light');
  await waitForScene(page, 'light');
  expect(luminance((await readColours(page)).sceneFace)).toBeGreaterThan(0.85);
});

// T-U1.4.7-03: card text and sign-in button text meet WCAG AA 4.5:1 in both themes, disabled and enabled.
test('card text and sign-in button text meet 4.5:1 in both sign-in themes (T-U1.4.7-03)', async ({ page }) => {
  await openSignIn(page);
  for (const theme of ['light', 'dark'] as const) {
    if (theme === 'dark') await page.click('.hl-login .top .theme-btn');
    await expect(page.locator('html')).toHaveAttribute('data-login-theme', theme);
    await waitForScene(page, theme);
    const disabled = await readColours(page);
    expect(disabled.disabled).toBe('true');
    expect(contrast(disabled.sceneInk, disabled.sceneFace), `${theme} card text`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(disabled.submitInk, disabled.submitBg), `${theme} sign-in disabled`).toBeGreaterThanOrEqual(4.5);
    const enabled = await readColours(page, true);
    expect(contrast(enabled.submitInk, enabled.submitBg), `${theme} sign-in enabled`).toBeGreaterThanOrEqual(4.5);
    // rebuild the page for the next theme so the enabled attribute does not carry over
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('.hl-login')?.hasAttribute('data-scene') ?? false);
  }
});

// T-U1.4.7-04: the choice is kept for this tab only: a same-tab reload keeps it, a new tab starts light again.
test('the sign-in choice is per tab: a reload keeps it, a new tab starts light (T-U1.4.7-04)', async ({ context, page }) => {
  await context.addInitScript(SEEDED_RANDOM);
  await context.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"Not authenticated"}' }));
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await page.click('.hl-login .top .theme-btn');
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'dark');

  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'dark');

  const second = await context.newPage();
  await second.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  await second.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"Not authenticated"}' }));
  await second.goto('/', { waitUntil: 'load' });
  await second.waitForSelector('[data-hl-login]');
  await expect(second.locator('html')).toHaveAttribute('data-login-theme', 'light');
  await second.close();
});

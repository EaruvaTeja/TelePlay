import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';

// U1.4.5: accessibility checks on the sign-in screen (T-U1.4.5-01). axe runs in each viewport
// project (tv, laptop, phone) and in both themes; the gate is zero serious or critical
// violations. Keyboard reach is checked by Tab order. No external host is used.

async function openLogin(page: Page, theme: 'dark' | 'light') {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'Not authenticated' }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  // O-42: the sign-in screen starts light; the dark case is reached with the top-bar button
  if (theme === 'dark') {
    await page.click('.hl-login .theme-btn');
    await expect(page.locator('html')).toHaveAttribute('data-login-theme', 'dark');
  }
  // the background scene loads in an idle callback; wait for it so axe sees the final page
  await page.waitForFunction(() => document.querySelector('[data-scene]') !== null, null, { timeout: 5_000 }).catch(() => undefined);
}

const SERIOUS = new Set(['serious', 'critical']);

for (const theme of ['dark', 'light'] as const) {
  // T-U1.4.5-01: axe scan on login at each viewport, in both themes
  // O-40: the sign-in screen is always dark; a saved light preference does not change it.
  test(`axe finds no serious or critical violations, ${theme} sign-in theme (T-U1.4.5-01)`, async ({ page }) => {
    await openLogin(page, theme);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const blocking = results.violations
      .filter((v) => v.impact && SERIOUS.has(v.impact))
      .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
    expect(blocking).toEqual([]);
  });
}

// T-U1.4.5-01 (keyboard): every control on the sign-in screen can be reached with Tab alone
test('every sign-in control can be reached with the Tab key (T-U1.4.5-01 keyboard)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'phone keyboards are not a target; touch is covered by U1.2.5-05');
  await openLogin(page, 'dark');
  const reached = new Set<string>();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? (el.getAttribute('aria-label') || el.textContent || '').trim() : '';
    });
    if (label) reached.add(label);
  }
  for (const expected of ['Family code', 'Guest PIN', '1', '5', '9', '0', 'Clear code', 'Delete last digit', 'Sign in']) {
    expect(reached, `Tab reaches "${expected}"`).toContain(expected);
  }
});

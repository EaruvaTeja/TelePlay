// U2.8.6 — accessibility on the Home screen (L6). axe at WCAG 2.0/2.1 A and AA, for the family and
// a guest, in both themes, on each viewport project. Gate: zero serious or critical violations.
// Also: the header controls are reachable with the Tab key alone (laptop and TV).
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

const APP = 'http://localhost:4173';
const SERIOUS = new Set(['serious', 'critical']);

async function openHome(page: Page, role: 'admin' | 'guest', theme: 'dark' | 'light') {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, role));
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByText(FIXTURE_FILES[0].file_name).first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  if (theme === 'light') {
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  }
  // Colours are still fading after a theme switch; scan only when every transition has finished.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), null, { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(250);
}

for (const role of ['admin', 'guest'] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`axe finds no serious or critical violations on home, ${role}, ${theme} theme (T-U2.8.6-01)`, async ({ page }) => {
      await openHome(page, role, theme);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const blocking = results.violations
        .filter((v) => v.impact && SERIOUS.has(v.impact))
        .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => `${n.target.join(' ')} [${n.any.map((a) => a.message).join('; ')}]`).join(' | ')}`);
      expect(blocking).toEqual([]);
    });
  }
}

test('the header controls and the first card are reachable with Tab alone (T-U2.8.6-01 keyboard)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'phone keyboards are not a target; touch is covered by the home behaviour specs');
  await openHome(page, 'admin', 'dark');
  const reached = new Set<string>();
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? (el.getAttribute('aria-label') || el.textContent || '').trim() : '';
    });
    if (label) reached.add(label);
  }
  for (const expected of ['Refresh library', 'Manage', 'Switch to light theme', 'Sign out']) {
    expect(reached, `Tab reaches "${expected}"`).toContain(expected);
  }
  expect([...reached].some((label) => label.startsWith('Play '))).toBe(true);
});

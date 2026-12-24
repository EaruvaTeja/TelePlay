import { test, expect } from '../fixtures/network';

// E1.3.1 smoke test: the harness runs and the app shell loads without page errors.
// Screen comparisons start in E2 (login) and E3 (home).
test('app shell loads without page errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('body')).toBeVisible();
  expect(errors).toEqual([]);
});

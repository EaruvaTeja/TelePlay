import { test, expect } from '@playwright/test';
import { renderDesign } from './render-design';

// E1.3.2 check: both design files render in this browser without page errors, at every
// viewport. The comparisons themselves start in E2 (login) and E3 (home).
for (const name of ['login', 'home'] as const) {
  test(`design renders: ${name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await renderDesign(page, name);
    await expect(page.locator('body')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

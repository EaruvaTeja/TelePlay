import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DESIGN_DIR } from './render-design';
import { diffRatio, SEEDED_RANDOM } from './pixel-diff';
import { homeApi } from '../fixtures/home';

// E3.1 acceptance: the home header matches the design at each viewport, for admin and guest.
// Only the header region is compared (the rest of the screen is E3.2 onwards). Tolerance: 0.01%.
const MAX_DIFF = 0.0001;
const APP = 'http://localhost:4173';
const DESIGN = 'http://design.local';

async function designHeader(page: Page, role: 'admin' | 'guest') {
  const html = readFileSync(path.join(DESIGN_DIR, 'hearth-home-v6.html'));
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(`${DESIGN}/**`, (r) => {
    const u = r.request().url();
    if (u.endsWith('.html') || u.endsWith('/')) return r.fulfill({ status: 200, contentType: 'text/html', body: html });
    if (u.includes('/api/')) return homeApi(r, role);
    return r.abort();
  });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${DESIGN}/hearth-home-v6.html`, { waitUntil: 'load' });
  await expect(page.getByText('Harbour Lights').first()).toBeVisible();
}

async function appHeader(page: Page, role: 'admin' | 'guest') {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(`${APP}/api/**`, (r) => homeApi(r, role));
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('header.top')).toBeVisible();
}

for (const role of ['admin', 'guest'] as const) {
  test(`home header matches the design: ${role}`, async ({ browser }, testInfo) => {
    const u = testInfo.project.use;
    const opts = { viewport: u.viewport, deviceScaleFactor: u.deviceScaleFactor, isMobile: u.isMobile, hasTouch: u.hasTouch };
    const dctx = await browser.newContext(opts);
    const actx = await browser.newContext(opts);
    const design = await dctx.newPage();
    const app = await actx.newPage();
    await designHeader(design, role);
    await appHeader(app, role);
    const box = await design.locator('header.top').boundingBox();
    expect(box, 'design header has a box').not.toBeNull();
    const clip = { x: 0, y: 0, width: u.viewport!.width, height: Math.ceil(box!.height) };
    const dPng = await design.screenshot({ clip });
    const aPng = await app.screenshot({ clip });
    const ratio = await diffRatio(design, dPng, aPng);
    await dctx.close();
    await actx.close();
    expect(ratio, `header (${role}) differs from the design by ${(ratio * 100).toFixed(3)}%`).toBeLessThanOrEqual(MAX_DIFF);
  });
}

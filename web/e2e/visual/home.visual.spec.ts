import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DESIGN_DIR } from './render-design';
import { diffRatio, SEEDED_RANDOM } from './pixel-diff';
import { homeApi, DESIGN_LIBRARY } from '../fixtures/home';

// E3.0.2: the home screen against design/hearth-home-v2.html, admin and guest, at three viewports.
// On by default now that the screen matches the design; E3_HOME=0 switches it off for debugging.
// The tolerance is the E2 tolerance: 0.01% of pixels (see the plan).
const ENABLED = process.env.E3_HOME !== '0'; // on by default (E3 complete); E3_HOME=0 turns it off
const MAX_DIFF = 0.0001;
const DESIGN_ORIGIN = 'http://design.local';
const APP_ORIGIN = 'http://localhost:4173';

// Waits until the page is still: fonts loaded and no running animation or transition. A screenshot
// taken during a fade-in differs from the design by a few percent, which is not a design difference.
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !document.querySelector('.cload.open, #cLoad.open'));
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  });
  await page.waitForTimeout(150);
}

async function renderDesignHome(page: Page, role: 'admin' | 'guest'): Promise<void> {
  const html = readFileSync(path.join(DESIGN_DIR, 'hearth-home-v2.html'));
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(`${DESIGN_ORIGIN}/**`, (r) => {
    const u = r.request().url();
    if (u.endsWith('.html') || u.endsWith('/')) return r.fulfill({ status: 200, contentType: 'text/html', body: html });
    if (u.includes('/api/')) return homeApi(r, role);
    return r.abort();
  });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${DESIGN_ORIGIN}/hearth-home-v2.html`, { waitUntil: 'load' });
  // The design's own preview tools (test panel and its floating button) and its boot loader (#cLoad,
  // shown for a moment after load) are design-only; the app never ships the tools, and its loader is
  // waited for in settle(). They are removed on the design side only.
  await page.evaluate(() => document.querySelectorAll('.preview-fab, #previewPanel, .preview-note, #cLoad').forEach((el) => el.remove()));
  await expect(page.getByText('Harbour Lights').first()).toBeVisible();
}

async function renderAppHome(page: Page, role: 'admin' | 'guest'): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  // W5.7: the design's own sample library and one stream in use, as the design shows.
  await page.route(`${APP_ORIGIN}/api/**`, (r) => homeApi(r, role, { library: DESIGN_LIBRARY, activeStreams: 1 }));
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP_ORIGIN}/`, { waitUntil: 'load' });
  await expect(page.getByText('Harbour Lights').first()).toBeVisible();
}

for (const role of ['admin', 'guest'] as const) {
  test(`home matches the design: ${role}`, async ({ browser }, testInfo) => {
    test.skip(!ENABLED, 'E3 home gate is off (set E3_HOME=1 to run)');
    const ctxDesign = await browser.newContext({ viewport: testInfo.project.use.viewport, deviceScaleFactor: testInfo.project.use.deviceScaleFactor, isMobile: testInfo.project.use.isMobile, hasTouch: testInfo.project.use.hasTouch });
    const ctxApp = await browser.newContext({ viewport: testInfo.project.use.viewport, deviceScaleFactor: testInfo.project.use.deviceScaleFactor, isMobile: testInfo.project.use.isMobile, hasTouch: testInfo.project.use.hasTouch });
    const design = await ctxDesign.newPage();
    const app = await ctxApp.newPage();
    await renderDesignHome(design, role);
    await renderAppHome(app, role);
    await settle(design);
    await settle(app);
    // The design is one static mock that always reads "Family"; the app shows the signed-in role, so the
    // role pill text is hidden on both sides (its shape and place are still compared).
    // The footer's brand line is owner-approved copy ("Hearth · Video Library") in place of the design's
    // "Private family library.", so its text is hidden on both sides; the footer layout is still compared.
    for (const p of [design, app]) await p.addStyleTag({ content: '.role, .foot-in > span:first-child { visibility: hidden !important; }' });
    const designPng = await design.screenshot({ animations: 'disabled' });
    const appPng = await app.screenshot({ animations: 'disabled' });
    expect(designPng.length, 'design screenshot looks blank').toBeGreaterThan(20_000);
    expect(appPng.length, 'app screenshot looks blank').toBeGreaterThan(20_000);
    if (process.env.VISUAL_DUMP) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(`${process.env.VISUAL_DUMP}/spec-${role}-${testInfo.project.name}-design.png`, designPng);
      writeFileSync(`${process.env.VISUAL_DUMP}/spec-${role}-${testInfo.project.name}-app.png`, appPng);
    }
    const ratio = await diffRatio(design, designPng, appPng);
    testInfo.annotations.push({ type: 'diff', description: `${(ratio * 100).toFixed(3)}%` });
    await ctxDesign.close();
    await ctxApp.close();
    expect(ratio, `home (${role}) differs from the design by ${(ratio * 100).toFixed(3)}%`).toBeLessThanOrEqual(MAX_DIFF);
  });
}

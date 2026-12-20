import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';

// U1.3.8 (owner decision O-17): the sign-in background scene. The static gradient (U1.3.4-02) stays under it.
// The scene is an ASCII field plus a rail of event labels. Desktop: lanes behind the page. Phone: two strips.
// Reduced motion: one still frame. These tests use the real canvas and the real page; the API is mocked.

async function openLogin(page: Page) {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
}

/* A cheap fingerprint of the scene canvas: how many sampled pixels are inked, and a hash of their values. */
const sample = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-hl-login] canvas.scene');
    if (!c || !c.width || !c.height) return null;
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let inked = 0;
    let hash = 0;
    for (let i = 0; i < data.length; i += 4 * 37) {
      if (data[i + 3] > 0) inked++;
      hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7 + data[i + 3]) | 0;
    }
    return { inked, hash };
  });

const waitForScene = (page: Page, state: 'animated' | 'still') =>
  page.waitForFunction(
    (s) => document.querySelector('[data-hl-login]')?.getAttribute('data-scene') === s,
    state,
  );

test('the sign-in scene draws ASCII on the canvas behind the page, and ignores pointer input (U1.3.8-01)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const s = await sample(page);
  expect(s, 'scene canvas exists').not.toBeNull();
  expect(s!.inked).toBeGreaterThan(200);
  const canvas = page.locator('[data-hl-login] canvas.scene');
  await expect(canvas).toHaveAttribute('aria-hidden', 'true');
  expect(await canvas.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
});

test('the rail of event labels is present on every size (U1.3.8-02)', async ({ page }, testInfo) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const root = page.locator('[data-hl-login]');
  if (testInfo.project.name === 'phone') {
    await expect(root).toHaveAttribute('data-scene-rails', 'phone');
    expect(Number(await root.getAttribute('data-scene-lanes'))).toBe(2);
    const strips = page.locator('[data-hl-login] canvas.stripcv');
    expect(await strips.count()).toBe(2);
    for (const i of [0, 1]) {
      expect(await strips.nth(i).evaluate((el: HTMLCanvasElement) => el.width)).toBeGreaterThan(0);
    }
  } else {
    await expect(root).toHaveAttribute('data-scene-rails', 'desktop');
    expect(Number(await root.getAttribute('data-scene-lanes'))).toBeGreaterThanOrEqual(3);
  }
});

// U1.3.8-07: the field is only "#", "%", "@", and the protected blocks (header, headline, PIN card, footer) are read from the layout.
test('the ASCII field uses only "#", "%" and "@", and protects the text blocks (U1.3.8-07)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const root = page.locator('[data-hl-login]');
  await expect(root).toHaveAttribute('data-scene-glyphs', '#%@');
  expect(Number(await root.getAttribute('data-scene-protect'))).toBeGreaterThanOrEqual(2);
});

// U1.3.8-08: the headline, the instruction, the TV hint and the PIN card sit exactly where production puts them.
// The baseline was recorded from production (frontend-production at 60f30f1) before this change.
test.describe('text and card positions are unchanged', () => {
  test.use({ reducedMotion: 'reduce' });

  test('text blocks and the PIN card match the production layout (U1.3.8-08)', async ({ page }, testInfo) => {
    const baseline = JSON.parse(readFileSync(new URL('../fixtures/login-layout-baseline.json', import.meta.url), 'utf8'));
    const expected = baseline[testInfo.project.name];
    expect(expected, `baseline for project ${testInfo.project.name}`).toBeTruthy();
    await openLogin(page);
    await waitForScene(page, 'still');
    await page.waitForTimeout(1500);
    const actual = await page.evaluate((selectors) => {
      const out: Record<string, number[][]> = {};
      for (const s of selectors) {
        out[s] = Array.from(document.querySelectorAll(s))
          .slice(0, 12)
          .map((e) => {
            const r = e.getBoundingClientRect();
            return [Math.round(r.left * 10) / 10, Math.round(r.top * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10];
          });
      }
      return out;
    }, Object.keys(expected));
    for (const sel of Object.keys(expected)) {
      expect(actual[sel], `layout of ${sel}`).toEqual(expected[sel]);
    }
  });
});

test('the ASCII field moves while the scene runs (U1.3.8-03)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  await page.waitForTimeout(300);
  const a = await sample(page);
  await page.waitForTimeout(700);
  const b = await sample(page);
  expect(b!.hash).not.toBe(a!.hash);
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('reduced motion draws one still frame and does not animate (U1.3.8-04)', async ({ page }) => {
    await openLogin(page);
    await waitForScene(page, 'still');
    await page.waitForTimeout(300);
    const a = await sample(page);
    expect(a!.inked).toBeGreaterThan(200);
    await page.waitForTimeout(700);
    const b = await sample(page);
    expect(b!.hash).toBe(a!.hash);
  });
});

test('the sign-in screen has no CSS animation or background transition at rest (U1.3.8-05)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const animated = await page.evaluate(() => {
    const root = document.querySelector('[data-hl-login]') as HTMLElement;
    return [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].filter(
      (el) => getComputedStyle(el).animationName !== 'none' || getComputedStyle(el).transitionProperty.includes('background'),
    ).length;
  });
  expect(animated).toBe(0);
});

// U1.3.8-06: the centre loader enters with one short fade, and reduced motion turns it off.
test('the centre loader has a minor entrance and a reduced-motion switch-off (U1.3.8-06)', () => {
  const css = readFileSync(new URL('../../src/components/loaders/loaders.css', import.meta.url), 'utf8');
  expect(css).toContain('@keyframes cl-rise');
  expect(css).toMatch(/\.cload\.open \.cl-stage,\s*\.cload\.open \.cl-title,\s*\.cload\.open \.cl-sub\s*\{\s*animation: cl-rise 0\.42s/);
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.cload\.open \.cl-stage[^}]*animation: none !important/);
});

import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';

// U1.3.8 (owner decision O-17): the sign-in background scene. The static gradient (U1.3.4-02) stays under it.
// The scene is an ASCII field plus a rail of event labels. Desktop: lanes behind the page. Phone: two strips.
// Reduced motion: one still frame. The scene is made of composited layers (transform and opacity only), so the
// tests read the real layers and their transforms. The API is mocked.

async function openLogin(page: Page) {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
}

/* How many sampled pixels of the sharp field tile are inked. The tile is a background image now, so it is
   read back from its URL (waits for the object URL that the scene creates after its first bake). */
const inkedField = (page: Page) =>
  page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-hl-login] .scene .scene-track');
    if (!el) return null;
    let url = '';
    for (let i = 0; i < 40 && !url; i++) {
      const m = /url\("?(.*?)"?\)/.exec(getComputedStyle(el).backgroundImage);
      url = m ? m[1] : '';
      if (!url) await new Promise((r) => setTimeout(r, 100));
    }
    if (!url) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    let inked = 0;
    for (let i = 3; i < data.length; i += 4 * 37) if (data[i] > 0) inked++;
    return { inked };
  });

/* The field's transform: it changes while the scene runs and stays put when it is still. */
const fieldTransform = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.querySelector('[data-hl-login] .scene .scene-track') as Element).transform);

const waitForScene = (page: Page, state: 'animated' | 'still') =>
  page.waitForFunction(
    (s) => document.querySelector('[data-hl-login]')?.getAttribute('data-scene') === s,
    state,
  );

test('the sign-in scene draws ASCII behind the page, and ignores pointer input (U1.3.8-01)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const s = await inkedField(page);
  expect(s, 'field tile exists').not.toBeNull();
  expect(s!.inked).toBeGreaterThan(200);
  const scene = page.locator('[data-hl-login] .scene');
  await expect(scene).toHaveAttribute('aria-hidden', 'true');
  expect(await scene.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
});

test('the rail of event labels is present on every size (U1.3.8-02)', async ({ page }, testInfo) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const root = page.locator('[data-hl-login]');
  if (testInfo.project.name === 'phone') {
    await expect(root).toHaveAttribute('data-scene-rails', 'phone');
    // tracks: the two strips plus the faint background rows (the reference's rows, one per 92 px of height)
    expect(Number(await root.getAttribute('data-scene-lanes'))).toBeGreaterThanOrEqual(3);
    const strips = page.locator('[data-hl-login] .stripcv');
    expect(await strips.count()).toBe(2);
    // owner (21-12-2026): the labels sit in front of the ASCII field; each strip has a solid paper backing
    for (const i of [0, 1]) {
      const bg = await page.locator('[data-hl-login] .strip').nth(i).evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(bg).not.toBe('rgba(0, 0, 0, 0)');
    }
    // each strip is one track of baked, blurred tiles (data URLs), as in the reference
    for (const i of [0, 1]) {
      const track = strips.nth(i).locator('.scene-track');
      await expect(track).toHaveCount(1);
      const tiles = track.locator('.scene-tile');
      expect(await tiles.count()).toBeGreaterThanOrEqual(3);
      expect(await tiles.first().evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('data:image/png');
      expect(await track.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.38');
    }
  } else {
    await expect(root).toHaveAttribute('data-scene-rails', 'desktop');
    // O-19 (21-12-2026): four tracks on desktop; each track clears the header, headline, PIN card and footer bands
    expect(Number(await root.getAttribute('data-scene-lanes'))).toBe(4);
    // labels appear within a couple of seconds (one per 1 to 2 s), each one a composited layer
    await expect.poll(() => page.locator('[data-hl-login] .scene-chip').count(), { timeout: 8000 }).toBeGreaterThanOrEqual(1);
  }
});

// U1.3.8-08 (O-19): on screen, two chips in one track never overlap, and no chip covers the headline
test('desktop rail: chips in a track never overlap on screen, and none covers the headline (U1.3.8-08)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the phone rail is the strips, not chips');
  await openLogin(page);
  await waitForScene(page, 'animated');
  await expect.poll(() => page.locator('[data-hl-login] .scene-chip').count(), { timeout: 8000 }).toBeGreaterThanOrEqual(2);
  const samples = await page.evaluate(async () => {
    const title = document.querySelector('#title')!.getBoundingClientRect();
    let overlaps = 0;
    let headlineHits = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const visible = [...document.querySelectorAll('.scene-chip')]
        .map((el) => el.getBoundingClientRect())
        .filter((b) => b.right > 0 && b.left < window.innerWidth);
      for (let a = 0; a < visible.length; a++) {
        for (let b = a + 1; b < visible.length; b++) {
          const p = visible[a], q = visible[b];
          if (Math.abs(p.top - q.top) < 4 && p.left < q.right && q.left < p.right) overlaps++;
        }
        const c = visible[a];
        if (c.bottom > title.top && c.top < title.bottom && c.right > title.left && c.left < title.right) headlineHits++;
      }
    }
    return { overlaps, headlineHits };
  });
  expect(samples.overlaps).toBe(0);
  expect(samples.headlineHits).toBe(0);
});

// U1.3.8-07: the field is only "#", "%", "@", and the protected blocks (header, headline, PIN card, footer) are read from the layout.
test('the ASCII field uses only "#", "%" and "@", and protects the text blocks (U1.3.8-07)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const root = page.locator('[data-hl-login]');
  await expect(root).toHaveAttribute('data-scene-glyphs', '#%@');
  expect(Number(await root.getAttribute('data-scene-protect'))).toBeGreaterThanOrEqual(2);
});

// U1.3.8-09: the rail blur (rev 3, 20-12-2026): desktop 5 % at rest and 30 % near a block; phone 20 %.
test('desktop text cards blurred about 2.5 % of their height; phone strips 1.386 px (U1.3.8-09)', async ({ page }, testInfo) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  const root = page.locator('[data-hl-login]');
  // phone strips: 1.4 px less 1 % (owner, 21-12-2026) = 1.386 px
  // desktop text cards: 2.5 % of the chip height (0.70 px at 1280 x 800, 0.93 px on the 1920 TV), owner (21-12-2026);
  // phone strips 1.386 px
  const expectedBlur = testInfo.project.name === 'phone' ? '1.386' : testInfo.project.name === 'tv' ? '0.93' : '0.70';
  await expect(root).toHaveAttribute('data-scene-blur', expectedBlur);
  if (testInfo.project.name !== 'phone') {
    await expect.poll(() => page.locator('[data-hl-login] .scene-chip').first().evaluate((el) => getComputedStyle(el).filter), { timeout: 8000 }).toContain('blur(');
  }
});

// U1.3.8-10: the header and footer are finished cards (rounded, with a full inset ring), not open bands.
test('the header and footer are finished cards with a full ring (U1.3.8-10)', async ({ page }) => {
  await openLogin(page);
  await waitForScene(page, 'animated');
  for (const sel of ['.hl-login .top', '.hl-login .foot']) {
    const style = await page.locator(sel).evaluate((el) => {
      const cs = getComputedStyle(el);
      return { radius: cs.borderTopLeftRadius, bottomRight: cs.borderBottomRightRadius, shadow: cs.boxShadow, borderBottom: cs.borderBottomWidth, borderTop: cs.borderTopWidth };
    });
    expect(style.radius, `${sel} corner radius`).toBe('14px');
    expect(style.bottomRight, `${sel} bottom-right radius`).toBe('14px');
    expect(style.shadow, `${sel} inset ring`).toContain('inset');
    expect(style.borderBottom, `${sel} has no border, the ring is an inset shadow`).toBe('0px');
    expect(style.borderTop).toBe('0px');
  }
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
  const a = await fieldTransform(page);
  await page.waitForTimeout(700);
  const b = await fieldTransform(page);
  expect(b).not.toBe(a);
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('reduced motion draws one still frame and does not animate (U1.3.8-04)', async ({ page }) => {
    await openLogin(page);
    await waitForScene(page, 'still');
    await page.waitForTimeout(300);
    const a = await fieldTransform(page);
    expect((await inkedField(page))!.inked).toBeGreaterThan(200);
    await page.waitForTimeout(700);
    expect(await fieldTransform(page)).toBe(a);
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

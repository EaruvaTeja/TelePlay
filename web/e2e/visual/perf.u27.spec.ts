import { test, expect } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U2.7.1 (bug B-19): the home background is static. T-U2.7.1-01: no animation-frame loop on home
// after first paint. Counts requestAnimationFrame calls in a 3-second window once the library is shown.
const APP = 'http://localhost:4173';

test('home runs no animation-frame loop after first paint (U2.7.1)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.waitForTimeout(1500);

  if (process.env.RAF_CONTROL) await page.evaluate(() => { (window as unknown as { __loop?: boolean }).__loop = true; });
  const calls = await page.evaluate(async () => {
    let n = 0;
    const real = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb: FrameRequestCallback) => { n += 1; return real(cb); };
    // Control: when CONTROL_LOOP is set, a deliberate loop is started to prove the counter sees one.
    if ((window as unknown as { __loop?: boolean }).__loop) { const tick = () => { if (!(window as unknown as { __stop?: boolean }).__stop) window.requestAnimationFrame(tick); }; window.requestAnimationFrame(tick); }
    await new Promise((res) => setTimeout(res, 3000));
    (window as unknown as { __stop?: boolean }).__stop = true;
    window.requestAnimationFrame = real;
    return n;
  });
  console.log(`rAF calls in 3 s: ${calls}`);
  // A few one-shot frames (hover, focus, layout) are allowed; a loop would make about 180 calls in 3 s.
  expect(calls, 'animation-frame calls in 3 s on home').toBeLessThan(10);
});

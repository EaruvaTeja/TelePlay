// U2.8.6 — Home load performance (TEST_PLAN: Home LCP phone Slow 4G <= 2.5 s, Home CLS <= 0.02).
// This runs locally with a Slow 4G network profile. The gate uses the Lighthouse Slow 4G preset
// (1.6 Mbps, 150 ms). PERF_PROFILE=devtools selects the stricter Chrome DevTools preset (400 Kbps,
// 400 ms), which is recorded for information and is NOT the default gate. It is an approximation of
// the owner's L7 measurement: the proxy and the real network are not in the loop.
// The measured values are attached to the report so the numbers are recorded, pass or fail.
import { test, expect } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi } from '../fixtures/home';

const APP = 'http://localhost:4173';
const LCP_TARGET_MS = 2500;
const CLS_TARGET = 0.02;

test('home loads within the Slow 4G targets on the phone profile (T-U2.8.6-01 performance)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the LCP target is for phones on Slow 4G');
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.addInitScript(SEEDED_RANDOM);
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number; __lcp: number };
    w.__cls = 0;
    w.__lcp = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
        if (!e.hadRecentInput) w.__cls += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      w.__lcp = entries[entries.length - 1].startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin'));

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const lighthouse = process.env.PERF_PROFILE !== 'devtools';
  await cdp.send('Network.emulateNetworkConditions', lighthouse
    ? { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 }
    : { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });

  await page.goto(`${APP}/`, { waitUntil: 'load', timeout: 120_000 });
  await expect(page.locator('.grid .card').first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1000); // let late layout shifts and LCP candidates settle

  const { lcp, cls } = await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __lcp: number };
    return { lcp: w.__lcp, cls: w.__cls };
  });
  const report = `Home, phone, Slow 4G (${lighthouse ? 'Lighthouse preset 1.6 Mbps/150 ms' : 'DevTools preset 400 Kbps/400 ms'}, local approximation): LCP ${Math.round(lcp)} ms, CLS ${cls.toFixed(3)}`;
  testInfo.annotations.push({ type: 'measurement', description: report });
  console.log(report);

  expect(cls, 'CLS target').toBeLessThanOrEqual(CLS_TARGET);
  expect(lcp, 'LCP target (ms)').toBeLessThanOrEqual(LCP_TARGET_MS);
});

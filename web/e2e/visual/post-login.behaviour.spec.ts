import { test, expect, type Page, type Route } from '../fixtures/network';
import { SEEDED_RANDOM } from './pixel-diff';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U2.2 post-login loading (PLAN U2.2; decision O-3, O-38). Tests T-U2.2.1-01, T-U2.2.2-01, T-U2.2.3-01, T-U2.2.4-01.
const APP = 'http://localhost:4173';
const TRANSITION_TITLE = 'Signing you in';
const OFFLINE_MESSAGE = 'You are offline. Connect to the internet, then try again.';
const FIRST_TITLE = FIXTURE_FILES[0].file_name;

const pathOf = (route: Route) => new URL(route.request().url()).pathname;

async function setupAuth(page: Page) {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

/** A gate in front of GET /files: the first call passes, later calls wait until `release()`. */
function filesGate(page: Page, gateAfter = 1) {
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return {
    release,
    install: async () => {
      await page.route('**/api/**', async (route) => {
        if (pathOf(route).endsWith('/files')) {
          calls += 1;
          if (calls > gateAfter) await gate;
        }
        return homeApi(route, 'admin');
      });
    },
  };
}

test.describe('post-login loading (U2.2)', () => {
  test('the library skeleton shows the card count for the viewport, then content (U2.2.1)', async ({ page }, testInfo) => {
    await setupAuth(page);
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    const gate = filesGate(page, 0);
    await gate.install();
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    const skeleton = page.locator('.home-skeleton');
    await expect(skeleton).toBeVisible();
    const expected = { phone: 4, laptop: 10, tv: 10 }[testInfo.project.name as 'phone' | 'laptop' | 'tv'];
    await expect(skeleton.locator('.skeleton-card:visible')).toHaveCount(expected);
    await expect(skeleton.locator('.skeleton-card')).toHaveCount(10);
  });

  test('skeleton to content causes no layout shift (T-U2.2.1-01, CLS <= 0.02)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'measured on laptop and TV (the phone skeleton is covered by the count test)');
    await setupAuth(page);
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    const gate = filesGate(page, 0);
    await gate.install();
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.locator('.home-skeleton')).toBeVisible();
    // Start counting at the skeleton, so only the skeleton-to-content change is measured.
    await page.evaluate(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
          if (!entry.hadRecentInput) (window as unknown as { __cls: number }).__cls += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: false });
    });
    gate.release();
    await expect(page.getByText(FIRST_TITLE).first()).toBeVisible();
    await page.waitForTimeout(300);
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls, 'layout shift from skeleton to content').toBeLessThanOrEqual(0.02);
  });

  test('sign-in transition waits for the library before it ends (T-U2.2.2-01)', async ({ page }) => {
    await setupAuth(page);
    let releaseFiles!: () => void;
    const filesReady = new Promise<void>((resolve) => { releaseFiles = resolve; });
    await page.route('**/api/**', async (route) => {
      const path = pathOf(route);
      if (path.endsWith('/auth/verify-code')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: 'T', refresh_token: null, token_type: 'bearer' }) });
      }
      if (path.endsWith('/files')) await filesReady;
      return homeApi(route, 'admin');
    });

    await page.goto(`${APP}/?code=12345678`, { waitUntil: 'load' });
    await expect(page.getByText(TRANSITION_TITLE, { exact: true })).toBeVisible();
    // The library data has not arrived: the transition stays up and the home screen does not appear.
    // Waiting past the old fixed 1.9 s hold proves the transition now depends on readiness, not on time.
    await page.waitForTimeout(3000);
    await expect(page.getByText(TRANSITION_TITLE, { exact: true })).toBeVisible();
    await expect(page.locator('.home-skeleton, .hb-home .top')).toHaveCount(0);
    releaseFiles();
    await expect(page.getByText(FIRST_TITLE).first()).toBeVisible();
    await expect(page.getByText(TRANSITION_TITLE, { exact: true })).toHaveCount(0);
  });

  test('the transition is never shorter than 650 ms when the library is ready at once (T-U2.2.2-01)', async ({ page }) => {
    await setupAuth(page);
    await page.route('**/api/**', async (route) => {
      if (pathOf(route).endsWith('/auth/verify-code')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: 'T', refresh_token: null, token_type: 'bearer' }) });
      }
      return homeApi(route, 'admin');
    });
    await page.goto(`${APP}/?code=12345678`, { waitUntil: 'load' });
    await expect(page.getByText(TRANSITION_TITLE, { exact: true })).toBeVisible();
    const startedAt = Date.now();
    await expect(page.getByText(FIRST_TITLE).first()).toBeVisible();
    const elapsed = Date.now() - startedAt;
    // Polling latency makes the measured start slightly late; 550 ms allows for it. The app's own minimum is 650 ms.
    expect(elapsed).toBeGreaterThanOrEqual(550);
    // The library opened on prefetched data: no skeleton was shown after the transition.
    await expect(page.locator('.home-skeleton')).toHaveCount(0);
  });

  test('offline at startup shows the offline message and one action that works after reconnecting (T-U2.2.3-01)', async ({ page }) => {
    await setupAuth(page);
    // Offline is simulated by navigator.onLine only: the page itself still loads, and the API calls are aborted.
    await page.addInitScript(() => {
      (window as unknown as { __forceOffline: boolean }).__forceOffline = true;
      Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !(window as unknown as { __forceOffline: boolean }).__forceOffline });
    });
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.getByRole('alert')).toContainText(OFFLINE_MESSAGE);
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible();
    // Reconnect: the page sees the network again and the API answers.
    await page.evaluate(() => { (window as unknown as { __forceOffline: boolean }).__forceOffline = false; });
    await page.unroute('**/api/**');
    await page.route('**/api/**', (route) => homeApi(route, 'admin'));
    await retry.click();
    await expect(page.getByText(FIRST_TITLE).first()).toBeVisible();
  });

  test('a server that cannot be reached shows the retry panel, and retry works (T-U2.2.3-01)', async ({ page }) => {
    await setupAuth(page);
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    let failing = true;
    // Playwright runs the most recent route first, so the catch-all is registered first and the /auth/me rule after it.
    await page.route('**/api/**', (route) => homeApi(route, 'admin'));
    await page.route('**/api/auth/me', (route) => (failing ? route.abort('failed') : homeApi(route, 'admin')));
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    failing = false;
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByText(FIRST_TITLE).first()).toBeVisible();
  });

  test('a server that never answers shows the retry panel after about 10 seconds (T-U2.2.3-01)', async ({ page }) => {
    test.setTimeout(40_000);
    await setupAuth(page);
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    await page.route('**/api/**', (route) => homeApi(route, 'admin'));
    await page.route('**/api/auth/me', () => { /* never answers */ });
    const startedAt = Date.now();
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 25_000 });
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeGreaterThanOrEqual(9_000);
    expect(elapsed).toBeLessThanOrEqual(20_000);
  });

  test('a background refresh shows the top-bar line without blocking the page (T-U2.2.4-01)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'the refresh button is in the top bar on laptop and TV; phone uses the More sheet');
    await setupAuth(page);
    await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
    const gate = filesGate(page, 1);
    await gate.install();
    await page.goto(`${APP}/`, { waitUntil: 'load' });
    await expect(page.getByText(FIRST_TITLE).first()).toBeVisible();
    const line = page.locator('.hb-home .top-busy');
    await expect(line).toHaveAttribute('data-busy', 'false');
    await page.getByRole('button', { name: 'Refresh library', exact: true }).click();
    await expect(line).toHaveAttribute('data-busy', 'true');
    const pointer = await line.evaluate((el) => getComputedStyle(el).pointerEvents);
    expect(pointer).toBe('none');
    // The page stays usable while the fetch runs.
    await expect(page.getByRole('searchbox')).toBeEnabled();
    gate.release();
    await expect(line).toHaveAttribute('data-busy', 'false');
  });
});

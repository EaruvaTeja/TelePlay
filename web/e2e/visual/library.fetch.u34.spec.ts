import { test, expect } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.4.13: the library is fetched once on first load (acceptance: first-load /api/files requests <= 2).
const APP = 'http://localhost:4173';

test('first load requests the library at most twice (T-U3.4.13-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  const urls: string[] = [];
  await page.addInitScript(() => localStorage.setItem('access_token', 'T'));
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', async (r) => {
    if (new URL(r.request().url()).pathname.startsWith('/api/files')) await new Promise((res) => setTimeout(res, 400));
    return homeApi(r, 'admin', { library: FIXTURE_FILES });
  });
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.pathname === '/api/files') urls.push(u.search);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.waitForTimeout(3_000);
  console.log('FILES_REQUESTS', urls.length, JSON.stringify(urls, null, 1));
  expect(urls.length, 'first-load library list requests').toBeLessThanOrEqual(2);
});

test('a PIN sign-in requests the library at most twice (T-U3.4.13-E2E-02)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  const urls: string[] = [];
  let signedIn = false;
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/auth/guest/login')) {
      signedIn = true;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: 'T', token_type: 'bearer', user: { id: 2, username: 'guest', role: 'admin' } }) });
    }
    if (u.pathname.endsWith('/auth/me') && !signedIn) return r.fulfill({ status: 401, contentType: 'application/json', body: '{"detail":"Not authenticated"}' });
    if (u.pathname.startsWith('/api/files')) await new Promise((res) => setTimeout(res, 400));
    return homeApi(r, 'admin', { library: FIXTURE_FILES });
  });
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.pathname === '/api/files') urls.push(u.search);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Guest PIN' }).click();
  await page.keyboard.type('000000');
  await expect(page.locator('.card').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(3_000);
  console.log('SIGNIN_FILES_REQUESTS', urls.length, JSON.stringify(urls, null, 1));
  // The sign-in prefetch already holds the first page, so the library must not fetch it again.
  expect(urls.length, 'sign-in library list requests').toBe(1);
});

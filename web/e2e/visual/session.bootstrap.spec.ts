// U1.3.5: session bootstrap. A warm start makes one GET /auth/me before the library loads.
// An expired access token gets exactly one refresh and one retry. A refresh that fails goes to
// sign-in without a loop. A server that never answers shows the retry panel and is not treated as an
// auth failure (no refresh).
import { test, expect } from '../fixtures/network';
import type { Page, Route } from '@playwright/test';
import { homeApi } from '../fixtures/home';
import { SEEDED_RANDOM } from './pixel-diff';

const APP = 'http://localhost:4173';
const TOKENS = { access_token: 'A2', refresh_token: 'R2', token_type: 'bearer' };

async function json(route: Route, status: number, body: unknown) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function prepare(page: Page, handlers: { me: (route: Route, n: number) => Promise<void>; refresh?: (route: Route) => Promise<void> }) {
  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'A1');
    localStorage.setItem('refresh_token', 'R1');
  });
  await page.addInitScript(SEEDED_RANDOM);
  const log: string[] = [];
  let meCalls = 0;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    log.push(`${req.method()} ${path}`);
    if (path.endsWith('/auth/me')) {
      meCalls += 1;
      return handlers.me(route, meCalls);
    }
    if (path.endsWith('/auth/refresh')) {
      return handlers.refresh ? handlers.refresh(route) : json(route, 401, { detail: { code: 'REFRESH_INVALID', message: 'no' } });
    }
    return homeApi(route, 'admin');
  });
  return log;
}

const count = (log: string[], entry: string) => log.filter((e) => e === entry).length;
const indexOf = (log: string[], entry: string) => log.findIndex((e) => e === entry);

test('a warm start makes one /auth/me before the library loads (U1.3.5-01)', async ({ page }) => {
  const log = await prepare(page, { me: (route) => json(route, 200, { role: 'admin' }) });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('[data-hb-id]').first()).toBeVisible({ timeout: 15000 });
  expect(count(log, 'GET /api/auth/me')).toBe(1);
  expect(count(log, 'POST /api/auth/refresh')).toBe(0);
  expect(indexOf(log, 'GET /api/files')).toBeGreaterThan(indexOf(log, 'GET /api/auth/me'));
});

test('an expired access token gets exactly one refresh and one retry (U1.3.5-02)', async ({ page }) => {
  const log = await prepare(page, {
    me: (route, n) => (n === 1 ? json(route, 401, { detail: { code: 'TOKEN_EXPIRED', message: 'expired' } }) : json(route, 200, { role: 'admin' })),
    refresh: (route) => json(route, 200, TOKENS),
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('[data-hb-id]').first()).toBeVisible({ timeout: 15000 });
  expect(count(log, 'GET /api/auth/me')).toBe(2);
  expect(count(log, 'POST /api/auth/refresh')).toBe(1);
  expect(indexOf(log, 'POST /api/auth/refresh')).toBeGreaterThan(indexOf(log, 'GET /api/auth/me'));
});

test('a refresh that fails goes to sign-in after one attempt, with no loop (U1.3.5-03)', async ({ page }) => {
  const log = await prepare(page, {
    me: (route) => json(route, 401, { detail: { code: 'TOKEN_EXPIRED', message: 'expired' } }),
    refresh: (route) => json(route, 401, { detail: { code: 'REFRESH_INVALID', message: 'no' } }),
  });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('[data-hl-login]')).toBeVisible({ timeout: 15000 });
  expect(count(log, 'GET /api/auth/me')).toBe(1);
  expect(count(log, 'POST /api/auth/refresh')).toBe(1);
});

test('a server that never answers shows the retry panel and does not refresh (U1.3.5-04)', async ({ page }) => {
  test.setTimeout(40000);
  const log = await prepare(page, { me: () => new Promise<void>(() => undefined) });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.getByRole('button', { name: /try again/i })).toBeVisible({ timeout: 25000 });
  expect(count(log, 'POST /api/auth/refresh')).toBe(0);
  expect(count(log, 'GET /api/auth/me')).toBe(1);
});

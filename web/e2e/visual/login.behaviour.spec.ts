import { test, expect, type Page, type Request } from '@playwright/test';
import { SEEDED_RANDOM } from './pixel-diff';

// E2.2 behaviour of the sign-in screen, with the API mocked. The sign-in contract is checked
// through the requests the screen sends and the messages it shows.

async function openLogin(page: Page, onRequest?: (r: Request) => void, status = 401) {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', async (route) => {
    onRequest?.(route.request());
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) });
  });
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
}

const slots = (page: Page) => page.locator('.slot');
const filled = async (page: Page) => (await slots(page).evaluateAll((els) => els.map((e) => e.textContent ?? '').filter(Boolean))).join('');

test('one press of a key adds exactly one digit (E2.2.1)', async ({ page }) => {
  await openLogin(page);
  const one = page.getByRole('button', { name: '1', exact: true });
  await one.click(); // a mouse press fires pointerdown and click; only one digit must be added
  await expect.poll(() => filled(page)).toBe('1');
});

test('typing a full family code sends one request with the code (E2.2.2)', async ({ page }) => {
  const bodies: string[] = [];
  await openLogin(page, (r) => { if (r.url().includes('/verify-code')) bodies.push(r.postData() ?? ''); });
  await page.keyboard.type('12345678');
  await expect.poll(() => bodies.length).toBe(1);
  expect(JSON.parse(bodies[0])).toEqual({ code: '12345678' });
  await expect(page.getByRole('alert')).toBeVisible();
});

test('Clear empties the code (E2.2.1)', async ({ page }) => {
  await openLogin(page);
  await page.getByRole('button', { name: '4', exact: true }).click();
  await page.getByRole('button', { name: '5', exact: true }).click();
  await expect.poll(() => filled(page)).toBe('45');
  await page.getByRole('button', { name: 'Clear code' }).click();
  await expect.poll(() => filled(page)).toBe('');
});

test('guest mode takes a six-digit PIN and posts it to the guest endpoint (E2.2.2)', async ({ page }) => {
  const paths: string[] = [];
  const bodies: string[] = [];
  await openLogin(page, (r) => { paths.push(new URL(r.url()).pathname); bodies.push(r.postData() ?? ''); });
  await page.getByRole('button', { name: 'Guest PIN' }).click();
  await page.keyboard.type('654321');
  await expect.poll(() => paths.length).toBe(1);
  expect(paths[0]).toBe('/api/auth/guest/login');
  expect(JSON.parse(bodies[0])).toEqual({ pin: '654321' });
});

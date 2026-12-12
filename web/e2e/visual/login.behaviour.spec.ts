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

test('rate limit shows the cooldown and disables the keypad (E2.2.2)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'Retry-After': '42', 'Content-Type': 'application/json' },
      body: JSON.stringify({ detail: { retry_after_seconds: 42 } }),
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await page.keyboard.type('12345678');
  await expect(page.getByRole('alert')).toHaveText('Too many attempts. Try again in 42 seconds.');
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeDisabled();
});

test('a deep link with ?code= sends one request and clears the code from the URL (E2.2.2)', async ({ page }) => {
  const bodies: string[] = [];
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', async (route) => {
    bodies.push(route.request().postData() ?? '');
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) });
  });
  await page.goto('/?code=12345678', { waitUntil: 'load' });
  await expect(page.getByRole('alert')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(JSON.parse(bodies[0])).toEqual({ code: '12345678' });
  expect(new URL(page.url()).searchParams.has('code')).toBe(false);
});

test('the screen copy matches the design text (E2.1.2)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  for (const text of [
    'Sign in to Hearth.',
    'Enter the code from your Telegram bot.',
    'On the TV, arrow keys move, Enter selects, and Back deletes a digit.',
    'Family codes expire in 5 minutes.',
    'No code yet? Message the Hearth bot on Telegram and it will send you one.',
    'Private family library.',
    'Two devices can stream at once.',
  ]) {
    // presence, not visibility: the design hides the TV hint on phones, and the pixel test covers layout
    await expect(page.getByText(text, { exact: true })).toHaveCount(1);
  }
});

test('keys are at least 44px tall on phones (E2.2.1 tap targets)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone size only');
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  const heights = await page.locator('.key').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(heights.length).toBe(12);
  for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
});

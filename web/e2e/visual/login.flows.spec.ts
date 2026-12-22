import { test, expect, type Page, type Route } from '../fixtures/network';
import { homeApi } from '../fixtures/home';
import { SEEDED_RANDOM } from './pixel-diff';

// U1.4.3: end-to-end sign-in flows, run in every viewport project (tv, laptop, phone) from
// playwright.config.ts. The sign-in requests go to the fake backend (e2e/fake-api, port 8787) through
// route.fetch, so the accepted codes and the error shapes are the ones the contract suite checks.
// The library and the rest of the API come from the shared home fixtures. No external host is used.

const FAKE_API = 'http://127.0.0.1:8787/api';
const HOME_GRID = '#allGrid';
const DELETE_CONTROLS = '[data-hb-delete]';

type Theme = 'dark' | 'light';
interface Session {
  role: 'admin' | 'guest';
  signedIn: boolean;
  signInRequests: number;
}

// Installs the API for one test. `signIn` decides what each sign-in request receives.
async function installApi(
  page: Page,
  theme: Theme,
  signIn: (route: Route, session: Session, attempt: number) => Promise<void>,
): Promise<{ session: Session; consoleErrors: string[] }> {
  const session: Session = { role: 'admin', signedIn: false, signInRequests: 0 };
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  await page.addInitScript(SEEDED_RANDOM);
  if (theme === 'light') {
    await page.addInitScript(() => localStorage.setItem('hearth_theme', 'light'));
  }
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/verify-code') || path.endsWith('/auth/guest/login')) {
      session.signInRequests += 1;
      return signIn(route, session, session.signInRequests);
    }
    if (path.endsWith('/auth/me') && !session.signedIn) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'Not authenticated' }) });
    }
    return homeApi(route, session.role);
  });
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  return { session, consoleErrors };
}

// Sends the request to the fake backend and passes its answer on, recording a successful sign-in.
async function forwardToFakeApi(route: Route, session: Session): Promise<void> {
  const path = new URL(route.request().url()).pathname.slice('/api'.length);
  const response = await route.fetch({ url: `${FAKE_API}${path}` });
  if (response.status() === 200) {
    const body = (await response.json()) as { user: { role: 'admin' | 'guest' } };
    session.role = body.user.role;
    session.signedIn = true;
  }
  await route.fulfill({ response });
}

async function expectHome(page: Page, theme: Theme, consoleErrors: string[]) {
  await expect(page.locator(HOME_GRID)).toBeAttached({ timeout: 15_000 });
  await expect(page.locator('[data-hl-login]')).toHaveCount(0);
  // O-40: every sign-in starts the session in dark, whatever was saved before (a saved light choice is reset).
  void theme;
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('hearth_theme'))).toBe('dark');
  expect(consoleErrors).toEqual([]);
}

for (const theme of ['dark', 'light'] as const) {
  // T-U1.4.3-01: family code sign-in, each viewport (projects), each theme
  test(`family code signs in to home, saved ${theme} choice opens dark (T-U1.4.3-01, O-40)`, async ({ page }) => {
    const { session, consoleErrors } = await installApi(page, theme, (route, s) => forwardToFakeApi(route, s));
    await page.keyboard.type('12345678');
    await expectHome(page, theme, consoleErrors);
    expect(session.role).toBe('admin');
    expect(session.signInRequests).toBe(1);
    await expect(page.locator('.role')).toHaveText('Family');
  });
}

// T-U1.4.3-02: guest PIN sign-in, each viewport; the guest sees no delete controls
test('guest PIN signs in as a guest, with no manage controls (T-U1.4.3-02)', async ({ page }) => {
  const { session, consoleErrors } = await installApi(page, 'dark', (route, s) => forwardToFakeApi(route, s));
  await page.getByRole('button', { name: 'Guest PIN' }).click();
  await page.keyboard.type('123456');
  await expect(page.locator(HOME_GRID)).toBeAttached({ timeout: 15_000 });
  expect(session.role).toBe('guest');
  await expect(page.locator('.role')).toHaveText('Guest');
  await expect(page.getByText('Manage videos', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Library management', { exact: true })).toHaveCount(0);
  await expect(page.locator(DELETE_CONTROLS)).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

// T-U1.4.3-03: five wrong PINs, then the server's lockout (the sixth attempt in the hour is refused)
test('five wrong PINs then the lockout message, with a countdown that ends (T-U1.4.3-03)', async ({ page }) => {
  test.setTimeout(60_000);
  const LOCK_SECONDS = 3;
  await installApi(page, 'dark', async (route, session, attempt) => {
    if (attempt <= 5) return forwardToFakeApi(route, session); // the fake backend answers 401 for a wrong PIN
    return route.fulfill({
      status: 429,
      headers: { 'Retry-After': String(LOCK_SECONDS), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        detail: {
          code: 'RATE_LIMITED',
          message: `Too many attempts. Please try again in ${LOCK_SECONDS} seconds.`,
          retry_after_seconds: LOCK_SECONDS,
        },
      }),
    });
  });
  await page.getByRole('button', { name: 'Guest PIN' }).click();
  const status = page.locator('#status');
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await page.keyboard.type('000001');
    await expect(status).toHaveText("That PIN didn't work. Ask the family for a new one.");
  }
  await page.keyboard.type('000001');
  await expect(status).toHaveText(`Too many attempts. Try again in ${LOCK_SECONDS} seconds.`);
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeDisabled();
  // the countdown runs, and at zero the keypad is open again
  await expect(status).toHaveText(/Try again in [12] seconds?\./, { timeout: 5_000 });
  await expect(status).toHaveText('', { timeout: 10_000 });
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeEnabled();
});

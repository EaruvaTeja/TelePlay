import { test, expect, type Page, type Route } from '../fixtures/network';
import { homeApi } from '../fixtures/home';
import { SEEDED_RANDOM } from './pixel-diff';

// U1.4.4: the sign-in fault matrix (T-U1.4.4-01). Each fault gives one message (one role=alert) and
// one recovery action (typing the code again). The retry reaches home through the fake backend
// (e2e/fake-api, port 8787), so the recovery is a real successful sign-in. No external host.

const FAKE_API = 'http://127.0.0.1:8787/api';
const CODE = '12345678';
const CONNECTION_COPY = "Can't reach Hearth right now. Check your connection and try again.";
const TIMEOUT_COPY = 'Hearth is taking too long to respond. Try again in a moment.';
const UNAVAILABLE_COPY = 'Hearth is unavailable right now. Try again in a moment.';
const NO_SESSION_COPY = 'Hearth could not start a session. Please try again.';

type Fault = (route: Route, attempt: number) => Promise<void>;

// The first sign-in request gets the fault; later ones reach the fake backend.
async function openSignIn(page: Page, fault: Fault): Promise<{ sent: () => number }> {
  let sent = 0;
  let signedIn = false;
  await page.addInitScript(SEEDED_RANDOM);
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/verify-code')) {
      sent += 1;
      if (sent === 1) return fault(route, sent);
      const response = await route.fetch({ url: `${FAKE_API}${path.slice('/api'.length)}` });
      signedIn = response.status() === 200;
      return route.fulfill({ response });
    }
    if (path.endsWith('/auth/me') && !signedIn) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'Not authenticated' }) });
    }
    return homeApi(route, 'admin');
  });
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  return { sent: () => sent };
}

// One message, the keypad usable again, and the typed code is cleared.
async function expectOneMessage(page: Page, copy: string) {
  await expect(page.getByRole('alert')).toHaveText(copy);
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeEnabled();
  await expect(page.locator('.sr-only', { hasText: 'digits entered' })).toHaveText('0 of 8 digits entered');
}

// The recovery action: type the code again, which reaches home.
async function recoverToHome(page: Page) {
  await page.keyboard.type(CODE);
  await expect(page.locator('#allGrid')).toBeAttached({ timeout: 15_000 });
  await expect(page.locator('[data-hl-login]')).toHaveCount(0);
}

test('offline on submit: one connection message, then retry signs in (T-U1.4.4-01 offline)', async ({ page }) => {
  const { sent } = await openSignIn(page, (route) => route.abort('internetdisconnected'));
  await page.keyboard.type(CODE);
  await expectOneMessage(page, CONNECTION_COPY);
  await recoverToHome(page);
  expect(sent()).toBe(2);
});

test('slow network: the wait shows the busy state and no error, then sign-in completes (T-U1.4.4-01 slow)', async ({ page }) => {
  await openSignIn(page, async (route) => {
    // a 3G-like delay before the answer; the client limit is 12 s, so this must not time out
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) });
  });
  await page.keyboard.type(CODE);
  await expect(page.locator('#submit')).toHaveText('Signing in…');
  await expect(page.getByRole('alert')).toHaveCount(0);
  // the first answer is a rejected code: one message, then the recovery
  await expect(page.getByRole('alert')).toHaveText("That code didn't work. Check the latest message from the bot.", { timeout: 10_000 });
  await recoverToHome(page);
});

test('connection dropped mid-request: one connection message, then retry signs in (T-U1.4.4-01 drop)', async ({ page }) => {
  const { sent } = await openSignIn(page, (route) => route.abort('connectionreset'));
  await page.keyboard.type(CODE);
  await expectOneMessage(page, CONNECTION_COPY);
  await recoverToHome(page);
  expect(sent()).toBe(2);
});

test('server error 503: one unavailable message, then retry signs in (T-U1.4.4-01 5xx)', async ({ page }) => {
  await openSignIn(page, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'down' }) }));
  await page.keyboard.type(CODE);
  await expectOneMessage(page, UNAVAILABLE_COPY);
  await recoverToHome(page);
});

test('no answer within the client limit: one timeout message, then retry signs in (T-U1.4.4-01 timeout)', async ({ page }) => {
  test.setTimeout(60_000);
  await openSignIn(page, async (route) => {
    // hold the request past the 12 s client limit, then drop it
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    await route.abort().catch(() => undefined);
  });
  await page.keyboard.type(CODE);
  await expect(page.getByRole('alert')).toHaveText(TIMEOUT_COPY, { timeout: 25_000 });
  await expect(page.getByRole('alert')).toHaveCount(1);
  await recoverToHome(page);
});

test('malformed answer (200, not JSON): one session message, then retry signs in (T-U1.4.4-01 malformed)', async ({ page }) => {
  await openSignIn(page, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'not json at all' }));
  await page.keyboard.type(CODE);
  await expectOneMessage(page, NO_SESSION_COPY);
  await recoverToHome(page);
});

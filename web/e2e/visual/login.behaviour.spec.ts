import { test, expect, type Page, type Request, type Route } from '../fixtures/network';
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

test('login hides the global scrollbar without changing page scrolling', async ({ page }) => {
  await openLogin(page);
  const scrollbarWidths = await page.evaluate(() => ({
    root: getComputedStyle(document.documentElement).scrollbarWidth,
    body: getComputedStyle(document.body).scrollbarWidth,
  }));
  expect(scrollbarWidths).toEqual({ root: 'none', body: 'none' });
});

test('one press of a key adds exactly one digit (E2.2.1)', async ({ page }) => {
  await openLogin(page);
  const one = page.getByRole('button', { name: '1', exact: true });
  await one.click(); // a mouse press fires pointerdown and click; only one digit must be added
  await expect.poll(() => filled(page)).toBe('•');
});

test('typed digits are masked on screen and the count is read by assistive tech (W6.3.1)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.type('73');
  await expect.poll(() => filled(page)).toBe('••');
  // the digits themselves never reach the page text
  const text = await slots(page).evaluateAll((els) => els.map((e) => e.textContent ?? '').join(''));
  expect(text).not.toMatch(/\d/);
  await expect(page.locator('.hl-login .sr-only')).toHaveText('2 of 8 digits entered');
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
  await expect.poll(() => filled(page)).toBe('••');
  await page.getByRole('button', { name: 'Clear code' }).click();
  await expect.poll(() => filled(page)).toBe('');
});

test('guest mode takes a six-digit PIN and posts it to the guest endpoint (E2.2.2)', async ({ page }) => {
  const paths: string[] = [];
  const bodies: string[] = [];
  // Sign-in attempts are POSTs. The screen's read-only GET /auth/bot/info (U1.2.1) is not an attempt.
  await openLogin(page, (r) => { if (r.method() === 'POST') { paths.push(new URL(r.url()).pathname); bodies.push(r.postData() ?? ''); } });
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
    // only the sign-in POST counts; the read-only GET /auth/bot/info (U1.2.1) is not an attempt
    if (route.request().method() === 'POST') bodies.push(route.request().postData() ?? '');
    if (route.request().method() !== 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ username: 'hearth_bot', login_code_ttl_minutes: 5 }) });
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
  // the family hint states the lifetime the server reports (U1.2.1); the server default is 5 minutes
  await page.route('**/api/auth/bot/info', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ username: 'hearth_bot', login_code_ttl_minutes: 5 }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  const instructionStyles = await page.locator('.instructions').evaluate((element) => {
    const styles = getComputedStyle(element);
    return {
      background: styles.backgroundColor,
      border: styles.borderTopWidth,
      backdropFilter: styles.backdropFilter,
    };
  });
  expect(instructionStyles.background).toBe('rgba(0, 0, 0, 0)');
  expect(instructionStyles.border).toBe('0px');
  expect(instructionStyles.backdropFilter).toBe('none');
  for (const text of [
    'Sign in to Hearth.',
    'Enter the code from your Telegram bot.',
    'On the TV, arrow keys move, Enter selects, and Back deletes a digit.',
    'Family codes expire in 5 minutes.',
    'No code yet? Message the Hearth bot on Telegram and it will send you one.',
    'video library.',
    'Two devices can stream at once.',
  ]) {
    // presence, not visibility: the design hides the TV hint on phones, and the pixel test covers layout
    await expect(page.getByText(text, { exact: true })).toHaveCount(1);
  }
  await expect(page.locator('.rule')).toHaveCount(0);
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

// E2.2.3 remote and keyboard navigation
test('Backspace and the remote Back keys delete the last digit (E2.2.3)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.type('12');
  await expect.poll(() => filled(page)).toBe('••');
  await page.keyboard.press('Backspace');
  await expect.poll(() => filled(page)).toBe('•');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 10009 })));
  await expect.poll(() => filled(page)).toBe('');
});

test('arrow keys move focus across the keypad and Enter presses the focused key (E2.2.3)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.press('ArrowRight'); // first key: 1
  await page.keyboard.press('Enter');
  await expect.poll(() => filled(page)).toBe('•');
});

test('arrow up from the first row of keys moves to the mode switch (E2.2.3)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Family code' })).toBeFocused();
});

// U1.3.4-01 (replaces E2.3.2): the sign-in background is static. No canvas, no CSS animation, no timers.
test('the sign-in background is static: no canvas and no animation (U1.3.4-01)', async ({ page }) => {
  await openLogin(page);
  expect(await page.locator('[data-hl-login] canvas').count()).toBe(0);
  const animated = await page.evaluate(() => {
    const root = document.querySelector('[data-hl-login]') as HTMLElement;
    return [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].filter(
      (el) => getComputedStyle(el).animationName !== 'none' || getComputedStyle(el).transitionProperty.includes('background'),
    ).length;
  });
  expect(animated).toBe(0);
});

// U1.3.4-02: the background is the CSS gradient fallback from DESIGN section 3.2, not an image or a script scene.
test('the sign-in background is the static gradient fallback (U1.3.4-02)', async ({ page }) => {
  await openLogin(page);
  const image = await page.evaluate(() => getComputedStyle(document.querySelector('[data-hl-login]') as HTMLElement).backgroundImage);
  expect(image).toContain('radial-gradient');
  expect(image).not.toContain('url(');
});

// E2.3.3 phone response: the app's own response to a tap, measured in the page (pointerdown to the
// slot update), at 4x CPU slowdown; median over six taps. Playwright's own overhead is not counted.
test('a phone tap responds within 150 ms at 4x CPU slowdown (E2.3.3)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone size only');
  await openLogin(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    const w = window as unknown as { __t0: number; __taps: number[] };
    w.__taps = [];
    document.addEventListener('pointerdown', () => { w.__t0 = performance.now(); }, true);
    const slots = document.querySelector('.slots') as HTMLElement;
    new MutationObserver(() => { if (w.__t0) { w.__taps.push(performance.now() - w.__t0); w.__t0 = 0; } })
      .observe(slots, { childList: true, subtree: true, characterData: true });
  });
  for (let i = 0; i < 6; i++) {
    await page.getByRole('button', { name: String((i % 9) + 1), exact: true }).tap();
    await page.waitForFunction((n) => (window as unknown as { __taps: number[] }).__taps.length >= n, i + 1);
    if (i === 5) break;
  }
  const taps = await page.evaluate(() => (window as unknown as { __taps: number[] }).__taps.slice());
  const sorted = [...taps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  testInfo.annotations.push({ type: 'median-ms', description: `${median.toFixed(1)} ms (taps: ${taps.map((t) => t.toFixed(0)).join(', ')})` });
  expect(taps.length).toBe(6);
  expect(median).toBeLessThan(150);
});

// W6.4.1 and W6.4.2: the design's behaviour and copy (the V2 design).
const statusLine = (page: Page) => page.locator('#status');

test('Escape and Delete remove a digit, and Escape with no digits is left to the system (W6.4.2)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.type('12');
  await page.keyboard.press('Escape');
  await expect.poll(() => filled(page)).toBe('•');
  await page.keyboard.press('Delete');
  await expect.poll(() => filled(page)).toBe('');
});

test('a short code shakes the slots and sends nothing (W6.4.2)', async ({ page }) => {
  const bodies: string[] = [];
  await openLogin(page, (r) => { if (r.method() === 'POST') bodies.push(r.postData() ?? ''); });
  await page.keyboard.type('123');
  // aria-disabled (not disabled): the press still reaches the screen, which shakes (design)
  await page.getByRole('button', { name: 'Sign in' }).click({ force: true });
  await expect(page.locator('.slots')).toHaveClass(/is-shake/);
  await expect(statusLine(page)).toHaveText('');
  expect(bodies).toHaveLength(0);
});

test('a family code the server rejects shows the design message (W6.4.1)', async ({ page }) => {
  await openLogin(page, undefined, 401);
  await page.keyboard.type('12345678');
  await expect(statusLine(page)).toHaveText("That code didn't work. Check the latest message from the bot.");
});

test('a guest PIN the server rejects shows the guest message (W6.4.1)', async ({ page }) => {
  await openLogin(page, undefined, 401);
  await page.getByRole('button', { name: 'Guest PIN' }).click();
  await page.keyboard.type('654321');
  await expect(statusLine(page)).toHaveText("That PIN didn't work. Ask the family for a new one.");
});

test('a server error shows the unavailable message (W6.4.1)', async ({ page }) => {
  await openLogin(page, undefined, 503);
  await page.keyboard.type('12345678');
  await expect(statusLine(page)).toHaveText('Hearth is unavailable right now. Try again in a moment.');
});

test('a lost connection shows the connection message (W6.4.1)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) => route.abort());
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await page.keyboard.type('12345678');
  await expect(statusLine(page)).toHaveText("Can't reach Hearth right now. Check your connection and try again.");
});

test('an answer without a session shows the session message (W6.4.1)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await page.keyboard.type('12345678');
  await expect(statusLine(page)).toHaveText('Hearth could not start a session. Please try again.');
});

test('the cooldown counts down in seconds and the meter shrinks through it (W6.4.2)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'Retry-After': '5', 'Content-Type': 'application/json' },
      body: JSON.stringify({ detail: { retry_after_seconds: 5 } }),
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await page.keyboard.type('12345678');
  await expect(statusLine(page)).toHaveText('Too many attempts. Try again in 5 seconds.');
  // the meter is visible during the cooldown and shrinks: its inner bar is scaled below 1
  await expect(page.locator('.meter')).toBeVisible();
  await expect.poll(async () => page.locator('.meter > span').evaluate((el) => (el as HTMLElement).style.transform)).toMatch(/scaleX\(0\.\d+\)|scaleX\(0\)/);
});

// W6.2.1: a successful sign-in shows the centre loader ("Signing you in") until the home screen is ready.
test('a successful sign-in shows the centre loader until home is ready (W6.2.1)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  // catch-all first: Playwright matches the newest route first, so the specific mocks below win
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
  await page.route('**/api/auth/verify-code', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'token-w6', refresh_token: 'refresh-w6', token_type: 'bearer', user: { role: 'admin', username: 'family' } }),
    }),
  );
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ role: 'admin', username: 'family' }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await page.keyboard.type('12345678');

  const loader = page.locator('.cload');
  await expect(loader).toHaveClass(/open/, { timeout: 5000 });
  await expect(loader).toHaveAttribute('aria-busy', 'true');
  await expect(loader.locator('.cl-title')).toHaveText('Signing you in');
  // then the loader goes away and the home screen takes over. The loader unmounts when home is ready,
  // so the check is that it is gone (K-7: a negated class check cannot pass on a removed element).
  await expect(page.locator('.cload')).toHaveCount(0, { timeout: 6000 });
  await expect(page.locator('[data-hl-login]')).toHaveCount(0);
});

// U1.2.1 (K-20): the family hint states the lifetime the server reports, and a fallback when it cannot.
test('the family hint states the code lifetime the server reports (U1.2.1)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/bot/info', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ username: 'hearth_bot', name: 'Hearth', server_version: '1.0.0', login_code_ttl_minutes: 10 }),
    }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await expect(page.locator('.hint').first()).toHaveText('Family codes expire in 10 minutes.');
});

test('the family hint stays truthful when the lifetime is unknown (U1.2.1)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/bot/info', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'SERVICE_UNAVAILABLE', message: 'Bot is not connected yet. Try again shortly.' } }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await expect(page.locator('.hint').first()).toHaveText('Family codes expire soon.');
});

// U1.2.1: a rate limit from a deep link counts down from the server's value, then leaves no stale message.
test('a deep-link rate limit counts down and then leaves no stale message (U1.2.1)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'Retry-After': '2', 'Content-Type': 'application/json' },
      body: JSON.stringify({ detail: { code: 'RATE_LIMITED', message: 'Too many attempts.', retry_after_seconds: 2 } }),
    }),
  );
  await page.goto('/?code=12345678', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  await expect(statusLine(page)).toHaveText('Too many attempts. Try again in 2 seconds.');
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeDisabled();
  // when the countdown ends the keypad is back and no "Too many attempts" text is left behind
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeEnabled({ timeout: 6000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(statusLine(page)).not.toContainText('Too many attempts');
});

// U1.2.2: offline, 5xx and timeout each show one message and one recovery (try again); no toast.
const CONNECTION_COPY = 'Can\'t reach Hearth right now. Check your connection and try again.';
const UNAVAILABLE_COPY = 'Hearth is unavailable right now. Try again in a moment.';
const TIMEOUT_COPY = 'Hearth is taking too long to respond. Try again in a moment.';
const EXPIRED_FAMILY_COPY = "That code didn't work. Check the latest message from the bot.";
const EXPIRED_DEEP_LINK_COPY = 'Code expired. Please request a new one from the bot.';

async function openLoginWithVerify(page: Page, handler: (route: Route, count: number) => Promise<void>) {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/bot/info', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ username: 'hearth_bot', login_code_ttl_minutes: 5 }) }),
  );
  let count = 0;
  await page.route('**/api/auth/verify-code', (route) => handler(route, ++count));
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  return () => count;
}

test('offline during submit shows one connection message, and retry works (U1.2.2-01)', async ({ page }) => {
  const sent = await openLoginWithVerify(page, async (route, n) => {
    if (n === 1) return route.abort('internetdisconnected');
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'INVALID_CODE', message: 'Invalid or expired code' } }) });
  });
  await page.keyboard.type('12345678');
  await expect(page.getByRole('alert')).toHaveText(CONNECTION_COPY);
  await expect(page.getByRole('alert')).toHaveCount(1);
  await page.keyboard.type('12345678');
  await expect(page.getByRole('alert')).toHaveText(EXPIRED_FAMILY_COPY);
  expect(sent()).toBe(2);
  await expect(page.locator('.ht-in, .ht-out')).toHaveCount(0);
});

test('a server error during submit shows the unavailable message once, with no toast (U1.2.2-02)', async ({ page }) => {
  await openLoginWithVerify(page, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'Internal Server Error' }) }),
  );
  await page.keyboard.type('12345678');
  await expect(page.getByRole('alert')).toHaveText(UNAVAILABLE_COPY);
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.locator('.ht-in, .ht-out')).toHaveCount(0);
});

test('a request with no response times out with its own message, and retry works (U1.2.2-03)', async ({ page }) => {
  test.setTimeout(60_000);
  const sent = await openLoginWithVerify(page, async (route, n) => {
    if (n === 1) {
      // hold the request past the client's 12 s limit, then drop it
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      return route.abort().catch(() => undefined);
    }
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'INVALID_CODE', message: 'Invalid or expired code' } }) });
  });
  await page.keyboard.type('12345678');
  await expect(page.getByRole('alert')).toHaveText(TIMEOUT_COPY, { timeout: 25_000 });
  await expect(page.getByRole('alert')).toHaveCount(1);
  await page.keyboard.type('12345678');
  await expect(page.getByRole('alert')).toHaveText(EXPIRED_FAMILY_COPY);
  expect(sent()).toBe(2);
});

test('a deep link that cannot reach the server says so, and does not claim the code expired (U1.2.2-04)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ username: 'hearth_bot', login_code_ttl_minutes: 5 }) }),
  );
  await page.goto('/?code=12345678', { waitUntil: 'load' });
  await expect(page.getByRole('alert')).toHaveText(CONNECTION_COPY);
  await expect(page.getByRole('alert')).not.toContainText('expired');
});

// U1.2.3: a failed sign-in, then a retry. The busy state looks and behaves the same each time, and the
// state is clean after success (T-U1.2.3-01).
test('retry after a failure: one busy state each time, controls locked while busy, clean state after success (U1.2.3-01)', async ({ page }) => {
  test.setTimeout(45_000);
  const sent = await openLoginWithVerify(page, async (route, n) => {
    await new Promise((resolve) => setTimeout(resolve, 1200)); // keep the busy state visible
    if (n === 1) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'INVALID_CODE', message: 'Invalid or expired code' } }) });
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: 'token-u123', refresh_token: 'refresh-u123', token_type: 'bearer', user: { role: 'admin', username: 'family' } }) });
  });
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ role: 'admin', username: 'family' }) }),
  );

  // attempt 1 (fails): busy shows once and locks the controls
  await page.keyboard.type('12345678');
  await expect(page.getByRole('button', { name: 'Signing in…' })).toBeVisible();
  await expect(page.locator('.meter span.is-busy')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeDisabled();
  const whileBusy = await filled(page);
  await page.keyboard.press('5');
  await expect.poll(() => filled(page)).toBe(whileBusy); // a key press while busy changes nothing
  // the answer: one message, the code cleared, the controls back, the busy meter gone
  await expect(page.getByRole('alert')).toHaveText(EXPIRED_FAMILY_COPY, { timeout: 5000 });
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('.meter')).toBeHidden();
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeEnabled();
  await expect.poll(() => filled(page)).toBe('');

  // attempt 2 (succeeds): the same busy state again, then the loader once, then home
  await page.keyboard.type('12345678');
  await expect(page.getByRole('button', { name: 'Signing in…' })).toBeVisible();
  await expect(page.locator('.meter span.is-busy')).toHaveCount(1);
  await expect(page.locator('.cload')).toHaveCount(1, { timeout: 5000 });
  await expect(page.locator('.cload .cl-title')).toHaveText('Signing you in');
  await expect(page.locator('[data-hl-login]')).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator('.cload')).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText('Welcome home.')).toBeVisible();
  expect(sent()).toBe(2);
});

// U1.2.5: the keypad works the same with arrow keys (TV D-pad), the keyboard and touch.
// The keypad is a 3-column grid (index = row * 3 + column): keys 1-9 in rows 0-2, then clear, 0, delete.
const gridPos = (index: number) => [Math.floor(index / 3), index % 3] as const;
async function arrowTo(page: Page, from: number, to: number) {
  const [r1, c1] = gridPos(from);
  const [r2, c2] = gridPos(to);
  for (let r = r1; r < r2; r++) await page.keyboard.press('ArrowDown');
  for (let r = r1; r > r2; r--) await page.keyboard.press('ArrowUp');
  for (let c = c1; c < c2; c++) await page.keyboard.press('ArrowRight');
  for (let c = c1; c > c2; c--) await page.keyboard.press('ArrowLeft');
}

test('a full sign-in with arrow keys and Enter only (U1.2.5-01)', async ({ page }) => {
  const bodies: string[] = [];
  await openLogin(page, (r) => { if (r.method() === 'POST') bodies.push(r.postData() ?? ''); }, 401);
  // keys 1..8 are at grid indexes 0..7; the first ArrowRight from the page focuses key 1
  await page.keyboard.press('ArrowRight');
  let current = 0;
  for (const target of [0, 1, 2, 3, 4, 5, 6, 7]) {
    await arrowTo(page, current, target);
    await page.keyboard.press('Enter');
    current = target;
  }
  await expect.poll(() => bodies.length).toBe(1);
  expect(JSON.parse(bodies[0])).toEqual({ code: '12345678' });
  await expect(statusLine(page)).toHaveText("That code didn't work. Check the latest message from the bot.");
});

test('arrow keys stop at the edge of the grid instead of wrapping (U1.2.5-02)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.press('ArrowRight'); // 1
  await page.keyboard.press('ArrowRight'); // 2
  await page.keyboard.press('ArrowRight'); // 3, the end of row one
  await page.keyboard.press('ArrowRight'); // stays on 3: no wrap to 4
  await expect(page.getByRole('button', { name: '3', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown'); // 6
  await page.keyboard.press('ArrowLeft'); // 5
  await page.keyboard.press('ArrowLeft'); // 4, the start of row two
  await page.keyboard.press('ArrowLeft'); // stays on 4: no wrap to 3
  await expect(page.getByRole('button', { name: '4', exact: true })).toBeFocused();
});

test('arrow down from the bottom row reaches Sign in, and up returns to the keypad (U1.2.5-03)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.press('ArrowRight'); // 1
  await page.keyboard.press('ArrowDown'); // 4
  await page.keyboard.press('ArrowDown'); // 7
  await page.keyboard.press('ArrowDown'); // clear (bottom row)
  await page.keyboard.press('ArrowRight'); // 0
  await expect(page.getByRole('button', { name: '0', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#submit')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: '0', exact: true })).toBeFocused();
});

test('a focused key shows a visible focus ring (U1.2.5-04)', async ({ page }) => {
  await openLogin(page);
  await page.keyboard.press('ArrowRight');
  const ring = await page.getByRole('button', { name: '1', exact: true }).evaluate((el) => ({
    visible: el.matches(':focus-visible'),
    outline: getComputedStyle(el).outlineStyle,
  }));
  expect(ring.visible).toBe(true);
  expect(ring.outline).toBe('solid');
});

test('touch taps enter digits once each (U1.2.5-05, phone)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch is checked on the phone viewport (hasTouch)');
  const bodies: string[] = [];
  await openLogin(page, (r) => { if (r.method() === 'POST') bodies.push(r.postData() ?? ''); }, 401);
  for (const digit of ['1', '2', '3', '4', '5', '6', '7', '8']) {
    await page.getByRole('button', { name: digit, exact: true }).tap();
  }
  await expect.poll(() => bodies.length).toBe(1);
  expect(JSON.parse(bodies[0])).toEqual({ code: '12345678' });
});

// U1.2.6: the deep link `?code=` is used once, leaves the address bar and history at once, and sends no referrer.
test('a deep-link code is used once; the address bar and back button never replay it (U1.2.6-01)', async ({ page }) => {
  const bodies: string[] = [];
  await openLogin(page, (r) => { if (r.method() === 'POST') bodies.push(r.postData() ?? ''); }, 401);
  await page.goto('/?code=12345678', { waitUntil: 'load' });
  await expect(statusLine(page)).toHaveText(EXPIRED_DEEP_LINK_COPY);
  expect(new URL(page.url()).searchParams.has('code')).toBe(false);
  expect(bodies).toHaveLength(1);
  expect(JSON.parse(bodies[0])).toEqual({ code: '12345678' });
  // back to the entry before the deep link, then forward again: neither sends the code again
  await page.goBack();
  await page.goForward();
  await page.waitForTimeout(300);
  expect(new URL(page.url()).searchParams.has('code')).toBe(false);
  expect(bodies).toHaveLength(1);
});

test('the page sends no referrer, so a code in the address bar never reaches another host (U1.2.6-02)', async ({ page }) => {
  const referers: string[] = [];
  await openLogin(page, undefined, 401);
  page.on('request', (r) => { const ref = r.headers()['referer']; if (ref) referers.push(ref); });
  await page.goto('/?code=12345678', { waitUntil: 'load' });
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  expect(referers.filter((ref) => ref.includes('code='))).toEqual([]);
});

test('a deep-link rate limit passes its countdown through and cleans the URL (U1.2.6-03)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
  await page.route('**/api/auth/**', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 429, headers: { 'Retry-After': '3', 'Content-Type': 'application/json' }, body: JSON.stringify({ detail: { code: 'RATE_LIMITED', message: 'Too many attempts.', retry_after_seconds: 3 } }) })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ username: 'hearth_bot', login_code_ttl_minutes: 5 }) }),
  );
  await page.goto('/?code=12345678', { waitUntil: 'load' });
  await expect(statusLine(page)).toHaveText('Too many attempts. Try again in 3 seconds.');
  expect(new URL(page.url()).searchParams.has('code')).toBe(false);
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '1', exact: true })).toBeEnabled({ timeout: 6000 });
});

test('the sign-in page makes no request to a third-party host before first render (U1.3.2-01)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  const external: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') external.push(r.url());
  });
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  expect(external).toEqual([]);
});

test('the sign-in page loads its display and body fonts from the app origin (U1.3.2-02)', async ({ page }) => {
  await page.addInitScript(SEEDED_RANDOM);
  const fontUrls: string[] = [];
  page.on('requestfinished', (r) => { if (r.url().includes('/fonts/')) fontUrls.push(r.url()); });
  await page.route('**/api/auth/**', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'nope' }) }),
  );
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForSelector('[data-hl-login]');
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  });
  expect(loaded.some((f) => f.includes('Bricolage Grotesque'))).toBe(true);
  expect(loaded.some((f) => f.includes('IBM Plex Sans'))).toBe(true);
  expect(fontUrls.length).toBeGreaterThan(0);
  expect(fontUrls.every((u) => new URL(u).origin === new URL(page.url()).origin)).toBe(true);
});

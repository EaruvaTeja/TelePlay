import { test as base, expect } from '@playwright/test';

// U5.1 (TEST_PLAN section 3): no test may reach an external host. Every request whose host is
// not localhost or 127.0.0.1 is aborted, so tests never depend on Google Fonts, the live VPS or
// any other site. Per-test page.route handlers still take priority over this context-wide rule.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export const test = base.extend<{ blockExternalNetwork: void }>({
  blockExternalNetwork: [
    async ({ context }, use) => {
      await context.route(
        (url) => !LOCAL_HOSTS.has(new URL(url).hostname),
        (route) => route.abort('blockedbyclient'),
      );
      await use();
    },
    { auto: true },
  ],
});

export { expect };

import { defineConfig } from '@playwright/test';

// U5.1 harness. Test IDs and layers: docs/v2/TEST_PLAN.md. E1.3.1 origin: visual test harness. Screens are compared at three viewports (plan section 2).
// Optional: a local Chromium binary (set PLAYWRIGHT_CHROMIUM_EXECUTABLE). CI installs the
// Playwright browser with `npx playwright install chromium` and leaves this unset.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;

export default defineConfig({
  // The app is served from the built output, so the visual tests see what Cloudflare serves.
  webServer: [
    {
      // always build first, so the tests never run against a stale build; never reuse a server
      command: 'npm run build && npx vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // fake backend (U5.1): serves contract fixtures; the suite never calls the live VPS
      command: 'node e2e/fake-api/server.mjs',
      url: 'http://127.0.0.1:8787/health',
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
    launchOptions: { executablePath, args: ['--no-sandbox'] },
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    { name: 'tv', use: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 } },
    { name: 'laptop', use: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  ],
});

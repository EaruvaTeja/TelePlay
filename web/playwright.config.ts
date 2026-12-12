import { defineConfig } from '@playwright/test';

// E1.3.1: visual test harness. Screens are compared at three viewports (plan section 2).
// Optional: a local Chromium binary (set PLAYWRIGHT_CHROMIUM_EXECUTABLE). CI installs the
// Playwright browser with `npx playwright install chromium` and leaves this unset.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;

export default defineConfig({
  // The app is served from the built output, so the visual tests see what Cloudflare serves.
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  testDir: './e2e/visual',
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

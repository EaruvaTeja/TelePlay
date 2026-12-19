import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

// E1.3.2: renders a design HTML file for comparison with the React screen.
// The design is opened straight from the repo (design/), in the same browser and viewport
// as the app. Two settings make the render repeatable:
// - reduced motion, so the designs draw their still frame (the canvas does not run);
// - Google Fonts are blocked, so the render does not depend on the network.

const here = path.dirname(fileURLToPath(import.meta.url));
export const DESIGN_DIR = path.resolve(here, '../fixtures/reference');

export const DESIGNS = {
  login: 'hearth-login-v2.html',
  home: 'hearth-home-v2.html',
  player: 'hearth-player.html', // added by E4.2.1; the helper works without it
} as const;

export async function renderDesign(page: Page, name: keyof typeof DESIGNS): Promise<void> {
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const file = path.join(DESIGN_DIR, DESIGNS[name]);
  await page.goto(`file://${file}`, { waitUntil: 'load' });
}

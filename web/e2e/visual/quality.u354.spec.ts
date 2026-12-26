import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../fixtures/network';
import { homeApi, FIXTURE_FILES } from '../fixtures/home';

// U3.5.4.1 (O-52, agent decision: hide): Auto and Original used the same stored file, so the Quality
// control is removed. The other settings sections stay.

const APP = 'http://localhost:4173';
const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'media', 'samples', 'h264_aac.mp4');

test('the settings panel has no Quality control (T-U3.5.4.1-E2E-01)', async ({ page }, info) => {
  test.skip(info.project.name !== 'laptop', 'laptop only');
  test.skip(!fs.existsSync(SOURCE), 'run web/e2e/media/make-samples.sh first');
  await page.addInitScript(() => { localStorage.setItem('access_token', 'T'); localStorage.removeItem('hearth_player_prefs'); });
  await page.route(/^https:\/\/fonts\./, (r) => r.abort());
  await page.route('**/api/**', (r) => homeApi(r, 'admin', { library: FIXTURE_FILES }));
  await page.route('**/api/playback/start', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ expires_in: 43200, heartbeat_seconds: 20, stream_url: '/api/stream/3?t=Q_TOKEN' }) }));
  await page.route('**/api/stream/3?**', (r) => r.fulfill({ status: 200, contentType: 'video/mp4', body: fs.readFileSync(SOURCE) }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${APP}/`, { waitUntil: 'load' });
  await expect(page.locator('.card').first()).toBeVisible();
  await page.getByRole('button', { name: /^Play .* Mountain Road /ui }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Quality' })).toHaveCount(0);
  await expect(page.getByText('Quality', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('radiogroup', { name: 'Subtitles' })).toHaveCount(1);
});

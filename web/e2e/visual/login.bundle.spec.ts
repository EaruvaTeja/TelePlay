// U1.3.7: the sign-in page loads only what sign-in needs. The entry chunk is what a visitor downloads
// before the sign-in screen can run. Static checks on the production build (dist/), run by the webServer.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(here, '../../dist');
const LOGIN_JS_GZIP_BUDGET = 130_000; // bytes; DESIGN and TEST_PLAN section 7: <= 130 kB gzip

function entryScript(): { file: string; source: string } {
  const html = readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const match = html.match(/<script[^>]+type="module"[^>]+src="\/([^"]+\.js)"/);
  expect(match, 'the built index.html names a module entry script').not.toBeNull();
  const file = match![1];
  return { file, source: readFileSync(path.join(DIST, file), 'utf8') };
}

test('the sign-in entry script is at most 130 kB gzip (U1.3.7-01)', () => {
  const { source } = entryScript();
  const gzip = gzipSync(source).length;
  expect(gzip, `gzip bytes of the entry script`).toBeLessThanOrEqual(LOGIN_JS_GZIP_BUDGET);
});

test('the sign-in entry script holds no library or player code (U1.3.7-02)', () => {
  const { source } = entryScript();
  // Literal strings that exist only in the library screen and the player. Minification keeps string literals.
  expect(source).not.toContain('Sort order');
  expect(source).not.toContain('Brightness controls');
});

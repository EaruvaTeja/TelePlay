// U2.1.1: home background assets exist, stay within the weight budget (DESIGN.md section 5), and the
// CSS references only files that ship. Reads files only (no design files). Run by `npm test`.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(here, '..');
const CSS = resolve(WEB, 'src', 'components', 'home', 'homeBackground.css');
const PUBLIC = resolve(WEB, 'public');
const BUDGET_BYTES = 150 * 1024; // DESIGN.md section 5: under 150 KB per image

const problems = [];
const css = readFileSync(CSS, 'utf8');
const refs = [...new Set([...css.matchAll(/url\("(\/bg\/[^"]+)"\)/g)].map((m) => m[1]))];

if (refs.length === 0) problems.push('homeBackground.css references no /bg/ images');
for (const ref of refs) {
  const file = resolve(PUBLIC, ref.slice(1));
  if (!existsSync(file)) {
    problems.push(`missing ${ref}`);
    continue;
  }
  const size = statSync(file).size;
  if (size > BUDGET_BYTES) problems.push(`${ref} is ${(size / 1024).toFixed(1)} KB, over the 150 KB budget`);
}
// Every size used in CSS must come in both formats, so an old browser can still pick WebP.
for (const base of new Set(refs.map((r) => r.replace(/\.(avif|webp)$/, '')))) {
  for (const ext of ['avif', 'webp']) {
    if (!refs.includes(`${base}.${ext}`)) problems.push(`${base} has no .${ext} variant in CSS`);
  }
}
if (!css.includes('var(--bg-light-fallback)')) problems.push('no CSS fallback gradient under the image');

if (problems.length) {
  console.error('Home background check failed:');
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`Home background check passed: ${refs.length} image files, all under budget, with a CSS fallback.`);

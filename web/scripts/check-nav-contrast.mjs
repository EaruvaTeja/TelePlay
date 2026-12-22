// U2.1.3 (DESIGN.md section 6.3): navbar colour contrast.
// Reads the --nav-* values from src/styles/tokens.css (first = light, second = dark)
// and checks each text colour against the background it sits on. Fails below WCAG AA (4.5:1).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '..', 'src', 'styles', 'tokens.css'), 'utf8');

function values(name) {
  const re = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`, 'g');
  const found = [...css.matchAll(re)].map((m) => m[1]);
  if (found.length !== 2) throw new Error(`--${name} must be declared once per theme (found ${found.length})`);
  return { light: found[0], dark: found[1] };
}

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Backgrounds from DESIGN.md section 6.3 (light: pale centre and white; dark: black and deep navy).
const checks = [
  { token: 'nav-text', theme: 'light', bg: '#f5f9fe', min: 4.5 },
  { token: 'nav-muted', theme: 'light', bg: '#f5f9fe', min: 4.5 },
  { token: 'nav-accent', theme: 'light', bg: '#ffffff', min: 4.5 },
  { token: 'nav-text', theme: 'dark', bg: '#000000', min: 4.5 },
  { token: 'nav-muted', theme: 'dark', bg: '#030b14', min: 4.5 },
  { token: 'nav-accent', theme: 'dark', bg: '#000000', min: 4.5 },
  // Footer (DESIGN section 7, solid paper-2 surface): muted text on the footer background.
  { token: 'nav-muted', theme: 'light', bg: '#e9f1fc', min: 4.5 },
  { token: 'nav-muted', theme: 'dark', bg: '#0c1421', min: 4.5 },
  // Header (DESIGN section 6, solid paper-2 surface, owner 22-12-2026): text and accent on the header background.
  { token: 'nav-text', theme: 'light', bg: '#e9f1fc', min: 4.5 },
  { token: 'nav-accent', theme: 'light', bg: '#e9f1fc', min: 4.5 },
  { token: 'nav-text', theme: 'dark', bg: '#0c1421', min: 4.5 },
  { token: 'nav-accent', theme: 'dark', bg: '#0c1421', min: 4.5 },
  // Cards (DESIGN section 8): title and meta on the card surface, checked against the surface colour
  // (light: white at 72 % over the palest blue; dark: the deepest surface colour, rgba(7,26,48,.60) over black).
  { token: 'nav-text', theme: 'light', bg: '#ffffff', min: 4.5 },
  { token: 'nav-muted', theme: 'light', bg: '#ffffff', min: 4.5 },
  { token: 'nav-text', theme: 'dark', bg: '#071a30', min: 4.5 },
  { token: 'nav-muted', theme: 'dark', bg: '#071a30', min: 4.5 },
];

let failed = 0;
for (const c of checks) {
  const fg = values(c.token)[c.theme];
  const r = ratio(fg, c.bg);
  const ok = r >= c.min;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${c.theme} --${c.token} ${fg} on ${c.bg}: ${r.toFixed(2)}:1 (min ${c.min})`);
}
if (failed) {
  console.error(`Navbar contrast check failed: ${failed} pair(s) below 4.5:1.`);
  process.exit(1);
}
console.log(`Navbar contrast check passed: ${checks.length} pairs.`);

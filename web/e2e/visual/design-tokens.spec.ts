import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// E1 verification (runs in the Node test runner, so it reads files directly):
// 1. the Cobalt tokens in index.css equal the design files, value for value;
// 2. every CSS variable the app reads is defined.

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '../../..');
const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8');

// name -> value for every "--name: value;" in one block of CSS text.
function declarations(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim());
  return out;
}
// The body (between braces) of the first block that begins with `selector`.
function blockBody(text: string, selector: string): string {
  const start = text.indexOf(selector);
  if (start < 0) throw new Error(`selector not found: ${selector}`);
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error(`unclosed block: ${selector}`);
}

const designHome = read('design/hearth-home-v5.html');
const designLogin = read('design/hearth-login-v10_2_1.html');
const css = read('web/src/index.css');

test('E1.1.1: every light token in the home design matches index.css exactly', () => {
  // The first ":root {" in index.css is the Cobalt light block (E1.1.1 is inserted first).
  const cssLight = declarations(blockBody(css, ':root {'));
  expect(cssLight.get('--color-paper')).toBeDefined();
  const designLight = declarations(blockBody(designHome, ':root {'));
  const problems = [...designLight].flatMap(([name, value]) => {
    if (!cssLight.has(name)) return [`missing: ${name}`];
    if (cssLight.get(name) !== value) return [`differs: ${name} css=${cssLight.get(name)} design=${value}`];
    return [];
  });
  expect(problems).toEqual([]);
});

test('E1.1.1: every token the login design uses is defined in index.css', () => {
  const cssLight = declarations(blockBody(css, ':root {'));
  const loginLight = declarations(blockBody(designLogin, ':root {'));
  const missing = [...loginLight.keys()].filter((n) => !cssLight.has(n));
  expect(missing).toEqual([]);
});

test('E1.1.2: every dark token in the home design matches index.css (blob tokens excluded)', () => {
  const cssDark = declarations(blockBody(css, '[data-theme="dark"] {'));
  const designDark = declarations(blockBody(designHome, ':root[data-theme="dark"] {'));
  const problems = [...designDark].flatMap(([name, value]) => {
    if (name.startsWith('--bg-blob')) return []; // decided in E3.5.2
    if (cssDark.get(name) !== value) return [`${name} css=${cssDark.get(name)} design=${value}`];
    return [];
  });
  expect(problems).toEqual([]);
});

test('E1.1.3: no variable used by index.css or the app shell is undefined', () => {
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set<string>();
  for (const rel of ['web/src/index.css', 'web/src/App.tsx', 'web/src/main.tsx']) {
    for (const m of read(rel).matchAll(/var\((--[a-z0-9-]+)/g)) used.add(m[1]);
  }
  expect([...used].filter((v) => !defined.has(v))).toEqual([]);
});

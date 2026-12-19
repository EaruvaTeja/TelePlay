// W5.1.1: the home screen's colour tokens equal design/hearth-home-v2.html, value for value.
// Runs in the Node test runner (like design-tokens.spec.ts) because it reads both files as text.
// Browser-computed colours are checked in the home visual suite (W5.7.1).
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '../../..');
const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8');

// Layout, font stacks and non-colour tokens are not part of the colour palette (see FRONTEND_DESIGN_TOKENS.md section 1).
const NON_COLOUR = /^--(radius|display|body|mono|gap|pad|top-h|color-scheme)/;

/** Body of the first rule whose selector is `selector` (whitespace-insensitive), e.g. ".hb-home". */
function blockBody(text: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const m = new RegExp(`(^|[}\\s])${escaped}\\s*\\{`, 'm').exec(text);
  if (!m) throw new Error(`selector not found: ${selector}`);
  const open = m.index + m[0].length - 1;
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

function declarations(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim());
  return out;
}

const design = read('web/e2e/fixtures/reference/hearth-home-v2.html');
const css = read('web/src/index.css');

test.describe('W5.1.1 canonical home tokens', () => {
  const designLight = declarations(blockBody(design, ":root"));
  const designDark = declarations(blockBody(design, ':root[data-theme="dark"]'));
  const cssLight = declarations(blockBody(css, ".hb-home"));
  const cssDark = declarations(blockBody(css, ':root[data-theme="dark"] .hb-home'));

  test("reads the design's light and dark colour tokens", () => {
    expect(designLight.size).toBeGreaterThan(20);
    expect(designDark.size).toBeGreaterThan(20);
  });

  test("light: every design colour token equals the .hb-home value in index.css", () => {
    const problems = [...designLight]
      .filter(([name]) => !NON_COLOUR.test(name))
      .flatMap(([name, value]) =>
        cssLight.get(name) === value ? [] : [`${name}: css=${cssLight.get(name) ?? "missing"} design=${value}`],
      );
    expect(problems).toEqual([]);
  });

  test("dark: every design colour token equals the dark .hb-home value in index.css", () => {
    const problems = [...designDark]
      .filter(([name]) => !NON_COLOUR.test(name))
      .flatMap(([name, value]) =>
        cssDark.get(name) === value ? [] : [`${name}: css=${cssDark.get(name) ?? "missing"} design=${value}`],
      );
    expect(problems).toEqual([]);
  });

  test("app colour names are aliases to the design tokens at the home root", () => {
    const aliases: Record<string, string> = {
      "--color-paper": "--paper",
      "--color-paper-2": "--paper-2",
      "--color-paper-3": "--paper-3",
      "--color-ink": "--ink",
      "--color-ink-2": "--ink-2",
      "--color-muted": "--muted",
      "--color-rule": "--rule",
      "--color-rule-2": "--rule-2",
      "--color-accent": "--accent",
      "--color-accent-deep": "--accent-deep",
      "--color-accent-wash": "--accent-wash",
      "--color-accent-ink": "--accent-ink",
      "--color-focus": "--focus",
      "--color-warn": "--warn",
      "--color-warn-wash": "--warn-wash",
      "--color-error": "--error",
      "--shadow-card": "--shadow",
    };
    const problems = Object.entries(aliases).flatMap(([app, design]) =>
      cssLight.get(app) === `var(${design})` ? [] : [`${app}: ${cssLight.get(app) ?? "missing"}`],
    );
    expect(problems).toEqual([]);
  });
});

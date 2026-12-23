import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// U1.3.3: sign-in colours come from the shared token file (DESIGN.md section 15), not from login.css.
// Static checks on the source files: no browser needed.
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:oklch|oklab|lch|lab|hsla?|hwb|rgba?|color)\(/gi;

test('login.css holds no colour literals; colours come from the shared tokens (U1.3.3-01)', () => {
  const css = read('../../src/components/login/login.css');
  expect(withoutComments(css).match(COLOUR_LITERAL) ?? []).toEqual([]);
});

// O-42: each sign-in token has one definition per sign-in theme (light default, dark variant), in the shared token file.
test('each sign-in colour token is defined once per sign-in theme, in the shared token file (U1.3.3-02)', () => {
  const body = withoutComments(read('../../src/styles/tokens.css'));
  for (const name of ['--color-ink', '--color-accent', '--color-accent-edge', '--color-key-edge', '--shadow-key']) {
    expect((body.match(new RegExp(`${name}:`, 'g')) ?? []).length, name).toBe(2);
  }
});

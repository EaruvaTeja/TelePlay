// U2.1.6b: home design tokens are defined once, in styles/tokens.css.
// Reads CSS source only (no design files). Fails if a rule scoped to .hb-home declares a custom
// property anywhere else, so the duplicates removed in U2.1.6a cannot come back.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const TOKEN_FILE = resolve(__dirname, 'tokens.css');

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return cssFiles(p);
    return name.endsWith('.css') ? [p] : [];
  });
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
}

// Top-level and nested rules: [selector, body] for every block that opens with a prelude.
function rules(text: string): Array<{ selector: string; body: string; inMedia: boolean }> {
  const out: Array<{ selector: string; body: string; inMedia: boolean }> = [];
  const stack: Array<{ prelude: string; start: number }> = [];
  let preludeStart = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') {
      stack.push({ prelude: text.slice(preludeStart, i).replace(/\s+/g, ' ').trim(), start: i });
      preludeStart = i + 1;
    } else if (ch === '}') {
      const open = stack.pop();
      if (open) {
        out.push({
          selector: open.prelude,
          body: text.slice(open.start + 1, i),
          inMedia: stack.some((s) => s.prelude.startsWith('@media')),
        });
      }
      preludeStart = i + 1;
    } else if (ch === ';') {
      preludeStart = i + 1;
    }
  }
  return out;
}

const DECL = /(^|[;{\s])(--[\w-]+)\s*:/g;
// The only selectors that define design tokens. Component-local variables (e.g. .hb-home .bg) are not tokens.
const TOKEN_SCOPES = new Set(['.hb-home', ':root[data-theme="dark"] .hb-home']);

describe('home design tokens (U2.1.6b)', () => {
  it('are declared only in styles/tokens.css', () => {
    const offenders: string[] = [];
    for (const file of cssFiles(SRC)) {
      if (resolve(file) === TOKEN_FILE) continue;
      const text = stripComments(readFileSync(file, 'utf8'));
      for (const rule of rules(text)) {
        if (!TOKEN_SCOPES.has(rule.selector)) continue;
        const names = [...rule.body.matchAll(DECL)].map((m) => m[2]);
        for (const name of names) offenders.push(`${relative(SRC, file)}: ${rule.selector} declares ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('are declared once per scope in styles/tokens.css', () => {
    const text = stripComments(readFileSync(TOKEN_FILE, 'utf8'));
    const seen = new Map<string, number>();
    for (const rule of rules(text)) {
      if (!TOKEN_SCOPES.has(rule.selector) || rule.inMedia) continue;
      for (const m of rule.body.matchAll(DECL)) {
        const key = `${rule.selector} ${m[2]}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
    }
    const repeated = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
    expect(repeated).toEqual([]);
  });
});

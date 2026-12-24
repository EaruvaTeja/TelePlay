// U2.1.6b: home design tokens are defined once, in src/styles/tokens.css.
// Reads CSS source only (no design files). Run by `npm test`.
// Fails if a token scope (.hb-home, or its dark variant) declares a custom property in any other
// stylesheet, or repeats a name inside one scope. Component-local variables (e.g. .hb-home .bg)
// are not tokens and are not checked.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, '..', 'src');
const TOKEN_FILE = resolve(SRC, 'styles', 'tokens.css');
const TOKEN_SCOPES = new Set(['.hb-home', ':root[data-theme="dark"] .hb-home']);
const DECL = /(^|[;{\s])(--[\w-]+)\s*:/g;

function cssFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return cssFiles(p);
    return name.endsWith('.css') ? [p] : [];
  });
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
}

// Every {...} block as { selector, body, inMedia }.
function rules(text) {
  const out = [];
  const stack = [];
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

const files = cssFiles(SRC);
const problems = [];
let tokenNames = 0;
const seenInScope = new Set(); // scope + name, across every block of the token file (media overrides excluded)

for (const file of files) {
  const text = stripComments(readFileSync(file, 'utf8'));
  const isTokenFile = resolve(file) === TOKEN_FILE;
  for (const rule of rules(text)) {
    if (!TOKEN_SCOPES.has(rule.selector)) continue;
    const names = [...rule.body.matchAll(DECL)].map((m) => m[2]);
    if (isTokenFile) {
      tokenNames += names.length;
      if (!rule.inMedia) {
        for (const n of names) {
          const key = `${rule.selector} ${n}`;
          if (seenInScope.has(key)) problems.push(`${relative(SRC, file)}: ${rule.selector} repeats ${n}`);
          seenInScope.add(key);
        }
      }
    } else {
      for (const n of names) {
        problems.push(`${relative(SRC, file)}: ${rule.selector} declares ${n} (move it to styles/tokens.css)`);
      }
    }
  }
}

// Sanity: the check must see the real token file, or a pass would prove nothing.
if (!files.includes(TOKEN_FILE)) problems.push('styles/tokens.css was not found');
if (tokenNames < 50) problems.push(`expected at least 50 home token declarations in styles/tokens.css, found ${tokenNames}`);

if (problems.length) {
  console.error('Home token check failed:');
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`Home token check passed: ${tokenNames} declarations in styles/tokens.css, none repeated or declared elsewhere.`);

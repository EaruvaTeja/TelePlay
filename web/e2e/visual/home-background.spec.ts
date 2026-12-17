// W5.3.1: the home background matches design/hearth-home-v2.html `.bg`: three drifting fields,
// a dot grid, grain, per-theme colours, and reduced motion stops it.
// Runs in the Node test runner because it reads the stylesheet as text (vitest does not process CSS here).
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '../../..');
const css = readFileSync(path.join(REPO, 'web/src/components/home/home.css'), 'utf8');
const design = readFileSync(path.join(REPO, 'design/hearth-home-v2.html'), 'utf8');

test.describe('W5.3.1 ambient background', () => {
  test('three float fields with the design durations and keyframes', () => {
    expect(css).toMatch(/\.hb-home \.bg i:nth-child\(1\)\s*\{[^}]*animation:\s*hb-bg-float-a 34s/);
    expect(css).toMatch(/\.hb-home \.bg i:nth-child\(2\)\s*\{[^}]*animation:\s*hb-bg-float-b 42s/);
    expect(css).toMatch(/\.hb-home \.bg i:nth-child\(3\)\s*\{[^}]*animation:\s*hb-bg-float-c 50s/);
    for (const k of ['a', 'b', 'c']) expect(css).toMatch(new RegExp(`@keyframes hb-bg-float-${k}\\s*\\{`));
  });

  test('field colours and grain match the design, light and dark', () => {
    const light = /\.hb-home \.bg\s*\{([^}]*)\}/.exec(css)![1];
    const dark = /:root\[data-theme="dark"\] \.hb-home \.bg\s*\{([^}]*)\}/.exec(css)![1];
    expect(light).toMatch(/--bg-a:\s*rgba\(54,\s*130,\s*255,\s*\.26\)/);
    expect(light).toMatch(/--bg-grain:\s*\.05/);
    expect(dark).toMatch(/--bg-a:\s*rgba\(70,\s*140,\s*255,\s*\.24\)/);
    expect(dark).toMatch(/--bg-grain:\s*\.07/);
    // Same values as the design file's .bg rules.
    expect(design).toMatch(/--bg-a:rgba\(54,130,255,\.26\)/);
    expect(design).toMatch(/--bg-a:rgba\(70,140,255,\.24\)/);
  });

  test('dot grid and grain layers exist', () => {
    expect(css).toMatch(/\.hb-home \.bg:before\s*\{/);
    expect(css).toMatch(/\.hb-home \.bg:after\s*\{/);
  });

  test('reduced motion stops the fields', () => {
    // The design's rule: every animation in .hb-home runs once at 0.01ms, so the fields stop.
    expect(css).toMatch(/@media \(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.hb-home \*[\s\S]*?animation-iteration-count:\s*1!important/);
  });

  test('the old blob tokens and span rules are gone', () => {
    expect(css).not.toMatch(/--bg-blob/);
    expect(css).not.toMatch(/\.hb-home \.bg span/);
  });
});

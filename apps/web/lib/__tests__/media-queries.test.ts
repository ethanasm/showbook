/**
 * Static guard: every width breakpoint in the web app is a width-class
 * edge (see lib/breakpoints.ts). Scans CSS files, plus width queries
 * written inside .ts/.tsx strings (inline <style> blocks, `sizes`), and
 * bans `window.innerWidth` outside the two viewport-clamping components.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const WEB_ROOT = path.resolve(__dirname, '..', '..');
const SKIP_DIRS = new Set([
  'node_modules',
  '.next',
  'coverage',
  'test-results',
  'playwright-report',
  'certificates',
  'public',
  '__tests__',
]);
const ALLOWED = new Set([599, 600, 899, 900, 1199, 1200]);
const INNER_WIDTH_ALLOWED = new Set(['ContextMenu.tsx', 'Tooltip.tsx']);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const files = walk(WEB_ROOT);
const rel = (f: string) => path.relative(WEB_ROOT, f);

// `(min-width: 600px)` / `(max-width:1199px)`; the parentheses exclude
// plain declarations like `max-width: 640px;`.
const MEDIA_WIDTH = /\(\s*(?:min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/g;
// Range syntax: `(width >= 600px)`, `(600px <= width < 900px)`.
const RANGE_WIDTH = /\([^()]*\bwidth\b[^()]*\)/g;

function strayWidths(source: string): number[] {
  const found: number[] = [];
  for (const m of source.matchAll(MEDIA_WIDTH)) found.push(Number(m[1]));
  for (const m of source.matchAll(RANGE_WIDTH)) {
    if (/-width/.test(m[0])) continue;
    for (const n of m[0].matchAll(/(\d+(?:\.\d+)?)px/g)) found.push(Number(n[1]));
  }
  return found.filter((n) => !ALLOWED.has(n));
}

describe('width breakpoints', () => {
  it('uses only width-class edges in CSS and inline queries', () => {
    const offenders: string[] = [];
    for (const f of files) {
      if (!/\.(css|tsx?)$/.test(f)) continue;
      const bad = strayWidths(readFileSync(f, 'utf8'));
      if (bad.length) offenders.push(`${rel(f)}: ${[...new Set(bad)].join(', ')}`);
    }
    assert.deepEqual(offenders, [], `stray width breakpoints:\n${offenders.join('\n')}`);
  });

  it('reads window.innerWidth only in ContextMenu and Tooltip', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const r = rel(f);
      if (!/\.tsx?$/.test(f)) continue;
      if (!r.startsWith('app/') && !r.startsWith('components/')) continue;
      if (INNER_WIDTH_ALLOWED.has(path.basename(f))) continue;
      if (/window\.innerWidth/.test(readFileSync(f, 'utf8'))) offenders.push(r);
    }
    assert.deepEqual(offenders, [], `window.innerWidth outside allow-list:\n${offenders.join('\n')}`);
  });

  it('scans a non-trivial number of CSS files', () => {
    assert.ok(files.filter((f) => f.endsWith('.css')).length >= 10);
  });
});

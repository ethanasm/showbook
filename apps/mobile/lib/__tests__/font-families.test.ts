/**
 * Regression guard: every `fontFamily: '<literal>'` in app/ and components/
 * (and the type ramp) must be a family registered in lib/fonts.ts. An
 * unregistered name silently falls back to the system font on device.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { TYPE_RAMP } from '../theme-utils';

const ROOT = resolve(__dirname, '..', '..');

function registeredFamilies(): Set<string> {
  const src = readFileSync(join(ROOT, 'lib', 'fonts.ts'), 'utf8');
  const body = src.slice(src.indexOf('Font.loadAsync({'));
  const names = new Set<string>();
  for (const m of body.matchAll(/^\s*(?:'([^']+)'|([A-Za-z_]+)):\s*Figtree_/gm)) {
    names.add(m[1] ?? m[2]);
  }
  return names;
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
}

describe('font families', () => {
  const registered = registeredFamilies();

  it('lib/fonts.ts registers the expected names', () => {
    assert.ok(registered.has('Figtree 800'));
    assert.ok(registered.has('Fraunces'));
    assert.ok(registered.has('Geist Sans 600'));
    assert.ok(registered.has('Geist Mono'));
  });

  it('every fontFamily literal in app/ and components/ is registered', () => {
    const files: string[] = [];
    walk(join(ROOT, 'app'), files);
    walk(join(ROOT, 'components'), files);
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/fontFamily:\s*'([^']+)'/g)) {
        if (!registered.has(m[1])) bad.push(`${f}: ${m[1]}`);
      }
    }
    assert.deepEqual(bad, []);
  });

  it('every TYPE_RAMP family is registered', () => {
    for (const [k, v] of Object.entries(TYPE_RAMP)) {
      assert.ok(registered.has(v.fontFamily), `${k}: ${v.fontFamily}`);
    }
  });
});

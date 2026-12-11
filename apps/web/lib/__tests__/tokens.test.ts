import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { KIND_TINTS } from '@showbook/shared';
import { contrastRatio } from '../contrast';

const css = readFileSync(
  path.join(__dirname, '..', '..', 'app', 'globals.css'),
  'utf8',
);

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block not found`);
  const end = css.indexOf('\n}', start);
  const body = css.slice(start, end);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

const themes = {
  dark: block(':root'),
  light: block('[data-theme="light"]'),
};

type Theme = keyof typeof themes;

/**
 * A token's value as the theme sees it: light inherits anything it does not
 * redeclare from :root, and `var(--x)` references are followed.
 */
function token(theme: Theme, name: string): string {
  const scope = theme === 'light' ? { ...themes.dark, ...themes.light } : themes.dark;
  let value = scope[name];
  assert.ok(value, `${theme} ${name} not declared`);
  for (let m = /^var\((--[\w-]+)\)$/.exec(value); m; m = /^var\((--[\w-]+)\)$/.exec(value)) {
    value = scope[m[1]];
    assert.ok(value, `${theme} ${name}: ${m[1]} not declared`);
  }
  return value;
}

const KINDS = ['concert', 'comedy', 'theatre', 'festival', 'sports', 'film', 'unknown'];

for (const [name, t] of Object.entries(themes)) {
  describe(`${name} theme contrast`, () => {
    it('ink on bg is at least 7:1', () => {
      assert.ok(contrastRatio(t['--ink'], t['--bg']) >= 7);
    });
    it('muted clears 4.5:1 on bg and surface', () => {
      assert.ok(contrastRatio(t['--muted'], t['--bg']) >= 4.5);
      assert.ok(contrastRatio(t['--muted'], t['--surface']) >= 4.5);
    });
    it('accent-text on accent is at least 4.5:1', () => {
      assert.ok(contrastRatio(t['--accent-text'], t['--accent']) >= 4.5);
    });
    it('accent-strong on bg is at least 4.5:1', () => {
      assert.ok(contrastRatio(t['--accent-strong'], t['--bg']) >= 4.5);
    });
    it('positive on surface is at least 4.5:1', () => {
      assert.ok(contrastRatio(t['--positive'], t['--surface']) >= 4.5);
    });
    it('danger on bg is at least 4.5:1', () => {
      assert.ok(contrastRatio(t['--danger'], t['--bg']) >= 4.5);
    });
    it('focus ring clears 3:1 on bg and surface', () => {
      const ring = token(name as Theme, '--focus-ring');
      assert.ok(contrastRatio(ring, t['--bg']) >= 3, `focus ring on bg: ${contrastRatio(ring, t['--bg'])}`);
      assert.ok(contrastRatio(ring, t['--surface']) >= 3, `focus ring on surface: ${contrastRatio(ring, t['--surface'])}`);
    });
    // Toggle (.dbk-sw): the off knob is --muted on a --surface3 track, the
    // on knob is --bg on a --positive track. Both need 3:1 (a control part).
    it('toggle knob clears 3:1 on its track, off and on', () => {
      assert.ok(contrastRatio(t['--muted'], t['--surface3']) >= 3);
      assert.ok(contrastRatio(t['--bg'], t['--positive']) >= 3);
    });
    it('scrim is a fixed dark wash, not derived from ink', () => {
      const scrim = token(name as Theme, '--scrim');
      assert.match(scrim, /^rgba\(10,\s*11,\s*14,\s*\.?\d+\)$/);
    });
    for (const k of KINDS) {
      it(`kind ${k} ink on tint is at least 4.5:1`, () => {
        const ink = t[`--kind-${k}-ink`];
        const tint = t[`--kind-${k}-tint`];
        assert.ok(ink && tint, `missing ${k} tokens`);
        assert.ok(contrastRatio(ink, tint) >= 4.5);
      });
    }
  });
}

describe('exact token values', () => {
  it('light', () => {
    assert.equal(themes.light['--bg'], '#FFFFFF');
    assert.equal(themes.light['--surface'], '#F6F7F9');
    assert.equal(themes.light['--ink'], '#14151A');
    assert.equal(themes.light['--accent'], '#FFD166');
  });
  it('dark', () => {
    assert.equal(themes.dark['--bg'], '#121318');
    assert.equal(themes.dark['--surface'], '#1B1D24');
    assert.equal(themes.dark['--ink'], '#F3F4F7');
    assert.equal(themes.dark['--accent'], '#FFD166');
  });
  it('type and shape', () => {
    assert.equal(themes.dark['--fs-page'], '32px');
    assert.equal(themes.dark['--fs-display'], 'clamp(36px, 5vw, 56px)');
    assert.equal(themes.dark['--r-xl'], '28px');
    assert.equal(themes.dark['--r-pill'], '999px');
    assert.equal(themes.dark['--content-max'], '1120px');
  });
});

describe('KIND_TINTS', () => {
  it('matches the CSS tokens for every shared kind', () => {
    for (const [kind, v] of Object.entries(KIND_TINTS)) {
      for (const theme of ['light', 'dark'] as const) {
        const t = themes[theme];
        assert.equal(v[theme].tint.toLowerCase(), t[`--kind-${kind}-tint`].toLowerCase());
        assert.equal(v[theme].ink.toLowerCase(), t[`--kind-${kind}-ink`].toLowerCase());
      }
    }
  });
});

describe('contrastRatio', () => {
  it('is 21 for black on white and symmetric', () => {
    assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF')), 21);
    assert.equal(contrastRatio('#FFFFFF', '#000000'), contrastRatio('#000000', '#FFFFFF'));
  });
  it('is 1 for identical colours', () => {
    assert.equal(contrastRatio('#123456', '#123456'), 1);
  });
  it('accepts 3-digit hex', () => {
    assert.equal(contrastRatio('#fff', '#000'), contrastRatio('#FFFFFF', '#000000'));
  });
  it('rejects non-hex input', () => {
    assert.throws(() => contrastRatio('rgba(0,0,0,.5)', '#fff'));
  });
});

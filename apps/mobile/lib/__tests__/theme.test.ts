/**
 * Unit tests for theme token utilities.
 *
 * Imports from theme-utils.ts (no RN/Expo deps) — runs clean in Node.js.
 * Provider/hook wiring will be tested in Task 6 when screens exist;
 * react-test-renderer is intentionally not introduced in M1.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  FLOAT_SHADOW,
  getKindColor,
  DARK_COLORS,
  LIGHT_COLORS,
  SPACING,
  RADII,
  TYPE_RAMP,
  kindTint,
  kindInk,
  ACCENT_STRONG_NOT_FOR_TEXT,
} from '../theme-utils.js';
import { compositeOver, contrastRatio } from '../contrast.js';
import { KIND_TINTS } from '@showbook/shared';

// ---------------------------------------------------------------------------
// 1. Kind color values — design spec validation (dark mode)
// ---------------------------------------------------------------------------

describe('dark mode kind colors', () => {
  it('concert dark = #3A86FF', () => {
    assert.equal(getKindColor('concert', 'dark'), '#3A86FF');
  });

  it('theatre dark = #E63946', () => {
    assert.equal(getKindColor('theatre', 'dark'), '#E63946');
  });

  it('comedy dark = #9D4EDD', () => {
    assert.equal(getKindColor('comedy', 'dark'), '#9D4EDD');
  });

  it('festival dark = #2A9D8F', () => {
    assert.equal(getKindColor('festival', 'dark'), '#2A9D8F');
  });
});

// ---------------------------------------------------------------------------
// 2. Kind color values — light mode
// ---------------------------------------------------------------------------

describe('light mode kind colors', () => {
  it('concert light = #2E6FD9', () => {
    assert.equal(getKindColor('concert', 'light'), '#2E6FD9');
  });

  it('theatre light = #D42F3A', () => {
    assert.equal(getKindColor('theatre', 'light'), '#D42F3A');
  });

  it('comedy light = #8340C4', () => {
    assert.equal(getKindColor('comedy', 'light'), '#8340C4');
  });

  it('festival light = #238577', () => {
    assert.equal(getKindColor('festival', 'light'), '#238577');
  });
});

// ---------------------------------------------------------------------------
// 3. mode switching — dark ≠ light for all kinds
// ---------------------------------------------------------------------------

describe('getKindColor mode switching', () => {
  const kinds = ['concert', 'theatre', 'comedy', 'festival'] as const;

  for (const kind of kinds) {
    it(`${kind}: dark ≠ light, both valid hex`, () => {
      const dark = getKindColor(kind, 'dark');
      const light = getKindColor(kind, 'light');
      assert.notEqual(dark, light);
      assert.match(dark, /^#[0-9A-Fa-f]{6}$/);
      assert.match(light, /^#[0-9A-Fa-f]{6}$/);
    });
  }
});

// ---------------------------------------------------------------------------
// 3b. Unknown / unmapped kinds fall back instead of throwing
// ---------------------------------------------------------------------------

describe('getKindColor fallback for unmapped kinds', () => {
  // The Discoverable map feed plumbs `kind` straight from the DB enum, so a
  // value this bundle doesn't know about (a legacy `sports` row, a future
  // server-first kind) must degrade to the neutral `unknown` swatch rather
  // than throw — otherwise the Map tab hard-crashes when that row renders.
  for (const kind of ['sports', 'opera', '', 'totally-unknown']) {
    it(`"${kind}" falls back to the unknown swatch (dark)`, () => {
      assert.equal(getKindColor(kind, 'dark'), getKindColor('unknown', 'dark'));
    });
    it(`"${kind}" falls back to the unknown swatch (light)`, () => {
      assert.equal(
        getKindColor(kind, 'light'),
        getKindColor('unknown', 'light'),
      );
    });
  }

  it('does not throw on an unmapped kind', () => {
    assert.doesNotThrow(() => getKindColor('sports', 'dark'));
  });
});

// ---------------------------------------------------------------------------
// 4. Color token spot-checks — bg and accent per spec
// ---------------------------------------------------------------------------

describe('accentStrong (gold text)', () => {
  it('exact hex per mode', () => {
    assert.equal(LIGHT_COLORS.accentStrong, '#8A6A00');
    assert.equal(DARK_COLORS.accentStrong, '#FFD166');
  });
});

describe('dark color tokens (Datebook section 2.1)', () => {
  it('bg, surface, ink, accent', () => {
    assert.equal(DARK_COLORS.bg, '#121318');
    assert.equal(DARK_COLORS.surface, '#1B1D24');
    assert.equal(DARK_COLORS.ink, '#F3F4F7');
    assert.equal(DARK_COLORS.accent, '#FFD166');
  });

  it('new tokens and remaining table rows', () => {
    assert.equal(DARK_COLORS.surfaceRaised, '#23252D');
    assert.equal(DARK_COLORS.surfaceHover, '#2B2E37');
    assert.equal(DARK_COLORS.float, '#262830');
    assert.equal(DARK_COLORS.positive, '#7DDBA3');
    assert.equal(DARK_COLORS.danger, '#FFA4AA');
    assert.equal(DARK_COLORS.accentText, '#1A1408');
    assert.equal(DARK_COLORS.muted, '#A3A8B5');
    assert.equal(DARK_COLORS.faint, '#6B7180');
    assert.equal(DARK_COLORS.rule, '#2B2E37');
    assert.equal(DARK_COLORS.ruleStrong, '#343741');
  });
});

describe('light color tokens (Datebook section 2.1)', () => {
  it('bg, surface, ink, accent', () => {
    assert.equal(LIGHT_COLORS.bg, '#FFFFFF');
    assert.equal(LIGHT_COLORS.surface, '#F6F7F9');
    assert.equal(LIGHT_COLORS.ink, '#14151A');
    assert.equal(LIGHT_COLORS.accent, '#FFD166');
  });

  it('new tokens and remaining table rows', () => {
    assert.equal(LIGHT_COLORS.surfaceRaised, '#F1F2F5');
    assert.equal(LIGHT_COLORS.surfaceHover, '#E6E8EC');
    assert.equal(LIGHT_COLORS.float, '#FFFFFF');
    assert.equal(LIGHT_COLORS.positive, '#17694A');
    assert.equal(LIGHT_COLORS.danger, '#A61F2A');
    assert.equal(LIGHT_COLORS.accentText, '#1A1408');
    assert.equal(LIGHT_COLORS.muted, '#5E6370');
    assert.equal(LIGHT_COLORS.faint, '#9299A6');
    assert.equal(LIGHT_COLORS.rule, '#E6E8EC');
    assert.equal(LIGHT_COLORS.ruleStrong, '#DDE0E6');
  });

  it('no longer uses #E5A800 as a fill', () => {
    assert.notEqual(LIGHT_COLORS.accent.toUpperCase(), '#E5A800');
    assert.ok(!LIGHT_COLORS.accentFaded.includes('229,168,0'));
  });
});

// ---------------------------------------------------------------------------
// 4b. Kind tint / ink (section 2.1 second table)
// ---------------------------------------------------------------------------

describe('kindTint / kindInk', () => {
  it('concert in both modes', () => {
    assert.equal(kindTint('concert', 'light'), '#E3EEFF');
    assert.equal(kindInk('concert', 'light'), '#1D4FA8');
    assert.equal(kindTint('concert', 'dark'), '#1A2A47');
    assert.equal(kindInk('concert', 'dark'), '#8FB8FF');
  });

  it('every kind row', () => {
    assert.equal(kindTint('comedy', 'light'), '#EFE4FC');
    assert.equal(kindInk('comedy', 'dark'), '#CFA6F7');
    assert.equal(kindTint('theatre', 'dark'), '#45201F');
    assert.equal(kindInk('theatre', 'light'), '#A61F2A');
    assert.equal(kindTint('festival', 'light'), '#DDF4EF');
    assert.equal(kindInk('festival', 'dark'), '#6FD6C6');
    assert.equal(kindTint('sports', 'light'), '#FFEBDD');
    assert.equal(kindInk('sports', 'dark'), '#FFB98A');
  });

  it('film and unknown share the neutral row; unmapped kinds fall back to it', () => {
    for (const k of ['film', 'unknown', 'opera']) {
      assert.equal(kindTint(k, 'light'), '#EEF0F3');
      assert.equal(kindInk(k, 'light'), '#5E6370');
      assert.equal(kindTint(k, 'dark'), '#262830');
      assert.equal(kindInk(k, 'dark'), '#A3A8B5');
    }
  });
});

// ---------------------------------------------------------------------------
// 4c. Contrast thresholds (same as web Task 1.1)
// ---------------------------------------------------------------------------

describe('contrast', () => {
  for (const [name, c, mode] of [
    ['light', LIGHT_COLORS, 'light'],
    ['dark', DARK_COLORS, 'dark'],
  ] as const) {
    describe(name, () => {
      it('ink on bg >= 7', () => {
        assert.ok(contrastRatio(c.ink, c.bg) >= 7);
      });
      it('muted on bg and surface >= 4.5', () => {
        assert.ok(contrastRatio(c.muted, c.bg) >= 4.5);
        assert.ok(contrastRatio(c.muted, c.surface) >= 4.5);
      });
      it('accentText on accent >= 4.5', () => {
        assert.ok(contrastRatio(c.accentText, c.accent) >= 4.5);
      });
      it('accentStrong on bg and surface >= 4.5', () => {
        assert.ok(contrastRatio(c.accentStrong, c.bg) >= 4.5);
        assert.ok(contrastRatio(c.accentStrong, c.surface) >= 4.5);
      });
      it('accentStrong on surfaceRaised >= 4.5 (Toast / Banner info action)', () => {
        const r = contrastRatio(c.accentStrong, c.surfaceRaised);
        assert.ok(r >= 4.5, `accentStrong on surfaceRaised = ${r.toFixed(2)}`);
      });
      it('positive on surface >= 4.5', () => {
        assert.ok(contrastRatio(c.positive, c.surface) >= 4.5);
      });
      it('danger on bg >= 4.5', () => {
        assert.ok(contrastRatio(c.danger, c.bg) >= 4.5);
      });
      for (const kind of ['concert', 'comedy', 'theatre', 'festival', 'sports', 'film', 'unknown']) {
        it(`${kind} ink on tint >= 4.5`, () => {
          assert.ok(contrastRatio(kindInk(kind, mode), kindTint(kind, mode)) >= 4.5);
        });
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 4d. Gold text (accentStrong) on every background it could sit on
// ---------------------------------------------------------------------------

const TEXT_SURFACES = ['bg', 'surface', 'surfaceRaised', 'surfaceHover', 'float'] as const;
const TINTED_KINDS = ['concert', 'comedy', 'theatre', 'festival', 'sports', 'film', 'unknown'];

/** accentStrong's contrast on every surface, gold wash and kind tint, keyed as in ACCENT_STRONG_NOT_FOR_TEXT. */
function accentStrongPairs(c: typeof LIGHT_COLORS | typeof DARK_COLORS, mode: 'light' | 'dark') {
  const pairs: Record<string, number> = {};
  for (const s of TEXT_SURFACES) {
    pairs[s] = contrastRatio(c.accentStrong, c[s]);
    pairs[`accentFaded/${s}`] = contrastRatio(c.accentStrong, compositeOver(c.accentFaded, c[s]));
  }
  for (const k of TINTED_KINDS) pairs[`kindTint/${k}`] = contrastRatio(c.accentStrong, kindTint(k, mode));
  return pairs;
}

describe('accentStrong on every background (gold text)', () => {
  it('light: the pairs under 4.5 are exactly ACCENT_STRONG_NOT_FOR_TEXT', (t) => {
    const pairs = accentStrongPairs(LIGHT_COLORS, 'light');
    const failing = Object.entries(pairs)
      .filter(([, r]) => r < 4.5)
      .map(([k, r]) => `${k} ${r.toFixed(2)}`);
    const report = failing.join(', ');
    // Reported in the test output so the never-for-text pairs are visible.
    t.diagnostic(`light accentStrong under 4.5 (never for text): ${report}`);
    assert.deepEqual(
      failing.map((f) => f.split(' ')[0]).sort(),
      Object.keys(ACCENT_STRONG_NOT_FOR_TEXT).sort(),
      `under 4.5: ${report}`,
    );
  });

  it('light: each listed ratio is the measured one, and under 4.5', () => {
    const pairs = accentStrongPairs(LIGHT_COLORS, 'light');
    for (const [key, recorded] of Object.entries(ACCENT_STRONG_NOT_FOR_TEXT)) {
      assert.ok(pairs[key] < 4.5, `${key} = ${pairs[key].toFixed(2)}`);
      assert.equal(Math.round(pairs[key] * 100) / 100, recorded, key);
    }
  });

  it('dark: every pair clears 4.5 (the list is light-only)', () => {
    const pairs = accentStrongPairs(DARK_COLORS, 'dark');
    const failing = Object.entries(pairs).filter(([, r]) => r < 4.5);
    assert.deepEqual(failing, []);
  });

  it('the surfaces gold text is meant for still clear 4.5 in both themes', () => {
    for (const [c, mode] of [
      [LIGHT_COLORS, 'light'],
      [DARK_COLORS, 'dark'],
    ] as const) {
      const pairs = accentStrongPairs(c, mode);
      for (const key of ['bg', 'surface', 'surfaceRaised', 'float', 'accentFaded/bg', 'accentFaded/surface']) {
        assert.ok(pairs[key] >= 4.5, `${mode} ${key} = ${pairs[key].toFixed(2)}`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4e. Kind tints match packages/shared (the web reads KIND_TINTS)
// ---------------------------------------------------------------------------

describe('kind tints: mobile matches @showbook/shared KIND_TINTS', () => {
  for (const [kind, row] of Object.entries(KIND_TINTS)) {
    it(kind, () => {
      for (const mode of ['light', 'dark'] as const) {
        assert.equal(kindTint(kind, mode), row[mode].tint, `${kind} ${mode} tint`);
        assert.equal(kindInk(kind, mode), row[mode].ink, `${kind} ${mode} ink`);
      }
    });
  }

  it('covers every shared kind (mobile adds only the legacy sports row)', () => {
    assert.deepEqual(
      Object.keys(KIND_TINTS).sort(),
      ['comedy', 'concert', 'festival', 'film', 'theatre', 'unknown'],
    );
  });
});

// ---------------------------------------------------------------------------
// 5. Type ramp — presence and key values
// ---------------------------------------------------------------------------

describe('type ramp', () => {
  it('heroTitle: 36/40 Figtree 800', () => {
    assert.equal(TYPE_RAMP.heroTitle.fontSize, 36);
    assert.equal(TYPE_RAMP.heroTitle.lineHeight, 40);
    assert.equal(TYPE_RAMP.heroTitle.fontFamily, 'Figtree 800');
  });

  it('screenTitle: 28/32 Figtree 800', () => {
    assert.equal(TYPE_RAMP.screenTitle.fontSize, 28);
    assert.equal(TYPE_RAMP.screenTitle.lineHeight, 32);
    assert.equal(TYPE_RAMP.screenTitle.fontFamily, 'Figtree 800');
  });

  it('figure-carrying entries use tabular numerals', () => {
    for (const k of ['body', 'bodySmall', 'caption', 'stat'] as const) {
      assert.deepEqual(TYPE_RAMP[k].fontVariant, ['tabular-nums'], k);
    }
  });

  it('weight lives in the family name: no fontWeight on any ramp entry', () => {
    for (const [k, v] of Object.entries(TYPE_RAMP)) {
      assert.equal('fontWeight' in v, false, `${k} sets fontWeight`);
    }
  });

  it('body: 15pt 400, lineHeight 23', () => {
    assert.equal(TYPE_RAMP.body.fontSize, 15);
    assert.equal(TYPE_RAMP.body.lineHeight, 23);
  });

  it('caption: 11.5pt, uppercase, letterSpacing 0.9', () => {
    assert.equal(TYPE_RAMP.caption.fontSize, 11.5);
    assert.equal(TYPE_RAMP.caption.textTransform, 'uppercase');
    assert.equal(TYPE_RAMP.caption.letterSpacing, 0.9);
  });

  it('headliner: 22pt Figtree 800', () => {
    assert.equal(TYPE_RAMP.headliner.fontSize, 22);
    assert.equal(TYPE_RAMP.headliner.fontFamily, 'Figtree 800');
  });

  it('stat: 28pt Figtree 700, lineHeight 31', () => {
    assert.equal(TYPE_RAMP.stat.fontSize, 28);
    assert.equal(TYPE_RAMP.stat.lineHeight, 31);
  });
});

// ---------------------------------------------------------------------------
// 6. Spacing + radii
// ---------------------------------------------------------------------------

describe('spacing scale', () => {
  it('has 13 entries', () => {
    assert.equal(SPACING.length, 13);
  });

  it('starts at 0 and ends at 64', () => {
    assert.equal(SPACING[0], 0);
    assert.equal(SPACING[12], 64);
  });

  it('includes standard 8pt baseline', () => {
    assert.ok(SPACING.includes(8));
  });
});

describe('radii', () => {
  it('matches section 2.3', () => {
    assert.deepEqual(RADII, { none: 0, xs: 10, sm: 14, md: 18, lg: 24, xl: 28, pill: 999 });
  });
});

describe('FLOAT_SHADOW', () => {
  it('is the single Datebook floating shadow: 0 8 24 at 14% ink', () => {
    assert.equal(FLOAT_SHADOW.shadowColor, '#14151A');
    assert.deepEqual(FLOAT_SHADOW.shadowOffset, { width: 0, height: 8 });
    assert.equal(FLOAT_SHADOW.shadowOpacity, 0.14);
    assert.equal(FLOAT_SHADOW.shadowRadius, 24);
  });
});

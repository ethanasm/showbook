/**
 * Unit tests for `lib/toast-colors` — the contrast-fixed feedback
 * variant resolver shared by Toast and Banner. Regression coverage
 * for the user-reported "error toast bleeds through the page" bug.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bannerVariantColors, feedbackVariantColors } from '../toast-colors';
import { DARK_COLORS, LIGHT_COLORS } from '../theme-utils';
import { contrastRatio } from '../contrast';

describe('feedbackVariantColors', () => {
  for (const [name, palette] of [
    ['light', LIGHT_COLORS],
    ['dark', DARK_COLORS],
  ] as const) {
    describe(`${name} mode`, () => {
      it('error returns solid danger background with readable text', () => {
        const out = feedbackVariantColors('error', palette);
        assert.equal(out.background, palette.danger);
        // Text is white or near-black, whichever reads better on the
        // danger fill (dark-mode danger is a light pink).
        assert.ok(contrastRatio(out.text, out.background) >= 4.5);
        // Regression guard: must NOT use an alpha suffix (would put
        // us back to "13% red over the page" — the bug).
        assert.ok(
          !/[0-9a-fA-F]{2}$/.test(out.background.slice(-2)) ||
            out.background.length === 7,
          `error background looks like it carries an alpha suffix: ${out.background}`,
        );
      });

      it('success returns accent background with accent-on-accent text', () => {
        const out = feedbackVariantColors('success', palette);
        assert.equal(out.background, palette.accent);
        assert.equal(out.text, palette.accentText);
        assert.ok(contrastRatio(out.text, out.background) >= 4.5);
      });

      it('info returns the float surface + ink, ringed by rule', () => {
        const out = feedbackVariantColors('info', palette);
        assert.equal(out.background, palette.float);
        assert.equal(out.border, palette.rule);
        assert.equal(out.text, palette.ink);
        assert.ok(contrastRatio(out.text, out.background) >= 4.5);
      });
    });
  }

  it('error text is white on light-mode danger and dark on dark-mode danger', () => {
    assert.equal(feedbackVariantColors('error', LIGHT_COLORS).text, '#FFFFFF');
    assert.equal(feedbackVariantColors('error', DARK_COLORS).text, DARK_COLORS.accentText);
  });

  it('error background and text are different colors (sanity)', () => {
    const out = feedbackVariantColors('error', LIGHT_COLORS);
    assert.notEqual(
      out.background.toLowerCase(),
      out.text.toLowerCase(),
      'red-on-red was the original bug; bg and text must differ',
    );
  });

  it('error never throws when danger / accentText are not hex', () => {
    const odd = {
      ...LIGHT_COLORS,
      danger: 'rgba(166,31,42,1)',
      accentText: 'rgb(26,20,8)',
    };
    assert.doesNotThrow(() => feedbackVariantColors('error', odd));
    const out = feedbackVariantColors('error', odd);
    assert.equal(out.background, 'rgba(166,31,42,1)');
    assert.ok(out.text.length > 0);
  });
});

describe('bannerVariantColors', () => {
  for (const [name, palette] of [
    ['light', LIGHT_COLORS],
    ['dark', DARK_COLORS],
  ] as const) {
    it(`${name}: info is a filled surfaceRaised strip, distinct from the page`, () => {
      const out = bannerVariantColors('info', palette);
      assert.equal(out.background, palette.surfaceRaised);
      assert.notEqual(out.background.toLowerCase(), palette.bg.toLowerCase());
      assert.equal(out.text, palette.ink);
      assert.equal(out.border, palette.rule);
      assert.ok(contrastRatio(out.text, out.background) >= 4.5);
    });

    it(`${name}: error and success match the toast variants`, () => {
      assert.deepEqual(bannerVariantColors('error', palette), feedbackVariantColors('error', palette));
      assert.deepEqual(
        bannerVariantColors('success', palette),
        feedbackVariantColors('success', palette),
      );
    });
  }
});

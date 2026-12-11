/**
 * Shared color resolver for the floating Toast and the persistent
 * Banner. Centralized so the contrast story is defined once.
 *
 * Why centralize: both surfaces previously used a 13%-alpha tint of
 * `colors.danger` for the error background, painted the same red on
 * the foreground text, and ended up barely distinguishable from the
 * page underneath. The screen the user is reading bled through, the
 * red-on-red error message was hard to read, and the toast didn't
 * feel like a floating UI layer at all. The fix lives here so both
 * hosts pick up the same solid backgrounds + contrasting text.
 *
 * Variants:
 *   - error:   solid danger background, white or near-black foreground
 *              (whichever contrasts more; dark-mode danger is a light pink)
 *   - success: solid accent background, accent-on-accent foreground
 *   - info:    the Datebook floating surface (`float` + ink) ringed by a
 *              1px `rule`, so it reads as a layer above the page
 *
 * For error / success the returned `border` matches the background so a
 * 1px border doesn't double up the visual weight; callers that want a
 * contrast border (e.g. the Banner separator) can override.
 */

import { contrastRatio } from './contrast';

export type FeedbackVariant = 'info' | 'success' | 'error';

export interface FeedbackVariantColors {
  background: string;
  text: string;
  border: string;
}

export interface FeedbackVariantInputColors {
  surface: string;
  surfaceRaised: string;
  float: string;
  rule: string;
  ink: string;
  accent: string;
  accentText: string;
  danger: string;
  ruleStrong: string;
}

/**
 * White or `accentText`, whichever contrasts more on the danger fill.
 * `contrastRatio` throws on non-hex input; a token that isn't hex (rgba,
 * named) must not crash the Toast / Banner render, so fall back to white.
 */
function errorTextColor(colors: FeedbackVariantInputColors): string {
  try {
    return contrastRatio('#FFFFFF', colors.danger) >= contrastRatio(colors.accentText, colors.danger)
      ? '#FFFFFF'
      : colors.accentText;
  } catch {
    return '#FFFFFF';
  }
}

export function feedbackVariantColors(
  kind: FeedbackVariant,
  colors: FeedbackVariantInputColors,
): FeedbackVariantColors {
  switch (kind) {
    case 'error':
      return {
        background: colors.danger,
        // White on the deep light-mode red, near-black (accentText) on the
        // pale dark-mode pink: pick whichever contrasts more.
        text: errorTextColor(colors),
        border: colors.danger,
      };
    case 'success':
      return {
        background: colors.accent,
        text: colors.accentText,
        border: colors.accent,
      };
    default:
      return {
        background: colors.float,
        text: colors.ink,
        border: colors.rule,
      };
  }
}

/**
 * Banner colours. Same as `feedbackVariantColors` except `info`: the Toast
 * floats (shadow, `float` surface), but the Banner is a flat strip across
 * the top of the page, and `float` equals `bg` in light theme, so it would
 * vanish. The info banner sits on the filled `surfaceRaised` instead.
 */
export function bannerVariantColors(
  kind: FeedbackVariant,
  colors: FeedbackVariantInputColors,
): FeedbackVariantColors {
  if (kind === 'error' || kind === 'success') return feedbackVariantColors(kind, colors);
  return { background: colors.surfaceRaised, text: colors.ink, border: colors.rule };
}

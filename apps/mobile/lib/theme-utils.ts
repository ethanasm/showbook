/**
 * Pure token utilities — no React Native or Expo imports.
 * Importable in Node.js tests without a RN environment.
 */

import { KIND_COLORS, type Kind } from '@showbook/shared';

export type { Kind };
export type ThemeMode = 'light' | 'dark';

/**
 * Resolve the kind color for a given display mode.
 * Pure function — safe to import in unit tests.
 *
 * Falls back to the `unknown` swatch for any kind not in KIND_COLORS.
 * The discoverable map feed plumbs `kind` straight from the DB enum, so a
 * value the current bundle doesn't know about (e.g. a legacy `sports` row
 * that predates the kind's removal, or a future kind shipped server-first)
 * must degrade to a neutral pin instead of throwing — an unguarded
 * `KIND_COLORS[kind][mode]` would otherwise crash the Map tab when the
 * Discoverable layer renders such a row. Mirrors the web map's
 * `KIND_COLORS_HEX[kind] ?? fallback` guard.
 */
export function getKindColor(kind: Kind | string, mode: ThemeMode): string {
  const swatch = KIND_COLORS[kind as Kind] ?? KIND_COLORS.unknown;
  return swatch[mode];
}

/** Design token color values — Datebook section 2.1. Exported for test assertions */
export const DARK_COLORS = {
  bg: '#121318',
  surface: '#1B1D24',
  surfaceRaised: '#23252D',
  surfaceHover: '#2B2E37',
  ink: '#F3F4F7',
  muted: '#A3A8B5',
  faint: '#6B7180',
  rule: '#2B2E37',
  ruleStrong: '#343741',
  float: '#262830',
  accent: '#FFD166',
  accentFaded: 'rgba(255,209,102,0.14)',
  accentText: '#1A1408',
  accentStrong: '#FFD166',
  positive: '#7DDBA3',
  danger: '#FFA4AA',
} as const;

export const LIGHT_COLORS = {
  bg: '#FFFFFF',
  surface: '#F6F7F9',
  surfaceRaised: '#F1F2F5',
  surfaceHover: '#E6E8EC',
  ink: '#14151A',
  muted: '#5E6370',
  faint: '#9299A6',
  rule: '#E6E8EC',
  ruleStrong: '#DDE0E6',
  float: '#FFFFFF',
  accent: '#FFD166',
  accentFaded: 'rgba(255,209,102,0.14)',
  accentText: '#1A1408',
  accentStrong: '#8A6A00',
  positive: '#17694A',
  danger: '#A61F2A',
} as const;

/**
 * Backgrounds where gold text (`accentStrong`) is below WCAG AA 4.5:1, so it
 * must never be text, or a small icon, on them. All are light theme (dark
 * `accentStrong` clears 7:1 on every surface). Gold on these is decoration
 * only; for a gold label on one, put the label on `accent` fill with
 * `accentText`, or use `ink`. theme.test.ts recomputes every
 * accentStrong-on-background pair and fails if this list drifts: a pair
 * under 4.5 that isn't listed, or a listed pair that now passes.
 *
 * Keys: a colour token (`surfaceHover`), `accentFaded/<token>` for the 14%
 * gold wash over that surface, or `kindTint/<kind>`.
 */
export const ACCENT_STRONG_NOT_FOR_TEXT: Readonly<Record<string, number>> = {
  // Measured ratios, for the record.
  surfaceHover: 4.13,
  'accentFaded/surfaceRaised': 4.35,
  'accentFaded/surfaceHover': 4.03,
  'kindTint/concert': 4.33,
  'kindTint/comedy': 4.15,
  'kindTint/theatre': 4.25,
  'kindTint/festival': 4.41,
  'kindTint/sports': 4.39,
  'kindTint/film': 4.44,
  'kindTint/unknown': 4.44,
};

/**
 * Per-kind tint (chip / row background) and ink (text on that tint), section
 * 2.1 second table. The solid KIND_COLORS stay for map pins and bars.
 * `sports` and `film` / `unknown` are the spec's "(call)" rows. Kept in the
 * mobile app (not packages/shared) for now; Task 6.1 dedupes with shared.
 */
type TintPair = { tint: string; ink: string };
type KindTintRow = { light: TintPair; dark: TintPair };

const NEUTRAL_TINT: KindTintRow = {
  light: { tint: '#EEF0F3', ink: '#5E6370' },
  dark: { tint: '#262830', ink: '#A3A8B5' },
};

const KIND_TINT_TABLE: Record<string, KindTintRow> = {
  concert: {
    light: { tint: '#E3EEFF', ink: '#1D4FA8' },
    dark: { tint: '#1A2A47', ink: '#8FB8FF' },
  },
  comedy: {
    light: { tint: '#EFE4FC', ink: '#6527A8' },
    dark: { tint: '#2E1F45', ink: '#CFA6F7' },
  },
  theatre: {
    light: { tint: '#FFE5E6', ink: '#A61F2A' },
    dark: { tint: '#45201F', ink: '#FFA4AA' },
  },
  festival: {
    light: { tint: '#DDF4EF', ink: '#17695D' },
    dark: { tint: '#15332E', ink: '#6FD6C6' },
  },
  sports: {
    light: { tint: '#FFEBDD', ink: '#9A4A12' },
    dark: { tint: '#40240F', ink: '#FFB98A' },
  },
  film: NEUTRAL_TINT,
  unknown: NEUTRAL_TINT,
};

function tintRow(kind: Kind | string): KindTintRow {
  return KIND_TINT_TABLE[kind] ?? NEUTRAL_TINT;
}

/** Tint (background) for a kind chip or row in the given mode. */
export function kindTint(kind: Kind | string, mode: ThemeMode): string {
  return tintRow(kind)[mode].tint;
}

/** Ink (text colour) to draw on `kindTint(kind, mode)`. */
export function kindInk(kind: Kind | string, mode: ThemeMode): string {
  return tintRow(kind)[mode].ink;
}

/** Spacing scale (4pt grid) */
export const SPACING = [0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64] as const;

/**
 * Vertical gap between stacked show / announcement cards in every list
 * (Home, Shows, Discover, venue + artist detail). One value so the rhythm
 * matches screen to screen. Compact mode drops it to 0 where the rows
 * carry their own bottom rule.
 */
export const LIST_ROW_GAP = 10;

/**
 * The one Datebook shadow, for floating surfaces only (sheets, toasts,
 * popovers): `0 8px 24px rgba(20,21,26,.14)`, paired by callers with a 1px
 * `rule` ring. The colour is the light-theme ink in both themes so the
 * shadow stays dark on a dark page.
 */
export const FLOAT_SHADOW = {
  shadowColor: '#14151A',
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.14,
  shadowRadius: 24,
  elevation: 12,
} as const;

/** Border radii */
export const RADII = { none: 0, xs: 10, sm: 14, md: 18, lg: 24, xl: 28, pill: 999 } as const;

/**
 * Figtree has the `tnum` feature; the spec keeps tabular figures on body.
 * Geist Mono used to supply fixed-width digits; its aliases are now
 * proportional Figtree, so the ramp entries that carry figures opt in here.
 * (The ~139 direct 'Geist Mono' call sites move in the Task 6.1 rename.)
 */
const TABULAR = ['tabular-nums'] as 'tabular-nums'[];

/**
 * Type ramp: absolute lineHeight (fontSize × multiplier, rounded).
 * letterSpacing in pixels (RN); caption = 0.08em × 11.5px ≈ 0.9px.
 */
export const TYPE_RAMP = {
  heroTitle: { fontSize: 36, fontFamily: 'Figtree 800', lineHeight: 40 },
  screenTitle: { fontSize: 28, fontFamily: 'Figtree 800', lineHeight: 32 },
  sectionTitle: { fontSize: 18, fontFamily: 'Geist Sans 600', lineHeight: 23 },
  body: { fontSize: 15, fontFamily: 'Geist Sans 400', lineHeight: 23, fontVariant: TABULAR },
  bodySmall: { fontSize: 13, fontFamily: 'Geist Sans 400', lineHeight: 18, fontVariant: TABULAR },
  caption: {
    fontSize: 11.5,
    fontFamily: 'Geist Sans 500',
    lineHeight: 15,
    letterSpacing: 0.9,
    textTransform: 'uppercase' as const,
    fontVariant: TABULAR,
  },
  headliner: { fontSize: 22, fontFamily: 'Fraunces', lineHeight: 25 },
  stat: { fontSize: 28, fontFamily: 'Geist Sans 700', lineHeight: 31, fontVariant: TABULAR },
} as const;

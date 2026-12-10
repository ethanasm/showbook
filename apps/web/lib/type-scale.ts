/**
 * The web type scale: five sizes, as CSS custom properties defined in
 * `app/globals.css`. Use these for inline `fontSize` instead of a raw
 * number; CSS uses `var(--fs-*)` directly.
 *
 *   meta    12  dates, counts, captions, column labels
 *   body    14  body copy and controls (buttons, inputs, tabs)
 *   row     16  row titles (headliner, venue name in a list)
 *   section 20  section heads, modal titles
 *   page    28  page titles
 *
 * A one-off display size (Home's hero) can stay a literal. The ratchet in
 * `components/__tests__/type-scale.test.ts` fails if raw sizes grow.
 */
export const TYPE_SCALE_PX = {
  meta: 12,
  body: 14,
  row: 16,
  section: 20,
  page: 28,
} as const;

export type TypeStep = keyof typeof TYPE_SCALE_PX;

export const fs: Record<TypeStep, string> = {
  meta: "var(--fs-meta)",
  body: "var(--fs-body)",
  row: "var(--fs-row)",
  section: "var(--fs-section)",
  page: "var(--fs-page)",
};

/** Nearest step for a legacy pixel size (used when converting old code). */
export function stepFor(px: number): TypeStep {
  if (px <= 12.5) return "meta";
  if (px <= 14.5) return "body";
  if (px <= 17.5) return "row";
  if (px <= 24) return "section";
  return "page";
}

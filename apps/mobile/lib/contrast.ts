/**
 * WCAG 2.x contrast ratio between two `#RRGGBB` (or `#RGB`) colours.
 * Mobile-local copy of the web helper so token tests can assert the
 * Datebook contrast thresholds without a cross-app import.
 */

function parseHex(input: string): [number, number, number] {
  let hex = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    hex = hex
      .split('')
      .map((c) => c + c)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`contrastRatio: expected #RRGGBB or #RGB, got "${input}"`);
  }
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The opaque `#RRGGBB` an `rgba(r,g,b,a)` colour shows as over an opaque
 * `#RRGGBB` background (straight alpha blend, per channel, rounded). A
 * `#RRGGBB` / `#RGB` foreground is already opaque and comes back as-is.
 */
export function compositeOver(fg: string, bg: string): string {
  const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i.exec(fg.trim());
  if (!m) {
    parseHex(fg);
    return fg;
  }
  const alpha = Math.min(1, Math.max(0, Number(m[4])));
  const back = parseHex(bg);
  const hex = [m[1], m[2], m[3]]
    .map((c, i) => Math.round(alpha * Number(c) + (1 - alpha) * back[i]))
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('');
  return `#${hex.toUpperCase()}`;
}

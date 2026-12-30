/**
 * Ticket prices as people type them. Many phones have a comma, not a point,
 * on the decimal keypad.
 */

export const PRICE_ERROR = 'Enter a price like 45.50';

/** Drop what can't be part of a price as it is typed or pasted. */
export function cleanPriceInput(text: string): string {
  return text.replace(/[^0-9.,]/g, '');
}

/**
 * The price as the server stores it ("45,50" is "45.50", "1,234.5" is
 * "1234.5"). Null when it can't be read as one amount.
 */
export function parsePrice(text: string): string | null {
  const s = cleanPriceInput(text);
  const separators = s.match(/[.,]/g) ?? [];
  const last = separators.at(-1);
  let whole = s;
  let cents = '';
  if (last) {
    const at = s.lastIndexOf(last);
    const after = s.length - at - 1;
    const mixed = new Set(separators).size > 1;
    const once = s.indexOf(last) === at;
    if (once && after <= 2) {
      whole = s.slice(0, at);
      cents = s.slice(at + 1);
    } else if (mixed || (last === '.' && once) || after !== 3) {
      // "1.234" could be either, so ask rather than guess.
      return null;
    }
  }
  if (/[.,]/.test(whole)) {
    if (!/^[1-9]\d{0,2}([.,])\d{3}(\1\d{3})*$/.test(whole)) return null;
    whole = whole.replace(/[.,]/g, '');
  }
  if (!whole && !cents) return null;
  // The column holds eight digits before the point.
  if (whole.length > 8) return null;
  return cents ? `${whole || '0'}.${cents}` : whole;
}

/** The message for the price field, or undefined when it is empty or fine. */
export function priceError(text: string): string | undefined {
  return text.trim() && parsePrice(text) === null ? PRICE_ERROR : undefined;
}

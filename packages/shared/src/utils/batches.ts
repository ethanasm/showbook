/**
 * The most forwarded tickets one `emailForwarding.importTickets` or
 * `dismiss` call takes. Each import creates a show, so the server bounds a
 * request; the clients split a larger selection into calls of this size.
 */
export const EMAIL_IMPORT_BATCH_SIZE = 50;

/** Split `items` into consecutive groups of at most `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += step) out.push(items.slice(i, i + step));
  return out;
}

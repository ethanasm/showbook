export function isUniqueViolation(err: unknown): boolean {
  // drizzle-orm wraps the underlying postgres error in DrizzleQueryError,
  // moving the SQLSTATE off `err.code` and onto `err.cause.code`. Walk the
  // cause chain so callers don't have to care which layer threw.
  let cur = err;
  while (cur != null && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '23505') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

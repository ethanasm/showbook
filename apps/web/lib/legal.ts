/**
 * Operator-specific details on the public legal pages (/privacy, /terms,
 * /account-deletion) and /support, read from the environment.
 *
 * The pages that use this must be rendered per request
 * (`export const dynamic = "force-dynamic"`): the prod image is built in CI
 * without `.env.prod`, so a page prerendered at build time would bake in the
 * fallback and never show the operator's values.
 */
export interface LegalSettings {
  /** Inbox for privacy and account requests, or null when the operator set none. */
  contactEmail: string | null;
  /** Jurisdiction named in the terms ("the State of California, USA"), or null. */
  governingLaw: string | null;
}

/** Shown in place of the governing law when `LEGAL_GOVERNING_LAW` is unset. */
export const GOVERNING_LAW_FALLBACK =
  "the place where the operator of this site is based";

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function readLegalSettings(
  env: Record<string, string | undefined> = process.env,
): LegalSettings {
  return {
    contactEmail: clean(env.LEGAL_CONTACT_EMAIL),
    governingLaw: clean(env.LEGAL_GOVERNING_LAW),
  };
}

/**
 * Which traces may carry their content to Langfuse.
 *
 * Langfuse is a third party. Email text, whether read by the Gmail scan or
 * forwarded to a user's Showbook address, must not be stored there: Google's
 * Limited Use policy restricts passing Gmail data on, and the privacy policy
 * promises only the structured result is kept. So for the traces and
 * generations named here the wrapper records that the call happened (model,
 * token usage, cost, latency, success or failure) and replaces the prompt and
 * the completion with a marker.
 *
 * The policy lives in this package, keyed on the trace name, so a call site
 * cannot forget it and `groq.ts` needs no knowledge of it.
 */

/** Generations whose prompt or completion is email (or ticket PDF) content. */
const MASKED_NAMES = new Set<string>([
  'groq.extractShowFromEmail',
  // Ticket PDFs: Gmail attachments, forwarded attachments and direct uploads
  // share this generation, so all three are masked.
  'groq.extractShowFromPdfText',
  // Input is the list of tickets extracted from email.
  'groq.validateAndDedupTickets',
  // Parent traces whose output is the extraction result.
  'trpc.enrichment.scanGmailForShow',
  'trpc.enrichment.bulkScanGmail',
  'trpc.enrichment.gmailProcessBatch',
  'trpc.enrichment.extractFromPdf',
  'inbound_email.extract',
]);

/**
 * Safety net for a trace added later: anything that says it handles mail is
 * masked without having to be listed.
 */
const MASKED_PATTERN = /e-?mail|gmail|inbox/i;

export function isContentMasked(name: string): boolean {
  return MASKED_NAMES.has(name) || MASKED_PATTERN.test(name);
}

export interface MaskedContent {
  masked: true;
  reason: 'email-content';
  /** Length of a masked string, so prompt size is still chartable. */
  chars?: number;
  /** Length of a masked array (chat messages in, items out). */
  items?: number;
}

/** The marker stored in place of masked content. Carries sizes, never text. */
export function maskContent(value: unknown): MaskedContent | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const marker: MaskedContent = { masked: true, reason: 'email-content' };
  if (typeof value === 'string') return { ...marker, chars: value.length };
  if (Array.isArray(value)) {
    const chars = value.reduce<number>((total, item) => {
      const content = (item as { content?: unknown } | null)?.content;
      return typeof content === 'string' ? total + content.length : total;
    }, 0);
    return chars > 0 ? { ...marker, items: value.length, chars } : { ...marker, items: value.length };
  }
  return marker;
}

/**
 * An error's class and HTTP status, without its message. Provider errors can
 * echo the request or the failed completion (Groq's `failed_generation`), so
 * the message of a masked call is not safe to store.
 */
export function maskedErrorLabel(err: unknown): string {
  const name = err instanceof Error ? err.name : 'Error';
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? `${name} (status ${status})` : name;
}

/**
 * Bounded PDF text extraction. Used by every path that parses an untrusted
 * PDF: the inbound-email attachment path and the tRPC `enrichment.extractFromPdf`
 * / `extractFestivalLineup` uploads.
 *
 * Two defences, because a PDF is attacker-controlled input:
 *  - a size cap, so a huge file can't blow out memory before parsing; and
 *  - a wall-clock timeout, so a small-but-pathological file (deeply nested /
 *    malformed object graph) that makes `unpdf` spin can't hold the single
 *    Node process open until the platform kills the whole request.
 *
 * The timeout bounds how long the *caller* waits, not the CPU `unpdf` burns:
 * `Promise.race` resolves the request, but a synchronous hot loop inside the
 * parser keeps running until it yields (unpdf is async/chunked, so in practice
 * it does). It stops one slow parse from blocking a request indefinitely; it is
 * not a hard CPU cap. The size cap is the first line of defence against that.
 *
 * The enrichment uploads previously had neither — only the inbound path had a
 * timeout — so a crafted PDF could stall the process for every user.
 */

/** Wall-clock budget for a single PDF parse. */
export const PDF_PARSE_TIMEOUT_MS = 15_000;

/**
 * Upper bound on decoded PDF bytes we will hand to the parser. Real tickets and
 * festival schedules are well under this; the tRPC body limit already caps the
 * request, this bounds the decoded buffer independently.
 */
export const MAX_PDF_BYTES = 16 * 1024 * 1024;

export class PdfTooLargeError extends Error {
  constructor(public readonly bytes: number) {
    super(`PDF is too large to parse (${bytes} bytes, max ${MAX_PDF_BYTES})`);
    this.name = 'PdfTooLargeError';
  }
}

/**
 * Extract merged text from a PDF, bounded by size and time. Returns trimmed
 * text. Throws `PdfTooLargeError` when over the size cap and a plain `Error`
 * ("PDF parse timed out") when the parse exceeds the timeout.
 */
export async function extractPdfTextBounded(
  bytes: Uint8Array,
  timeoutMs: number = PDF_PARSE_TIMEOUT_MS,
): Promise<string> {
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new PdfTooLargeError(bytes.byteLength);
  }
  const parse = async (): Promise<string> => {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    return text.trim();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('PDF parse timed out')),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([parse(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

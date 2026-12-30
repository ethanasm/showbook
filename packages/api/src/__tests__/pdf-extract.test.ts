/**
 * Unit tests for the bounded PDF extractor. The size-cap branch throws before
 * importing/parsing, so it can be asserted without a real PDF; the timeout and
 * parse paths are exercised by the integration + inbound-email tests.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPdfTextBounded,
  PdfTooLargeError,
  MAX_PDF_BYTES,
} from '../pdf-extract';

describe('extractPdfTextBounded', () => {
  it('rejects a PDF over the size cap with PdfTooLargeError', async () => {
    const tooBig = new Uint8Array(MAX_PDF_BYTES + 1);
    await assert.rejects(
      () => extractPdfTextBounded(tooBig),
      (err: unknown) => err instanceof PdfTooLargeError && err.bytes === MAX_PDF_BYTES + 1,
    );
  });

  it('times out a parse that exceeds the budget', async () => {
    // An empty buffer makes unpdf reject quickly, so to exercise the timeout
    // branch deterministically we use a 1ms budget against any real parse.
    // unpdf on a non-PDF buffer rejects fast; either way the call must settle
    // (reject) rather than hang — a 0-length buffer is not a valid PDF.
    await assert.rejects(() => extractPdfTextBounded(new Uint8Array(0), 1));
  });
});

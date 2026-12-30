/**
 * Undo a manual forward.
 *
 * Mail reaches a forwarding address two ways. Gmail auto-forwarding delivers
 * the original message untouched, so its headers are the ticket seller's.
 * A person pressing Forward sends a new message: the headers are theirs, the
 * date is today, the subject gains "Fwd:", and the original headers sit in a
 * quoted block at the top of the body.
 *
 * The extraction pipeline needs the original sender (the pre-filter scores
 * known ticket domains) and the original date (the model resolves a date
 * with no year against it, and `correctExtractedYear` trusts it). Feeding it
 * the forward's own date would move a 2019 show into this year. So when the
 * message is a forward, the original header block is read out of the body,
 * and when the original date cannot be read, no date is passed at all.
 */

export interface ForwardInput {
  subject: string;
  from: string;
  date: string;
  body: string;
}

export interface UnwrappedEmail {
  /** True when the message was a manual forward. */
  forwarded: boolean;
  subject: string;
  from: string;
  /** Original send date, or null when it is unknown. */
  date: string | null;
  body: string;
}

const FORWARD_SUBJECT = /^\s*(?:(?:fwd?|wg|tr|rv|enc)\s*:\s*)+/i;
const FORWARD_MARKER =
  /^[\s>*_-]*(?:forwarded message|begin forwarded message|original message|forwarded by)\b/i;
const HEADER_LINE = /^[\s>]*\*?(from|date|sent|subject|to|cc)\s*:\*?([^]*)/i;

// Anyone can send this mail, so nothing here may take more than linear time.
/** How far into a line the marker may start and end. Real ones are short. */
const MARKER_MAX_LEN = 200;
/** Longer than any date a mail client prints. */
const DATE_MAX_LEN = 100;

/** Index of the end of the first line that marks a forward, or null. */
function findMarkerEnd(body: string): number | null {
  for (const line of body.matchAll(/[^\r\n]+/g)) {
    if (FORWARD_MARKER.test(line[0].slice(0, MARKER_MAX_LEN))) return line.index + line[0].length;
  }
  return null;
}

/** Dates as mail clients print them in a forward block, to something Date parses. */
function parseQuotedDate(value: string): string | null {
  if (value.length > DATE_MAX_LEN) return null;
  const cleaned = value
    .replace(/\s+at\s+/i, ' ')
    .replace(/[\u202f\u00a0]/g, ' ')
    .trim();
  // No four-digit year, no date: Date would otherwise guess one ("le 4 mars"
  // parses as 2001), and a guessed year is worse than an unknown one.
  if (!cleaned || !/\b(?:19|20)\d{2}\b/.test(cleaned)) return null;
  const parsed = new Date(cleaned);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Find the first quoted header block (two or more consecutive `From:` /
 * `Date:` / `Sent:` / `Subject:` / `To:` lines) and return its fields plus
 * the index of the line after it.
 */
function findHeaderBlock(
  lines: string[],
): { fields: Map<string, string>; end: number } | null {
  for (let i = 0; i < lines.length; i++) {
    if (!HEADER_LINE.test(lines[i]!)) continue;
    const fields = new Map<string, string>();
    let j = i;
    for (; j < lines.length; j++) {
      const match = HEADER_LINE.exec(lines[j]!);
      if (!match) break;
      const key = match[1]!.toLowerCase();
      if (!fields.has(key)) fields.set(key, match[2]!.trim());
    }
    if (fields.size >= 2 && fields.has('from')) return { fields, end: j };
    i = j;
  }
  return null;
}

export function unwrapForwardedEmail(input: ForwardInput): UnwrappedEmail {
  const subjectIsForward = FORWARD_SUBJECT.test(input.subject);
  const markerEnd = findMarkerEnd(input.body);
  if (!subjectIsForward && markerEnd === null) {
    return {
      forwarded: false,
      subject: input.subject,
      from: input.from,
      date: input.date || null,
      body: input.body,
    };
  }

  const subject = input.subject.replace(FORWARD_SUBJECT, '').trim();
  // Read the block that follows the marker when there is one, so a signature
  // above it that happens to contain "From:" is not mistaken for it.
  const lines = input.body.slice(markerEnd ?? 0).split(/\r?\n/);
  const block = findHeaderBlock(lines);

  if (!block) {
    // A forward with no readable header block: keep the body, and admit we
    // do not know who sent the original or when.
    return { forwarded: true, subject, from: input.from, date: null, body: input.body };
  }

  const quotedDate = block.fields.get('date') ?? block.fields.get('sent') ?? '';
  return {
    forwarded: true,
    subject: block.fields.get('subject') || subject,
    from: block.fields.get('from') || input.from,
    date: parseQuotedDate(quotedDate),
    body: lines.slice(block.end).join('\n').trim(),
  };
}

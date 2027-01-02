import { child } from '@showbook/observability';

const log = child({ component: 'api.gmail', provider: 'gmail' });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GmailMessage {
  id: string;
  threadId: string;
}

export interface GmailSearchResult {
  messages: GmailMessage[];
  nextPageToken?: string;
  resultSizeEstimate: number;
}

export interface GmailAttachmentRef {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailMessageDetail {
  subject: string;
  from: string;
  date: string;
  body: string;
  attachments: GmailAttachmentRef[];
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class GmailError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: string,
  ) {
    super(message);
    this.name = 'GmailError';
  }
}

// ---------------------------------------------------------------------------
// Rate limiter
// ---------------------------------------------------------------------------

let lastRequestTime = 0;
const MIN_INTERVAL_MS = 200;

async function rateLimitedFetch(
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  const now = Date.now();
  const timeSinceLastRequest = now - lastRequestTime;
  if (timeSinceLastRequest < MIN_INTERVAL_MS) {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(MIN_INTERVAL_MS, MIN_INTERVAL_MS - timeSinceLastRequest)),
    );
  }
  lastRequestTime = Date.now();

  const startedAt = Date.now();
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  const durationMs = Date.now() - startedAt;
  if (response.status === 429) {
    log.warn({ event: 'gmail.request.rate_limited', durationMs }, 'Gmail 429, retrying');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return rateLimitedFetch(url, headers);
  }
  if (!response.ok) {
    // Clone so the caller can still `.text()` the body to build a
    // `GmailError.detail`. Without `.clone()` the body stream is
    // consumed once and the caller's read returns empty. We peek the
    // first 500 chars to log Google's actual rejection reason — the
    // bare `status: 401` warning doesn't tell us whether the token was
    // malformed, expired, revoked, or scope-mismatched.
    let bodyPeek: string | undefined;
    try {
      bodyPeek = (await response.clone().text()).slice(0, 500);
    } catch {
      bodyPeek = undefined;
    }
    log.warn(
      {
        event: 'gmail.request.error',
        status: response.status,
        durationMs,
        body: bodyPeek,
      },
      'Gmail non-OK response',
    );
  } else {
    log.debug({ event: 'gmail.request.ok', status: response.status, durationMs }, 'Gmail request');
  }
  return response;
}

// ---------------------------------------------------------------------------
// Gmail API functions
// ---------------------------------------------------------------------------

const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export async function searchMessages(
  accessToken: string,
  query: string,
  maxResults = 20,
  pageToken?: string,
): Promise<GmailSearchResult> {
  const params = new URLSearchParams({
    q: query,
    maxResults: String(maxResults),
  });
  if (pageToken) params.set('pageToken', pageToken);

  const url = `${GMAIL_BASE}/messages?${params}`;
  const response = await rateLimitedFetch(url, {
    Authorization: `Bearer ${accessToken}`,
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new GmailError('Gmail search failed', response.status, detail);
  }

  const data = (await response.json()) as {
    messages?: GmailMessage[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  };

  return {
    messages: data.messages ?? [],
    nextPageToken: data.nextPageToken,
    resultSizeEstimate: data.resultSizeEstimate ?? 0,
  };
}

export async function getMessageBody(
  accessToken: string,
  messageId: string,
): Promise<GmailMessageDetail> {
  const url = `${GMAIL_BASE}/messages/${messageId}?format=full`;
  const response = await rateLimitedFetch(url, {
    Authorization: `Bearer ${accessToken}`,
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new GmailError('Gmail message fetch failed', response.status, detail);
  }

  const data = (await response.json()) as { payload: MimePart };

  const headers = data.payload.headers ?? [];
  const subject =
    headers.find((h) => h.name.toLowerCase() === 'subject')?.value ?? '';
  const from =
    headers.find((h) => h.name.toLowerCase() === 'from')?.value ?? '';
  const date =
    headers.find((h) => h.name.toLowerCase() === 'date')?.value ?? '';

  const body = extractBody(data.payload);
  const attachments = collectPdfAttachments(data.payload);

  return { subject, from, date, body, attachments };
}

/**
 * Fetch a single attachment payload by id. Used by the Gmail scan to
 * pull a PDF when the email body alone wasn't enough to extract a show.
 * The Gmail API returns base64url-encoded bytes; we decode here so the
 * caller deals only in Node Buffers.
 */
export async function getAttachment(
  accessToken: string,
  messageId: string,
  attachmentId: string,
): Promise<Buffer> {
  const url = `${GMAIL_BASE}/messages/${messageId}/attachments/${attachmentId}`;
  const response = await rateLimitedFetch(url, {
    Authorization: `Bearer ${accessToken}`,
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new GmailError('Gmail attachment fetch failed', response.status, detail);
  }

  const payload = (await response.json()) as { data?: string };
  if (!payload.data) {
    throw new GmailError('Gmail attachment missing data', 502);
  }
  // Gmail uses base64url; Node's Buffer accepts standard base64.
  const base64 = payload.data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(base64, 'base64');
}

// ---------------------------------------------------------------------------
// Query builders
// ---------------------------------------------------------------------------

export function buildTicketSearchQuery(options: {
  headliner?: string;
  venue?: string;
}): string {
  const parts: string[] = [];
  if (options.headliner) parts.push(`"${options.headliner}"`);
  if (options.venue) parts.push(`"${options.venue}"`);
  parts.push('(ticket OR confirmation OR order)');
  return parts.join(' ');
}

const BULK_EXCLUSIONS =
  '-subject:(museum OR shipping OR shipped OR tracking OR ' +
  '"bus pass" OR shuttle OR parking OR camping OR flight OR hotel) ' +
  '-from:(museum OR gallery OR ups OR fedex OR usps OR airbnb OR hotels OR airline OR events@mail.stubhub.com OR livemusic@frontgatetickets.com)';

// Senders whose mail is high-precision enough that we accept everything from
// them and let the LLM stage decide whether each message is a real ticket
// confirmation. Keep additions narrow — a noisy marketing address here will
// burn LLM budget on every scan.
const KNOWN_TICKET_SENDERS = [
  'customer_support@email.ticketmaster.com',
  'noreply@account.ticketmaster.com',
  'guestservices@axs.com',
  'order@axs.com',
  'order-support@frontgatetickets.com',
  'no-reply@e.todaytix.com',
  'noreply@dice.fm',
  'hello@dice.fm',
  'noreply@seetickets.us',
  'tickets@seatgeek.com',
  'noreply@seatgeek.com',
  'orders@eventbrite.com',
  'service@telecharge.com',
  'noreply@email.stubhub.com',
  'tickets@broadwaysf.com',
  'boxoffice@ussecure.atgtickets.com',
  'info@sfplayhouse.org',
  'ticketing@broadway.com',
];

// Domains that send confirmation mail with subject lines we can't reliably
// keyword-match (e.g. DICE's "You're going to…", SeatGeek's "Get ready for
// tonight"). Combined with BULK_EXCLUSIONS this stays high-precision.
const KNOWN_TICKET_DOMAINS = [
  '@dice.fm',
  '@seatgeek.com',
  '@eventbrite.com',
  '@seetickets.us',
  '@telecharge.com',
  '@todaytix.com',
];

export function buildBulkScanQueries(): string[] {
  return [
    // High-priority: known purchase confirmation senders
    `from:(${KNOWN_TICKET_SENDERS.join(' OR ')})`,
    // Known ticket platforms by sender
    'subject:(ticket OR tickets OR confirmation OR order) ' +
    'from:(ticketmaster OR axs OR eventbrite OR stubhub OR seatgeek OR ' +
    '"live nation" OR vividseats OR telecharge OR dice OR aeg OR msg OR ' +
    '"see tickets" OR seetickets OR fever OR universe OR ' +
    'tixr OR seated OR lyte OR "front gate" OR frontgate OR etix OR ' +
    'tock OR songkick OR todaytix) ' +
    BULK_EXCLUSIONS,
    // Broader: ticket/order confirmations from any sender
    'subject:(tickets OR "order confirmation" OR "e-ticket" OR "booking confirmation") ' +
    '-category:promotions ' + BULK_EXCLUSIONS,
    // Sender-domain net for platforms whose subject lines don't match the
    // keyword filters above (DICE "You're going to…", SeatGeek "Get ready for
    // tonight", Eventbrite event reminders, etc.)
    `from:(${KNOWN_TICKET_DOMAINS.join(' OR ')}) -category:promotions ${BULK_EXCLUSIONS}`,
  ];
}

// ---------------------------------------------------------------------------
// Body decoding helpers
// ---------------------------------------------------------------------------

function decodeBase64Url(encoded: string): string {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(base64, 'base64').toString('utf-8');
}

/**
 * Upper bound on the HTML we will run the tag-stripper over. A mail body far
 * larger than this is never a real ticket; the cap bounds the worst-case work
 * so a pathological body (e.g. hundreds of KB of lone `<`) can't tie up the
 * single Node process. Callers already truncate upstream, but this is the last
 * line of defence for every stripHtml caller (own Gmail scan, bulk scan,
 * forwarded mail). 512 KB is well above any genuine ticket email.
 */
export const STRIP_HTML_MAX_LEN = 512 * 1024;

/**
 * Removes `<tag ...>...</tag ...>`, through the end of the input when the
 * closing tag is missing or unfinished. It reads the input once: as a single
 * regex this is quadratic on a run of unfinished tags.
 */
function dropElement(html: string, tag: 'style' | 'script'): string {
  const open = new RegExp(`<${tag}\\b`, 'gi');
  const close = new RegExp(`</${tag}\\b`, 'gi');
  let kept = '';
  let at = 0;
  for (let match; (match = open.exec(html)); ) {
    const openEnd = html.indexOf('>', match.index);
    if (openEnd === -1) break;
    kept += html.slice(at, match.index);
    close.lastIndex = openEnd + 1;
    const closing = close.exec(html);
    const closeEnd = closing ? html.indexOf('>', closing.index) : -1;
    if (closeEnd === -1) return kept;
    at = open.lastIndex = closeEnd + 1;
  }
  return kept + html.slice(at);
}

/** Characters 160 to 255, in order, by their HTML names. */
const LATIN = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
).split(' ');
const ENTITIES = new Map<string, string>([
  ...LATIN.map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
  ...Object.entries({
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
    bull: '•', hellip: '…', trade: '™', euro: '€', rarr: '→', larr: '←', lsaquo: '‹', rsaquo: '›', dagger: '†', star: '☆', starf: '★', check: '✓',
    OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', lrm: '', rlm: '',
  }),
]);
/** Takes no room on the page: newsletters pad their preview line with these. */
const INVISIBLE = /(?![\t\n\r])[\p{Cc}\p{Cf}]|\u034f/gu;

/** One pass, so `&amp;lt;` ends up as a literal `&lt;`. */
function decodeEntities(text: string): string {
  return text
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]{1,7}));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES.get(name) ?? whole;
      const code = decimal ? Number(decimal) : parseInt(hex!, 16);
      return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '' : String.fromCodePoint(code);
    })
    .replace(INVISIBLE, '')
    .replace(/\u00a0/g, ' ');
}

/** HTML mail body to plain text. Exported for the forwarded-mail parser. */
export function stripHtml(html: string): string {
  // Bound the input: each step below is linear, but a hard cap keeps the
  // total work bounded no matter what an attacker crafts.
  const input =
    html.length > STRIP_HTML_MAX_LEN ? html.slice(0, STRIP_HTML_MAX_LEN) : html;
  // Iteratively strip <script>/<style> blocks until stable; a single pass can
  // leave fragments behind for malformed/nested inputs like `<scr<script>ipt>`.
  // Whitespace or junk inside the closing tag (e.g. `</script\n bar>`) is fine.
  let cleaned = input;
  for (let i = 0; i < 5; i++) {
    const before = cleaned;
    cleaned = dropElement(dropElement(cleaned, 'style'), 'script');
    if (cleaned === before) break;
  }
  const text = cleaned
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|td)>/gi, '\n')
    // `[^<>]*` (not `[^>]+`) can't cross another `<`, so on a run of lone `<`
    // each match attempt fails at the very next char instead of scanning to
    // end-of-input and backtracking — linear, not quadratic. Equivalent to
    // `<[^>]+>` for well-formed tags (which contain no `<`).
    .replace(/<[^<>]*>/g, ' ');
  return decodeEntities(text)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n /g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface MimePart {
  mimeType: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: MimePart[];
}

function collectPdfAttachments(payload: MimePart): GmailAttachmentRef[] {
  const out: GmailAttachmentRef[] = [];
  function walk(part: MimePart) {
    if (
      part.mimeType === 'application/pdf' &&
      part.body?.attachmentId &&
      typeof part.body.size === 'number'
    ) {
      out.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename ?? 'attachment.pdf',
        mimeType: part.mimeType,
        size: part.body.size,
      });
    }
    if (part.parts) {
      for (const child of part.parts) walk(child);
    }
  }
  walk(payload);
  return out;
}

function extractBody(payload: MimePart): string {
  // Collect all text content recursively
  const texts: string[] = [];
  const htmls: string[] = [];

  function walk(part: MimePart) {
    if (part.body?.data) {
      const decoded = decodeBase64Url(part.body.data);
      if (part.mimeType === 'text/plain') {
        texts.push(decoded);
      } else if (part.mimeType === 'text/html') {
        htmls.push(stripHtml(decoded));
      }
    }
    if (part.parts) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  }

  walk(payload);

  // Pick the longest plain text if it's substantial, otherwise longest HTML
  const bestPlain = texts.sort((a, b) => b.length - a.length)[0] ?? '';
  const bestHtml = htmls.sort((a, b) => b.length - a.length)[0] ?? '';

  if (bestPlain.length >= bestHtml.length && bestPlain.length > 100) {
    return bestPlain;
  }
  if (bestHtml.length > 0) {
    return bestHtml;
  }
  return bestPlain;
}

/**
 * Raw MIME message to the few fields the extraction pipeline needs.
 *
 * Mirrors what `getMessageBody` in `gmail.ts` produces for the Gmail scan
 * (subject, from, date, one text body, PDF attachments) so both paths feed
 * the same heuristic and the same Groq prompts.
 */

import PostalMime from 'postal-mime';
import { stripHtml } from '../gmail';

/** PDFs larger than this are not parsed. */
export const INBOUND_PDF_MAX_BYTES = 2 * 1024 * 1024;
/** Only this many PDF attachments are kept per message. */
export const INBOUND_MAX_PDFS = 3;

export interface InboundPdf {
  filename: string;
  bytes: Uint8Array;
}

/** Only this many links are kept per message. */
export const INBOUND_MAX_LINKS = 30;

export interface InboundLink {
  url: string;
  /** What the link says, or the words before it in plain text. */
  label: string;
}

export interface ParsedInboundEmail {
  subject: string;
  /** The From header as `Name <address>`, like the Gmail API returns it. */
  from: string;
  /** The bare From address, lowercased. Empty when the header has none. */
  fromAddress: string;
  /** The Date header, or '' when missing. */
  date: string;
  /** The Message-ID header, or null. */
  messageId: string | null;
  body: string;
  /** Read only when asked, since most messages don't need them. */
  links: () => InboundLink[];
  pdfs: InboundPdf[];
}

function toBytes(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof content === 'string') return new TextEncoder().encode(content);
  return content instanceof Uint8Array ? content : new Uint8Array(content);
}

/**
 * Same choice `gmail.ts` makes: a substantial plain-text part wins, else the
 * HTML part with its tags stripped.
 */
export function pickBody(text: string | undefined, html: string | undefined): string {
  const plain = (text ?? '').trim();
  const fromHtml = html ? stripHtml(html) : '';
  if (plain.length >= fromHtml.length && plain.length > 100) return plain;
  if (fromHtml.length > 0) return fromHtml;
  return plain;
}

const LINK_TAG = /<a\s[^<>]*>/gi;
const HREF = /href\s*=\s*["']?(https:\/\/[^\s"'<>]{1,1000})/i;
const BARE_URL = /https:\/\/[^\s<>"']{1,1000}/gi;
const LINKS_MAX_LEN = 500_000;
const LINK_TAGS_READ = 500;
const NOT_ABOUT_A_SHOW = /unsubscribe|preferences|privacy|view (?:this |in )|browser/i;

/** The message's own links, which `pickBody` strips from HTML. */
export function pickLinks(text: string | undefined, html: string | undefined): InboundLink[] {
  const source = (html || text || '').slice(0, LINKS_MAX_LEN);
  const links = new Map<string, InboundLink>();
  let read = 0;
  for (const match of source.matchAll(html ? LINK_TAG : BARE_URL)) {
    if (links.size >= INBOUND_MAX_LINKS || ++read > LINK_TAGS_READ) break;
    const raw = ((html ? HREF.exec(match[0])?.[1] : match[0]) ?? '')
      .replace(/&amp;/g, '&')
      .replace(/(?<![.,;)])[.,;)]+$/, '');
    if (!URL.canParse(raw)) continue;
    const end = match.index + match[0].length;
    const around = html
      ? source.slice(end, end + 400).split(/<\/a/i)[0]!.replace(/<[^<>]*$/, '')
      : source.slice(Math.max(0, match.index - 80), match.index);
    const label = stripHtml(around).replace(/\s+/g, ' ').trim().slice(-80);
    if (NOT_ABOUT_A_SHOW.test(label)) continue;
    const url = new URL(raw).toString();
    if (!links.has(url)) links.set(url, { url, label });
  }
  return [...links.values()];
}

export async function parseInboundMime(raw: Uint8Array): Promise<ParsedInboundEmail> {
  // Bounded on purpose: a hostile message cannot make the parser recurse or
  // allocate without limit.
  const email = await PostalMime.parse(raw, {
    maxNestingDepth: 20,
    maxPartCount: 100,
    maxHeadersSize: 256 * 1024,
  });

  const fromAddress = (email.from?.address ?? '').toLowerCase();
  const fromName = email.from?.name ?? '';
  const from = fromName && fromAddress ? `${fromName} <${fromAddress}>` : fromAddress || fromName;

  const pdfs: InboundPdf[] = [];
  for (const attachment of email.attachments) {
    if (pdfs.length >= INBOUND_MAX_PDFS) break;
    const isPdf =
      attachment.mimeType === 'application/pdf' ||
      (attachment.filename ?? '').toLowerCase().endsWith('.pdf');
    if (!isPdf) continue;
    const bytes = toBytes(attachment.content);
    if (bytes.byteLength === 0 || bytes.byteLength > INBOUND_PDF_MAX_BYTES) continue;
    pdfs.push({ filename: attachment.filename ?? 'attachment.pdf', bytes });
  }

  return {
    subject: email.subject ?? '',
    from,
    fromAddress,
    date: email.date ?? '',
    messageId: email.messageId?.trim() || null,
    body: pickBody(email.text, email.html),
    links: () => pickLinks(email.text, email.html),
    pdfs,
  };
}

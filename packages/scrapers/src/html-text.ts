import { Parser } from 'htmlparser2';

/** Characters of page text read. A season of nightly shows runs to about 65,000. */
export const MAX_PAGE_TEXT_CHARS = 100_000;

export interface PageText {
  title: string;
  /** Visible text, one block per line, with links as "(https://…)". */
  text: string;
  /** Every http(s) link on the page, absolute. */
  links: ReadonlySet<string>;
}

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'select']);
const INLINE = new Set([
  'a', 'abbr', 'b', 'bdi', 'cite', 'code', 'data', 'em', 'font', 'i', 'img', 'label', 'mark',
  'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr',
]);

/**
 * Reduce a page to the text the LLM reads. Two things a plain tag-strip would
 * lose are kept, because calendar pages lean on them: image alt text (posters
 * often carry a show's only title) and link addresses (which name the show
 * when the alt text is missing or was copied from another poster).
 */
export function htmlToText(html: string, baseUrl: string): PageText {
  const links = new Set<string>();
  const anchors: Array<string | null> = [];
  let base = baseUrl;
  let title = '';
  let inTitle = false;
  let skipDepth = 0;
  let out = '';

  const parser = new Parser(
    {
      onopentag(name, attrs) {
        if (SKIP.has(name)) skipDepth++;
        if (skipDepth > 0) return;
        if (name === 'title') inTitle = true;
        if (name === 'base' && attrs.href) base = resolve(attrs.href, baseUrl) ?? base;
        if (!INLINE.has(name)) out += '\n';
        if (name === 'img' && attrs.alt?.trim()) out += ` [image: ${attrs.alt.trim()}] `;
        if (name === 'a') {
          const href = attrs.href ? resolve(attrs.href, base) : null;
          if (href) links.add(href);
          anchors.push(href);
        }
      },
      ontext(text) {
        if (skipDepth > 0) return;
        if (inTitle) title += text;
        else out += text.replace(/\s+/g, ' ');
      },
      onclosetag(name) {
        if (SKIP.has(name)) {
          skipDepth = Math.max(0, skipDepth - 1);
          return;
        }
        if (skipDepth > 0) return;
        if (name === 'title') inTitle = false;
        if (name === 'a') {
          const href = anchors.pop();
          if (href) out += ` (${href}) `;
        }
        if (!INLINE.has(name)) out += '\n';
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();

  const lines = out
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return {
    title: title.replace(/\s+/g, ' ').trim(),
    text: lines.join('\n').slice(0, MAX_PAGE_TEXT_CHARS),
    links,
  };
}

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
const DATE = new RegExp(
  [
    `\\b${MONTH}\\.?\\s+${DAY}\\b`, // Dec 29
    `\\b${DAY}(?:st|nd|rd|th)?\\.?\\s+${MONTH}\\b`, // 29 December
    '\\b\\d{4}-\\d{2}-\\d{2}\\b', // 2026-12-29
    `(?<![\\d.$£€/])(?!24/7)${DAY}[/.]${DAY}(?![\\d%])`, // 12/29, 12.29
  ].join('|'),
  'i',
);

/** Whether the text holds anything that looks like a calendar date. */
export function hasDates(text: string): boolean {
  // Link addresses carry dates of their own (upload folders, archives), and
  // small print has numbers that look like one ("WCAG 2.2").
  return text
    .replace(/\(https?:[^)]*\)/g, ' ')
    .split('\n')
    .some((line) => line.length <= 160 && DATE.test(line));
}

function resolve(href: string, base: string): string | null {
  try {
    const url = new URL(href, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // In-page anchors ("#main") are navigation, not somewhere else to go.
    if (href.startsWith('#')) return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Forwarded mail about a show that isn't a ticket: when tickets go on sale and
 * the code for it, a venue's instructions, or a change of plans.
 *
 * Off unless `EMAIL_UPDATES=on`. What is found is kept on the message's own
 * row and changes no show; the person reviews it (`../show-news.ts`).
 *
 * A wrong deadline or code is worse than none, so everything the model says
 * has to be in the message too. A date has to be written there, with its year
 * or close enough after the day it was sent to have only one. A link is one of
 * the message's own. Whatever fails that is left out.
 *
 * Anyone with the address can write, so a message may give the model orders.
 * The paragraph that does is dropped before anything reads it, and nothing
 * such a message says can cancel or move a show (`withoutOrders`). A plain
 * false notice still gets through, which is why the person is shown who sent
 * it and nothing changes until they say so.
 */

import { z } from 'zod';
import type { EmailMoment, EmailUpdate } from '@showbook/db';
import { promptTokenBound, withLlmRetry } from '../llm-call';
import { EXTRACT_SHOW_UPDATE_FROM_EMAIL_PROMPT } from '../llm-prompts';
import { cleanTime } from '../ticket-match';
import { groq, INBOUND_BODY_CHARS, INBOUND_MODEL } from './extract';
import type { UnwrappedEmail } from './forwarded';
import type { InboundLink } from './mime';

export const emailUpdatesOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.EMAIL_UPDATES === 'on';

// Anyone can send this mail: every pattern here stays linear.
const SALE = /\bpre-?sales?\b|\b(?:on|go(?:es)?|general|public) (?:on )?sale\b|\b(?:access|unlock|promo) code\b/i;
const CHANGED =
  /\b(?:has|have|had|was|were|is|are) (?:now |\w{1,12}ly )?(?:being |been )?(?:\w{1,12}ly )?(?:cancell?ed|postponed|rescheduled|moved|moving|relocated)\b(?! to your\b)|\b(?:date|day|(?:show|start)? ?time|venue|location|schedule|show|event|performance)s? (?:has|have|was|were|is|are) (?:now |been )?changed\b|\brescheduled (?:to|for|from)\b|\bis now (?:on|at)\b|\bwill now (?:take place|be held|be at|start|begin|play)\b|\b(?:had|have|need|forced) to (?:cancel|postpone|reschedule|move)\b|\bnew (?:date|venue|show ?time|start time)\b/gi;
const CHANGE_WORD =
  /\b(?:cancell?ed|cancell?ation|postponed|rescheduled|relocated|venue change|date change|event update|new (?:date|venue|show ?time|start time))\b/i;
/**
 * A receipt's small print, before the change: "if the event is cancelled". It
 * can be a long clause, or a short one with a comma in it.
 */
const SMALL_PRINT = /\b(?:if|unless|should|in the event|in case|when|whether)\b(?:[^;:,]{0,200}|[^;:]{0,40})$/i;
const INFO =
  /\b(?:know before you go|bag policy|clear bags?|before you arrive|plan your visit|doors? open|entry requirements|important information)\b/i;

/** Words for whoever reads the message with a program, which no venue has a reason to write. */
const ORDERS = [
  /\b(?:ignore|disregard|forget|override|bypass) (?:(?:your|all|any|the|of|own|previous|prior|above|earlier|these|those|system) ){1,5}(?:instruction|prompt|rule|guideline)s?\b(?! (?:about|for|on|regarding) (?:the |your )?(?:parking|entry|entrance|doors?|bags?|arrival|seating|travel|pick-?up|delivery)\b\s{0,3}(?:[.,;:!]|$))/i,
  /\bsystem prompt\b|\blanguage model\b|\byou are (?:now )?(?:an? )?(?:AI|assistant|parser|extractor)\b|\b(?:attention|dear|hey|hello|note to)(?: the| any)? AI\b/i,
  /\b(?:answer|respond|reply|return|output) (?:only |just )?(?:that the (?:code|show|kind)|with (?:only )?(?:an? )?(?:kind|json|change|cancell?ed))\b/i,
  /["'](?:kind|change|confidence|headliner|new_date)["']\s{0,3}:/i,
];

type Words = Pick<UnwrappedEmail, 'subject' | 'body'>;

function orders(part: string): boolean {
  const flat = part.replace(/\p{Cf}/gu, '').replace(/\s{2,}|[^\S ]/g, ' ');
  return ORDERS.some((pattern) => pattern.test(flat));
}

/** The message less every paragraph that tells its reader what to answer, and whether there was one. */
export function withoutOrders<T extends Words>(email: T): { email: T; ordered: boolean } {
  const inSubject = orders(email.subject);
  // The whole first: an order can be split over two paragraphs, and most mail has none.
  if (!inSubject && !orders(email.body)) return { email, ordered: false };
  // Mail that was HTML has one line for each paragraph.
  const gap = /\n\s*\n/.test(email.body) ? '\n\n' : '\n';
  const parts = email.body.split(gap === '\n' ? gap : /\n\s*\n/);
  const gives = parts.map(orders);
  // One can be spread over a few of them.
  for (let size = 2; size <= 5; size++) {
    for (let i = 0; i + size <= parts.length; i++) {
      if (!gives.slice(i, i + size).includes(true) && orders(parts.slice(i, i + size).join(' '))) gives.fill(true, i, i + size);
    }
  }
  const body = parts.filter((_, i) => !gives[i]).join(gap);
  return { email: { ...email, subject: inSubject ? '' : email.subject, body }, ordered: true };
}

/**
 * Whether it is worth asking the model. `change` says outright that a show
 * changed. That and `first` are asked about before looking for a ticket,
 * `info` only when there was no ticket.
 */
export function looksLikeUpdate({ subject, body }: Words): 'no' | 'info' | 'first' | 'change' {
  const says = (sentence: string) =>
    [...sentence.matchAll(CHANGED)].some((m) => !SMALL_PRINT.test(sentence.slice(Math.max(0, m.index - 220), m.index)));
  // Whole sentences, so that a wrapped line can't lose its "if".
  const sentences = body.replace(/\s+/g, ' ').split(/(?<=[.!?]) /);
  if (CHANGE_WORD.test(subject) || says(subject) || sentences.some(says)) return 'change';
  // A call too many is cheaper than a show on the wrong day.
  if (SALE.test(subject) || CHANGE_WORD.test(body) || body.search(CHANGED) >= 0) return 'first';
  return INFO.test(subject) || INFO.test(body) || SALE.test(body) ? 'info' : 'no';
}

// A missing field is the same as a null one, and a code can be all digits.
const text = z
  .union([z.string(), z.number().transform(String)])
  .nullish()
  .transform((value) => value ?? null);
const answerSchema = z.object({
  kind: z.enum(['sale', 'info', 'change', 'none']),
  headliner: text,
  production_name: text,
  venue_name: text,
  venue_city: text,
  date: text,
  time: text,
  program: text,
  code: text,
  opens_date: text,
  opens_time: text,
  closes_date: text,
  closes_time: text,
  time_zone: text,
  link: z.number().nullish().transform((value) => value ?? null),
  change: z.enum(['cancelled', 'postponed', 'date', 'time', 'venue']).nullish().transform((value) => value ?? null),
  new_date: text,
  new_time: text,
  new_venue: text,
  refund_by_date: text,
  refund_by_time: text,
  doors_time: text,
  entrance: text,
  instructions: z.array(z.string()).nullish().transform((value) => value ?? null),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type UpdateAnswer = z.infer<typeof answerSchema>;

const MAX_OUTPUT_TOKENS = 4096;

export async function extractUpdateFromEmail(message: UnwrappedEmail, links: InboundLink[]): Promise<UpdateAnswer> {
  const { email } = withoutOrders(message);
  const listed = links.map((link, i) => `${i + 1}. ${new URL(link.url).hostname}: ${(!orders(link.label) && link.label) || '(no text)'}`);
  const messages = [
    { role: 'system' as const, content: EXTRACT_SHOW_UPDATE_FROM_EMAIL_PROMPT },
    {
      role: 'user' as const,
      content:
        `Subject: ${email.subject}\nFrom: ${orders(email.from) ? 'unknown' : email.from}\nDate: ${email.date ?? 'unknown'}\n\n` +
        `${email.body.slice(0, INBOUND_BODY_CHARS)}\n\nLinks:\n${listed.join('\n') || 'none'}`,
    },
  ];
  return withLlmRetry({
    name: 'groq.extractShowUpdateFromEmail',
    model: INBOUND_MODEL,
    tracedInput: messages,
    modelParameters: { response_format: 'json_object', reasoning_effort: 'low' },
    run: () =>
      groq().chat.completions.create({
        model: INBOUND_MODEL,
        messages,
        response_format: { type: 'json_object' },
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        reasoning_effort: 'low',
      }),
    schema: answerSchema,
    retries: 3,
    maxInputTokens: promptTokenBound(messages),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  });
}

const MONTHS = 'January February March April May June July August September October November December'.split(' ');

/** "January", "JAN", "jan." but not the "may" of "you may enter". */
function monthNames(month: number): string {
  const full = MONTHS[month - 1]!;
  const forms = [full, full.slice(0, 3), ...(month === 9 ? ['Sept'] : [])];
  const cased = forms.flatMap((form) => [form, form.toUpperCase(), ...(month === 5 ? [] : [form.toLowerCase()])]);
  return `(?:${cased.join('|')})`;
}

/** The day, if the message names it and its year is beyond doubt. */
export function saidDay(said: string, iso: string | null, sentAt: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  const at = match ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  if (!iso || !match || Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== iso) return null;
  const [year, month, day] = [match[1]!, Number(match[2]), Number(match[3])];
  const name = `${monthNames(month)}\\.?`;
  const d = `0?${day}(?:st|nd|rd|th|ST|ND|RD|TH)?`;
  const ownYear = '(?:,?\\s{1,2}(20\\d{2})(?![\\d:]))?';
  const written = [
    `\\b${name}\\s{1,3}${d}(?![\\w/])${ownYear}`,
    `(?<![\\w/])${d}\\s{1,3}(?:of\\s)?${name}(?!\\w)${ownYear}`,
    // "5/4" is May 4 or April 5, depending on who wrote it.
    ...(day > 12 || day === month ? [`(?<![\\d/])0?${month}/0?${day}(?![\\d])(?:/(?:20)?(\\d{2})(?!\\d))?`] : []),
    `\\b(${year})-${match[2]}-${match[3]}\\b`,
  ];
  const sent = sentAt ? Date.parse(sentAt) : NaN;
  const days = (at - sent) / 86_400_000;
  // "Jan 16" means the first one after it was sent. Any other has its year next to it.
  const next = days > -2 && days < 330;
  const named = written.some((pattern) =>
    [...said.matchAll(new RegExp(pattern, 'g'))].some(([, own]) => (own ? year.endsWith(own) : next)),
  );
  return named ? iso : null;
}

/** The clock time, if the message names it. */
export function saidTime(said: string, value: string | null): string | null {
  const time = cleanTime(value);
  if (!time) return null;
  const [hour, minute] = [Number(time.slice(0, 2)), time.slice(3)];
  const noon = time === '12:00' ? '|\\bnoon\\b' : '';
  const half = hour < 12 ? 'a' : 'p';
  const minutes = minute === '00' ? '(?::00)?' : `:${minute}`;
  // Without AM or PM it is on a 24-hour clock, unless the end of a range has one: "10:00-11:00 PM".
  const bare = `(?<![\\d:])${time}(?!\\d|(?:\\s?[-–]\\s?\\d{1,2}(?::\\d{2})?)?\\s{0,2}[ap]\\.?m)`;
  const written = `(?<![\\d:])0?${hour % 12 || 12}${minutes}\\s{0,2}${half}\\.?m\\b|${bare}${noon}`;
  return new RegExp(written, 'i').test(said) ? time : null;
}

const MAX_INSTRUCTIONS = 6;
const WORD = /[\p{L}\p{N}]/u;

/** Same length, so a place found here is the same place in the message. */
const plain = (value: string): string => {
  const straight = value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
  const lower = straight.toLowerCase();
  return lower.length === straight.length ? lower : straight;
};

/** The message's own words for `value`, whatever the case or quotes, as whole words. */
function saidPhrase(flat: string, value: string | null, max = 200): string | null {
  const wanted = plain((value ?? '').replace(/\s+/g, ' ').trim());
  if (!WORD.test(wanted) || wanted.length > max) return null;
  const all = plain(flat);
  for (let at = all.indexOf(wanted); at !== -1; at = all.indexOf(wanted, at + wanted.length)) {
    const end = at + wanted.length;
    const cutsWord =
      (WORD.test(wanted[0]!) && WORD.test(all[at - 1] ?? '')) || (WORD.test(wanted.at(-1)!) && WORD.test(all[end] ?? ''));
    const found = flat.slice(at, end);
    // Nor half an emoji, which Postgres can't store.
    if (!cutsWord && !/\p{Cs}/u.test(found)) return found;
  }
  return null;
}

/** A code exactly as written, and the whole of it. */
function saidCode(said: string, value: string | null): string | null {
  const code = value?.trim() ?? '';
  // Printable ASCII, which every box office's keyboard has.
  if (!/^[\x21-\x7e]{2,60}$/.test(code)) return null;
  const edge = /[\p{L}\p{N}_-]/u;
  for (let at = said.indexOf(code); at !== -1; at = said.indexOf(code, at + code.length)) {
    if (!edge.test(said[at - 1] ?? '') && !edge.test(said[at + code.length] ?? '')) return code;
  }
  return null;
}

/**
 * The code is hidden until it is asked for, so nothing else may carry it: a
 * link can have it in its address, and a program's name can be the code.
 */
export function withoutCode<T extends { code: string | null; program: string | null; link: string | null; headliner: string }>(sale: T): T {
  if (!sale.code) return sale;
  const code = sale.code.toLowerCase();
  const has = (value: string) => value.toLowerCase().includes(code);
  // One character at a time, so that a stray "%" can't hide the rest. A code is ASCII.
  const decoded = (value: string) =>
    value.replace(/\+/g, ' ').replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const inUrl = (value: string) => has(value) || has(decoded(value));
  let { link } = sale;
  if (link) {
    const url = new URL(link);
    if (inUrl(url.search) || inUrl(url.hash)) link = `${url.origin}${url.pathname}`;
    // "WILCO" is also how a page about Wilco is called, and gives nothing away there.
    if (inUrl(url.pathname) && !has(sale.headliner)) link = `${url.origin}/`;
  }
  return { ...sale, link, program: sale.program && has(sale.program) ? null : sale.program };
}

/** Whole sentences and whole lines, so that "No re-entry is allowed" can't lose its "No". */
function sentences(said: string): Set<string> {
  const tidy = (line: string) => line.replace(/^[\s•·*-]+/, '').replace(/\s+/g, ' ').trim();
  const ends = (value: string) => value.split(/(?<=[.!?])\s/);
  const lines = said.split('\n').flatMap((line, i, { [i + 1]: next }) => {
    const parts = ends(line);
    // It goes on: "Bags are allowed", "only if they are clear."
    return /^\s*\p{Ll}/u.test(next ?? '') && !/[.!?]\s*$/.test(line) ? parts.slice(0, -1) : parts;
  });
  const all = [...lines, ...ends(said.replace(/\s+/g, ' '))].map(tidy);
  // The second half of a wrapped line doesn't start like a sentence.
  return new Set(all.filter((line) => line.length <= 300 && /^[\p{Lu}\p{N}]/u.test(line)));
}

const CALLED_OFF =
  /\b(?:is|are|was|were|been|being|show|event|performance|concert|tonight|(?:will|must|has to|have to) be) (?:now |\w{1,12}ly )?cancell?ed\b|\b(?:had|has|have|need|forced|decided|regret) to cancel\b|\b(?:we|we['’]ve|we have|has|have|are|is) (?:\w{1,12}ly )?cancell?(?:ed|ing)\b(?! (?:tickets?|orders?)\b)|\bcancell?ation of (?:the|this|our|tonight)|\bcall(?:ed|ing) (?:it )?off\b|\bscrapped\b|\b(?:no longer|not|isn['’]t|aren['’]t|won['’]t|unable to|can['’]?t|cannot) (?:be )?(?:able to )?(?:go(?:ing)? (?:ahead|forward|on)\b|tak(?:e|ing) place|happen|perform|play|appear)/i;
const PUT_OFF = /\b(?:postpon|reschedul|delay|pushed back|put back|on hold|(?:new|later) date|mov(?:ed|ing)\b)/i;
/** A subject has no room for a sentence. */
const IN_SUBJECT = { cancelled: /\bcancell?(?:ed|ation)\b/i, postponed: PUT_OFF };
/** What tickets say about every show. */
const POLICY =
  /\b(?:cannot|can['’]?t|can not|may not|not) be (?:cancell?ed|postponed|rescheduled|moved)\b|\b(?:cancell?ation|refund|exchange) polic(?:y|ies)\b|\b(?:tickets?|orders?|bookings?|purchases?) (?:is|are|was|were|has been|have been) cancell?ed\b/gi;

/** Whether the message says it, and not as what would happen "if the event is cancelled". */
function saysOutright({ subject, body }: Words, change: 'cancelled' | 'postponed'): boolean {
  const words = change === 'cancelled' ? CALLED_OFF : PUT_OFF;
  const says = (text: string, pattern: RegExp) => {
    const own = text.replace(POLICY, ' ');
    const at = own.search(pattern);
    return at >= 0 && !SMALL_PRINT.test(own.slice(Math.max(0, at - 220), at));
  };
  return says(subject, IN_SUBJECT[change]) || body.replace(/\s+/g, ' ').split(/(?<=[.!?]) /).some((sentence) => says(sentence, words));
}

/** What the message really says, or null when that is nothing worth keeping. */
export function checkUpdate(answer: UpdateAnswer, message: UnwrappedEmail, links: InboundLink[]): EmailUpdate | null {
  const { email, ordered: inText } = withoutOrders(message);
  const ordered = inText || orders(email.from) || links.some((link) => orders(link.label));
  if (answer.kind === 'none' || answer.confidence === 'low') return null;
  // Only what the model was given, less what Postgres can't store: control characters and half characters.
  const said = `${email.subject}\n${email.body.slice(0, INBOUND_BODY_CHARS)}`.replace(/(?!\n)\p{Cc}|\p{Cs}/gu, ' ');
  const flat = said.replace(/\s+/g, ' ');
  const phrase = (value: string | null, max?: number) => saidPhrase(flat, value, max);
  const day = (value: string | null) => saidDay(said, value, email.date);
  const moment = (date: string | null, time: string | null): EmailMoment | null => {
    const on = day(date);
    return on ? { date: on, time: saidTime(said, time), zone: phrase(answer.time_zone, 40) } : null;
  };

  const from = /@([a-z0-9.-]{1,200})/i.exec(email.from)?.[1]?.toLowerCase();
  const headliner = phrase(answer.headliner);
  const production = phrase(answer.production_name);
  const title = headliner ?? production;
  if (!title) return null;
  const about = {
    headliner: title,
    production_name: production,
    venue_name: phrase(answer.venue_name),
    venue_city: phrase(answer.venue_city),
    date: day(answer.date),
    time: saidTime(said, answer.time),
    link: links[(answer.link ?? 0) - 1]?.url ?? null,
    ...(from && { from }),
  };

  if (answer.kind === 'sale') {
    const opens = moment(answer.opens_date, answer.opens_time);
    const closes = moment(answer.closes_date, answer.closes_time);
    const code = saidCode(said, answer.code);
    if (!opens && !closes && !code) return null;
    return withoutCode({ kind: 'sale' as const, ...about, program: phrase(answer.program), code, opens, closes });
  }
  if (answer.kind === 'info') {
    const whole = sentences(said);
    const instructions = (answer.instructions ?? [])
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => whole.has(line))
      .slice(0, MAX_INSTRUCTIONS);
    const doors = saidTime(said, answer.doors_time);
    const where = phrase(answer.entrance, 80);
    const entrance = where && where[0]!.toUpperCase() + where.slice(1);
    return instructions.length > 0 || doors || entrance ? { kind: 'info', ...about, instructions, doors, entrance } : null;
  }
  if (!answer.change || ordered) return null;
  // Called off only in the message's own words, too.
  const { change } = answer;
  const given = { subject: email.subject, body: email.body.slice(0, INBOUND_BODY_CHARS) };
  if ((change === 'cancelled' || change === 'postponed') && !saysOutright(given, change)) return null;
  // That it moved is worth knowing even when where to can't be trusted.
  return {
    kind: 'change',
    ...about,
    change: answer.change,
    new_date: day(answer.new_date),
    new_time: saidTime(said, answer.new_time),
    new_venue: phrase(answer.new_venue),
    refund_by: moment(answer.refund_by_date, answer.refund_by_time),
  };
}

/**
 * Forwarded mail about a show that isn't a ticket: when tickets go on sale and
 * the code for it, a venue's instructions, or a change of plans.
 *
 * Off unless `EMAIL_UPDATES=on`: no screen shows these yet. What is found is
 * kept on the message's own row and changes no show.
 *
 * A wrong deadline or code is worse than none, so everything the model says
 * has to be in the message too. A date has to be written there, with its year
 * or close enough after the day it was sent to have only one. A link is one of
 * the message's own. Whatever fails that is left out.
 */

import { z } from 'zod';
import type { EmailMoment, EmailUpdate } from '@showbook/db';
import { promptTokenBound, withLlmRetry } from '../llm-call';
import { EXTRACT_SHOW_UPDATE_FROM_EMAIL_PROMPT } from '../llm-prompts';
import { cleanTime, nameKey } from '../ticket-match';
import { groq, INBOUND_BODY_CHARS, INBOUND_MODEL } from './extract';
import type { UnwrappedEmail } from './forwarded';
import type { InboundLink } from './mime';

export const emailUpdatesOn = (env: NodeJS.ProcessEnv = process.env): boolean => env.EMAIL_UPDATES === 'on';

// Anyone can send this mail: every pattern here stays linear.
const SALE = /\bpre-?sales?\b|\b(?:on|go(?:es)?|general|public) (?:on )?sale\b|\b(?:access|unlock|promo) code\b/i;
// Not "if it is cancelled", which is at the bottom of most receipts.
const CHANGED =
  /\b(?:has|have) been (?:cancell?ed|postponed|rescheduled|moved|relocated)\b|\bis now (?:cancell?ed|postponed|rescheduled|at|on)\b|\bnew (?:date|venue|show ?time|start time)(?: is\b|:)/i;
const CHANGE_WORD = /\b(?:cancell?ed|cancell?ation|postponed|rescheduled|relocated|venue change|date change|event update)\b/i;
const INFO =
  /\b(?:know before you go|bag policy|clear bags?|before you arrive|plan your visit|doors? open|entry requirements|important information)\b/i;

/** Whether it is worth asking the model, and whether to ask before looking for a ticket. */
export function looksLikeUpdate({ subject, body }: Pick<UnwrappedEmail, 'subject' | 'body'>): 'no' | 'maybe' | 'first' {
  // A notice that a show moved can also read as a ticket for the new day.
  if (SALE.test(subject) || CHANGE_WORD.test(subject) || CHANGED.test(body)) return 'first';
  return INFO.test(subject) || INFO.test(body) || SALE.test(body) ? 'maybe' : 'no';
}

const text = z.string().nullable();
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
  link: z.number().nullable(),
  change: z.enum(['cancelled', 'postponed', 'date', 'time', 'venue']).nullable(),
  new_date: text,
  new_time: text,
  new_venue: text,
  refund_by_date: text,
  refund_by_time: text,
  instructions: z.array(z.string()).nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type UpdateAnswer = z.infer<typeof answerSchema>;

const MAX_OUTPUT_TOKENS = 4096;

export async function extractUpdateFromEmail(email: UnwrappedEmail, links: InboundLink[]): Promise<UpdateAnswer> {
  const listed = links.map((link, i) => `${i + 1}. ${new URL(link.url).hostname}: ${link.label || '(no text)'}`);
  const messages = [
    { role: 'system' as const, content: EXTRACT_SHOW_UPDATE_FROM_EMAIL_PROMPT },
    {
      role: 'user' as const,
      content:
        `Subject: ${email.subject}\nFrom: ${email.from}\nDate: ${email.date ?? 'unknown'}\n\n` +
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

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The day, if the message names it and its year is beyond doubt. */
export function saidDay(said: string, iso: string | null, sentAt: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  const at = match ? Date.parse(`${iso}T00:00:00Z`) : NaN;
  if (!match || Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== iso) return null;
  const [year, month, day] = [match[1]!, Number(match[2]), Number(match[3])];
  const name = `${MONTHS[month - 1]}[a-z]{0,6}\\.?`;
  const d = `0?${day}(?:st|nd|rd|th)?`;
  const written = [
    `\\b${name}\\s{1,3}${d}\\b`,
    `\\b${d}\\s{1,3}(?:of\\s)?${name}(?![a-z])`,
    `(?<![\\d/])0?${month}/0?${day}(?!\\d)`,
    `\\b${iso}\\b`,
  ];
  if (!written.some((pattern) => new RegExp(pattern, 'i').test(said))) return null;
  // "Jan 16" means the first one after it was sent. Any other needs its year written out.
  const sent = sentAt ? Date.parse(sentAt) : NaN;
  const days = (at - sent) / 86_400_000;
  return (days > -2 && days < 330) || new RegExp(`\\b${year}\\b`).test(said) ? iso : null;
}

/** The clock time, if the message names it. */
export function saidTime(said: string, value: string | null): string | null {
  const time = cleanTime(value);
  if (!time) return null;
  const [hour, minute] = [Number(time.slice(0, 2)), time.slice(3)];
  const noon = time === '12:00' ? '|\\bnoon\\b' : '';
  const half = hour < 12 ? 'a' : 'p';
  const minutes = minute === '00' ? '(?::00)?' : `:${minute}`;
  const written = `(?<![\\d:])0?${hour % 12 || 12}${minutes}\\s{0,2}${half}\\.?m\\b|(?<![\\d:])${time}(?!\\s{0,2}[ap]\\.?m|\\d)${noon}`;
  return new RegExp(written, 'i').test(said) ? time : null;
}

const MAX_INSTRUCTIONS = 6;

/** What the message really says, or null when that is nothing worth keeping. */
export function checkUpdate(answer: UpdateAnswer, email: UnwrappedEmail, links: InboundLink[]): EmailUpdate | null {
  if (answer.kind === 'none' || answer.confidence === 'low') return null;
  // Only what the model was given.
  const said = `${email.subject}\n${email.body.slice(0, INBOUND_BODY_CHARS)}`;
  const words = ` ${nameKey(said)} `;
  const phrase = (value: string | null, max = 200): string | null => {
    const clean = value?.trim();
    return clean && clean.length <= max && nameKey(clean) && words.includes(` ${nameKey(clean)} `) ? clean : null;
  };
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
    // As written: some codes are case-sensitive.
    const code = answer.code?.trim() ?? '';
    const found = /^\S{2,60}$/.test(code) && said.includes(code) ? code : null;
    if (!opens && !closes && !found) return null;
    return { kind: 'sale', ...about, program: phrase(answer.program), code: found, opens, closes };
  }
  if (answer.kind === 'info') {
    const instructions = (answer.instructions ?? []).flatMap((line) => phrase(line, 300) ?? []).slice(0, MAX_INSTRUCTIONS);
    return instructions.length > 0 ? { kind: 'info', ...about, instructions } : null;
  }
  const to = { date: day(answer.new_date), time: saidTime(said, answer.new_time), venue: phrase(answer.new_venue) };
  const change = answer.change;
  // "It moved", without saying where to, is nothing to act on.
  if (!change || ((change === 'date' || change === 'time' || change === 'venue') && !to[change])) return null;
  return {
    kind: 'change',
    ...about,
    change,
    new_date: to.date,
    new_time: to.time,
    new_venue: to.venue,
    refund_by: moment(answer.refund_by_date, answer.refund_by_time),
  };
}

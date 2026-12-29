/**
 * The client side of the per-user daily cost cap: reading the typed
 * `data.dailyLimit` off an error, the user copy, the no-retry rule, and
 * dedupe. The no-retry rule is covered in trpc-retry.test.ts.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_LIMIT_TITLE,
  DailyLimitReachedError,
  createDailyLimitToastGate,
  dailyLimitCopy,
  formatResetTime,
  getDailyLimit,
  parseDailyLimit,
  dailyLimitToastText,
  type DailyLimitInfo,
  type DailyLimitKind,
} from '../daily-limit';

const RESET = '2026-12-13T00:00:00.000Z';
// Noon in New York on the 12th; the reset is 7:00 PM that same day.
const NOW = new Date('2026-12-12T17:00:00.000Z');
const NY = { locale: 'en-US', timeZone: 'America/New_York' };

function trpcError(dailyLimit: unknown, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error('Daily limit reached for venue search. It resets at midnight UTC.'), {
    data: { code: 'TOO_MANY_REQUESTS', httpStatus: 429, dailyLimit, ...extra },
  });
}

describe('getDailyLimit', () => {
  it('reads the limit off a tRPC client error', () => {
    assert.deepEqual(getDailyLimit(trpcError({ limit: 'places', resetsAt: RESET })), {
      limit: 'places',
      resetsAt: RESET,
    });
  });

  it('is null for a plain per-minute rate limit', () => {
    assert.equal(getDailyLimit(trpcError(null)), null);
  });

  it('is null for anything that is not a daily-limit error', () => {
    for (const value of [null, undefined, 'boom', 42, new Error('x'), {}, { data: null }, { data: 'x' }]) {
      assert.equal(getDailyLimit(value), null);
    }
  });

  it('rejects an unknown kind or a malformed payload', () => {
    assert.equal(getDailyLimit(trpcError({ limit: 'weekly', resetsAt: RESET })), null);
    assert.equal(getDailyLimit(trpcError({ limit: 'ai' })), null);
    assert.equal(getDailyLimit(trpcError({ limit: 7, resetsAt: RESET })), null);
    assert.equal(getDailyLimit(trpcError('places')), null);
  });

  it('reads a DailyLimitReachedError from a REST call', () => {
    const err = new DailyLimitReachedError({ limit: 'ai', resetsAt: RESET }, NOW);
    assert.deepEqual(getDailyLimit(err), { limit: 'ai', resetsAt: RESET });
    assert.equal(err.name, 'DailyLimitReachedError');
    assert.match(err.message, /AI-assisted features are paused until/);
  });
});

describe('parseDailyLimit', () => {
  it('accepts the JSON body shape of the Gmail scan 429', () => {
    assert.deepEqual(parseDailyLimit({ limit: 'spend', resetsAt: RESET }), {
      limit: 'spend',
      resetsAt: RESET,
    });
  });

  it('is null for a missing or wrong-typed value', () => {
    assert.equal(parseDailyLimit(undefined), null);
    assert.equal(parseDailyLimit(null), null);
    assert.equal(parseDailyLimit('spend'), null);
    assert.equal(parseDailyLimit({ limit: 'spend', resetsAt: 12 }), null);
  });
});

describe('formatResetTime', () => {
  it('gives the reset in the reader\'s local time', () => {
    assert.equal(formatResetTime(RESET, NOW, NY), '7:00 PM');
  });

  it('says "tomorrow" when the reset falls on the next local day', () => {
    // Sydney: the next UTC midnight is 11:00 AM on the 13th, and it is
    // already 4:00 AM on the 13th at 17:00 UTC, so it is the same day.
    assert.equal(formatResetTime(RESET, NOW, { locale: 'en-US', timeZone: 'Australia/Sydney' }), '11:00 AM');
    // Earlier, at 10:00 PM Sydney time on the 12th, it is tomorrow.
    const earlier = new Date('2026-12-12T11:00:00.000Z');
    assert.equal(
      formatResetTime(RESET, earlier, { locale: 'en-US', timeZone: 'Australia/Sydney' }),
      '11:00 AM tomorrow',
    );
  });

  it('does not say "tomorrow" for a reset already in the past', () => {
    const later = new Date('2026-12-14T17:00:00.000Z');
    assert.equal(formatResetTime(RESET, later, NY), '7:00 PM');
  });

  it('is null for an unreadable date', () => {
    assert.equal(formatResetTime('not a date', NOW, NY), null);
  });

  it('falls back to the device clock when Intl cannot format', () => {
    // An unknown zone makes Intl throw, as Hermes can without full data.
    const out = formatResetTime(RESET, NOW, { locale: 'en-US', timeZone: 'Not/AZone' });
    assert.match(out ?? '', /^(1[0-2]|[1-9]):[0-5]\d (AM|PM)( tomorrow)?$/);
    const reset = new Date(RESET);
    const sameDay =
      reset.getFullYear() === NOW.getFullYear() &&
      reset.getMonth() === NOW.getMonth() &&
      reset.getDate() === NOW.getDate();
    assert.equal(/tomorrow$/.test(out ?? ''), !sameDay);
  });

  it('compares calendar days on the device clock when no zone is given', () => {
    const reset = new Date(2026, 11, 13, 9, 30);
    const sameDay = new Date(2026, 11, 13, 8, 0);
    const dayBefore = new Date(2026, 11, 12, 22, 0);
    assert.doesNotMatch(formatResetTime(reset.toISOString(), sameDay, { locale: 'en-US' }) ?? '', /tomorrow/);
    assert.match(formatResetTime(reset.toISOString(), dayBefore, { locale: 'en-US' }) ?? '', /tomorrow$/);
  });
});

describe('dailyLimitCopy', () => {
  const copy = (limit: DailyLimitKind) => dailyLimitCopy({ limit, resetsAt: RESET }, NOW, NY);

  it('uses one title for every kind', () => {
    for (const kind of ['spend', 'places', 'ai', 'ticketmaster', 'setlistfm', 'deployment'] as const) {
      assert.equal(copy(kind).title, DAILY_LIMIT_TITLE);
      assert.equal(copy(kind).title, 'Daily limit reached');
    }
  });

  it('says what is paused and when it comes back', () => {
    assert.equal(copy('places').body, 'Venue search is paused until 7:00 PM.');
    assert.equal(
      copy('spend').body,
      "You've used today's allowance for venue search and AI features. It resets at 7:00 PM.",
    );
    assert.equal(copy('ai').body, 'AI-assisted features are paused until 7:00 PM.');
    assert.equal(copy('ticketmaster').body, 'Ticketmaster lookups are paused until 7:00 PM.');
    assert.equal(copy('setlistfm').body, 'Setlist lookups are paused until 7:00 PM.');
    assert.equal(
      copy('deployment').body,
      'Showbook has hit its daily limit for paid lookups. It resets at 7:00 PM.',
    );
  });

  it('has no exclamation marks, emoji or em dashes', () => {
    for (const kind of ['spend', 'places', 'ai', 'ticketmaster', 'setlistfm', 'deployment'] as const) {
      const { title, body } = copy(kind);
      assert.doesNotMatch(`${title} ${body}`, /[!—–]|\p{Extended_Pictographic}/u);
    }
  });

  it('falls back to "midnight UTC" when the reset time is unreadable', () => {
    const info: DailyLimitInfo = { limit: 'places', resetsAt: 'garbage' };
    assert.equal(dailyLimitCopy(info, NOW, NY).body, 'Venue search is paused until midnight UTC.');
  });

  it('defaults to the current time and the runtime locale', () => {
    assert.match(dailyLimitCopy({ limit: 'ai', resetsAt: RESET }).body, /^AI-assisted features are paused until .+\.$/);
  });
});

describe('dailyLimitToastText', () => {
  it('joins the title and the body into one line', () => {
    assert.equal(
      dailyLimitToastText({ limit: 'places', resetsAt: RESET }, NOW, NY),
      'Daily limit reached. Venue search is paused until 7:00 PM.',
    );
    assert.match(
      dailyLimitToastText({ limit: 'ai', resetsAt: RESET }),
      /^Daily limit reached\. AI-assisted features are paused until .+\.$/,
    );
  });
});

describe('createDailyLimitToastGate', () => {
  it('allows one toast per limit kind per minute', () => {
    let t = 1_000;
    const allow = createDailyLimitToastGate(60_000, () => t);
    assert.equal(allow('places'), true);
    assert.equal(allow('places'), false);
    // A different kind has its own window.
    assert.equal(allow('ai'), true);
    t += 59_999;
    assert.equal(allow('places'), false);
    t += 1;
    assert.equal(allow('places'), true);
    assert.equal(allow('ai'), true);
  });

  it('defaults to a one-minute window on the wall clock', () => {
    const allow = createDailyLimitToastGate();
    assert.equal(allow('spend'), true);
    assert.equal(allow('spend'), false);
  });
});

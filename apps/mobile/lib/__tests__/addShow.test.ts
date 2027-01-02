import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addSaveLabel,
  applyChatParse,
  applyTmMatch,
  chatThreadMaxHeight,
  dateStatus,
  clientToday,
  describeFill,
  formPatchFromParams,
  formValuesFromParams,
  hasTicketsForCreate,
  paramString,
  parsePerformersJson,
  validateShowForm,
  walletSourceRefs,
  type ChatParse,
} from '../addShow';
import { emptyShowFormValues } from '../showForm';
import type { TmChatMatch } from '../chat-tm-match';

// Late evening local time: a UTC comparison would already be tomorrow
// west of UTC, so these pin the local-calendar-day behaviour.
const NOW = new Date(2026, 11, 9, 22, 30);

let ids = 0;
const rowId = () => `row-${++ids}`;

const parse = (overrides: Partial<ChatParse> = {}): ChatParse => ({
  headliner: null,
  venue_hint: null,
  date_hint: null,
  seat_hint: null,
  kind_hint: null,
  ...overrides,
});

describe('dateStatus', () => {
  it('sends a future date to Upcoming', () => {
    assert.deepEqual(dateStatus('2027-02-07', NOW), {
      timing: 'upcoming',
      line: 'in 60 days → Upcoming',
    });
  });

  it('treats today as upcoming', () => {
    assert.equal(dateStatus('2026-12-09', NOW).line, 'today → Upcoming');
  });

  it('sends a past date to the Logbook', () => {
    assert.deepEqual(dateStatus('2023-11-01', NOW), {
      timing: 'past',
      line: '3 years ago → Logbook',
    });
  });

  it('normalizes free-text dates before classifying', () => {
    assert.equal(dateStatus('Aug 5, 2018', NOW).timing, 'past');
  });

  it('prompts while the date is empty or partial', () => {
    assert.deepEqual(dateStatus('', NOW), {
      timing: null,
      line: 'Logbook or Upcoming, from the date',
    });
    assert.equal(dateStatus('2027-0', NOW).timing, null);
  });
});

describe('addSaveLabel', () => {
  it('names the destination', () => {
    assert.equal(addSaveLabel('2027-02-07', NOW), 'Add to Upcoming');
    assert.equal(addSaveLabel('8/5/2018', NOW), 'Add to Logbook');
  });

  it('falls back with no usable date', () => {
    assert.equal(addSaveLabel('', NOW), 'Add show');
    assert.equal(addSaveLabel('soon', NOW), 'Add show');
  });
});

describe('hasTicketsForCreate', () => {
  it('passes the answer through for an upcoming date', () => {
    assert.equal(hasTicketsForCreate('2027-02-07', true, NOW), true);
    assert.equal(hasTicketsForCreate('2027-02-07', false, NOW), false);
  });

  it('sends nothing for a past or missing date', () => {
    assert.equal(hasTicketsForCreate('2020-01-01', true, NOW), undefined);
    assert.equal(hasTicketsForCreate('', false, NOW), undefined);
  });
});

describe('validateShowForm', () => {
  it('passes a complete form and canonicalizes dates', () => {
    const result = validateShowForm(
      emptyShowFormValues({
        title: 'Wolf Parade',
        venueQuery: 'Castro Theatre',
        date: 'Feb 7, 2027',
      }),
      NOW,
    );
    assert.deepEqual(result.errors, {});
    assert.equal(result.date, '2027-02-07');
  });

  it('refuses a number of tickets it cannot save, and takes an empty one', () => {
    const problem = (ticketCount: string) =>
      validateShowForm(emptyShowFormValues({ ticketCount }), NOW).errors.ticketCount;
    for (const bad of ['0', '2.5', '-1', '1000', 'two']) assert.ok(problem(bad), bad);
    for (const good of ['', ' 2 ', '999']) assert.equal(problem(good), undefined, good);
  });

  it('flags missing fields with a kind-specific title noun', () => {
    const { errors } = validateShowForm(emptyShowFormValues({ kind: 'theatre' }), NOW);
    assert.equal(errors.title, 'Add a production name');
    assert.equal(errors.venue, 'Pick or enter a venue');
    assert.match(errors.date ?? '', /Aug 5, 2018/);
    assert.equal(
      validateShowForm(emptyShowFormValues({ kind: 'festival' }), NOW).errors.title,
      'Add a festival name',
    );
    assert.equal(validateShowForm(emptyShowFormValues(), NOW).errors.title, 'Add an artist');
  });

  it('flags a price it cannot read', () => {
    const errors = (pricePaid: string) =>
      validateShowForm(emptyShowFormValues({ pricePaid }), NOW).errors.pricePaid;
    assert.equal(errors(''), undefined);
    assert.equal(errors('45,50'), undefined);
    assert.ok(errors('forty'));
  });

  it('accepts a resolved venue without a query', () => {
    const { errors } = validateShowForm(
      emptyShowFormValues({ venue: { name: 'Greek', city: 'Berkeley' } }),
      NOW,
    );
    assert.equal(errors.venue, undefined);
  });

  it('checks a festival end date only when one is given', () => {
    const base = { kind: 'festival' as const, title: 'Outside Lands', venueQuery: 'GGP', date: '2027-08-08' };
    // The server refuses these too, so they get a field error here.
    assert.match(
      validateShowForm(emptyShowFormValues({ ...base, endDate: '2020-01-01' }), NOW).errors.endDate ?? '',
      /on or after/i,
    );
    assert.match(
      validateShowForm(emptyShowFormValues({ ...base, date: '1800-01-01' }), NOW).errors.date ?? '',
      /1900/,
    );
    assert.equal(validateShowForm(emptyShowFormValues(base), NOW).errors.endDate, undefined);
    assert.match(
      validateShowForm(emptyShowFormValues({ ...base, endDate: 'later' }), NOW).errors.endDate ?? '',
      /Aug 5, 2018/,
    );
    assert.equal(
      validateShowForm(emptyShowFormValues({ ...base, endDate: '2027-08-10' }), NOW).errors.endDate,
      undefined,
    );
  });
});

describe('paramString', () => {
  it('takes the first array entry and defaults to empty', () => {
    assert.equal(paramString(['a', 'b']), 'a');
    assert.equal(paramString([]), '');
    assert.equal(paramString(undefined), '');
    assert.equal(paramString('x'), 'x');
  });
});

describe('parsePerformersJson', () => {
  it('decodes rows and skips junk', () => {
    const rows = parsePerformersJson(
      JSON.stringify([
        { name: 'Act A', role: 'headliner', tmAttractionId: 't1', imageUrl: 'a.jpg' },
        { name: 'Act B', tier: 'support', musicbrainzId: 'mb' },
        { name: '' },
        null,
        'nope',
      ]),
      rowId,
    );
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.tier, 'headliner');
    assert.equal(rows[0]!.tmAttractionId, 't1');
    assert.equal(rows[1]!.tier, 'support');
    assert.equal(rows[1]!.musicbrainzId, 'mb');
  });

  it('returns an empty lineup for malformed or non-array payloads', () => {
    assert.deepEqual(parsePerformersJson('', rowId), []);
    assert.deepEqual(parsePerformersJson('{', rowId), []);
    assert.deepEqual(parsePerformersJson('{"name":"x"}', rowId), []);
  });
});

describe('formPatchFromParams / formValuesFromParams', () => {
  it('returns an empty patch for no params', () => {
    assert.deepEqual(formPatchFromParams({}, rowId), {});
    assert.deepEqual(formValuesFromParams({}, rowId), emptyShowFormValues());
  });

  it('seeds a resolved venue when a city comes with the name', () => {
    const values = formValuesFromParams(
      {
        kindHint: 'comedy',
        headliner: 'John Mulaney',
        venueHint: 'Beacon Theatre',
        venueCity: 'New York',
        dateHint: '8/5/2027',
        seatHint: 'Orch C 12',
      },
      rowId,
    );
    assert.equal(values.kind, 'comedy');
    assert.equal(values.title, 'John Mulaney');
    assert.deepEqual(values.venue, { name: 'Beacon Theatre', city: 'New York' });
    assert.equal(values.venueQuery, 'Beacon Theatre');
    assert.equal(values.date, '2027-08-05');
    assert.equal(values.seat, 'Orch C 12');
  });

  it('treats a bare venue name as a query and ignores an unknown kind', () => {
    const patch = formPatchFromParams({ venueHint: 'The Greek', kindHint: 'film' }, rowId);
    assert.equal(patch.venue, null);
    assert.equal(patch.venueQuery, 'The Greek');
    assert.equal(patch.kind, undefined);
  });

  it('carries a festival end date and lineup', () => {
    const patch = formPatchFromParams(
      {
        kindHint: 'festival',
        endDateHint: '2027-08-10',
        performersJson: JSON.stringify([{ name: 'Act A' }]),
      },
      rowId,
    );
    assert.equal(patch.endDate, '2027-08-10');
    assert.equal(patch.performers?.length, 1);
  });
});

describe('applyChatParse', () => {
  it('overwrites parsed fields and leaves the rest', () => {
    const before = emptyShowFormValues({
      title: 'Old',
      venue: { name: 'Old Venue', city: 'Somewhere' },
      venueQuery: 'Old Venue',
      notes: 'keep me',
      pricePaid: '40',
    });
    const fill = applyChatParse(
      before,
      parse({
        headliner: 'Wolf Parade',
        venue_hint: 'Castro Theatre',
        date_hint: 'February 7, 2027',
        seat_hint: 'GA',
        kind_hint: 'concert',
      }),
    );
    assert.deepEqual(fill.filled, ['kind', 'title', 'venue', 'date', 'seat']);
    assert.equal(fill.values.title, 'Wolf Parade');
    assert.equal(fill.values.venueQuery, 'Castro Theatre');
    assert.equal(fill.values.venue, null);
    assert.equal(fill.values.date, '2027-02-07');
    assert.equal(fill.values.seat, 'GA');
    assert.equal(fill.values.notes, 'keep me');
    assert.equal(fill.values.pricePaid, '40');
    assert.equal(before.title, 'Old', 'does not mutate the input');
  });

  it('keeps an existing date when the parsed one is not a real date', () => {
    const fill = applyChatParse(
      emptyShowFormValues({ date: '2027-02-07' }),
      parse({ headliner: 'X', date_hint: 'next Friday' }),
    );
    assert.equal(fill.values.date, '2027-02-07');
    assert.deepEqual(fill.filled, ['title']);
  });

  it('ignores an unknown kind and blank strings', () => {
    const fill = applyChatParse(
      emptyShowFormValues({ kind: 'theatre' }),
      parse({ headliner: '  ', kind_hint: 'film', venue_hint: ' ', seat_hint: '' }),
    );
    assert.equal(fill.values.kind, 'theatre');
    assert.deepEqual(fill.filled, []);
  });
});

describe('describeFill', () => {
  const NOW = new Date(2026, 11, 9, 12);

  it('lists what it filled, where it goes, and what is left', () => {
    const p = parse({
      headliner: 'Wolf Parade',
      venue_hint: 'Castro Theatre',
      date_hint: '2027-02-07',
      seat_hint: 'GA',
    });
    assert.equal(
      describeFill(p, applyChatParse(emptyShowFormValues(), p), NOW),
      'Filled in the form: Wolf Parade · Castro Theatre · 2027-02-07 · seat GA. ' +
        "That's in 60 days, so it goes to Upcoming. " +
        'Pick the matching venue in the form. Check the rest, then save.',
    );
  });

  it('says a past date goes to the Logbook', () => {
    const p = parse({ headliner: 'Wolf Parade', date_hint: '2026-12-06' });
    assert.match(
      describeFill(p, applyChatParse(emptyShowFormValues(), p), NOW),
      /That's 3 days ago, so it goes to Logbook\./,
    );
  });

  it('sends the local calendar day', () => {
    assert.match(clientToday(), /^\d{4}-\d{2}-\d{2}$/);
  });

  it('asks for a date when none was caught', () => {
    const p = parse({ headliner: 'Wolf Parade' });
    assert.equal(
      describeFill(p, applyChatParse(emptyShowFormValues(), p)),
      "Filled in the form: Wolf Parade. I didn't catch a date, so add that too. Check the rest, then save.",
    );
  });

  it('asks who is playing without a headliner', () => {
    const p = parse({ date_hint: '2027-02-07' });
    assert.match(describeFill(p, applyChatParse(emptyShowFormValues(), p)), /^Who's playing\?/);
  });
});

describe('applyTmMatch', () => {
  const match = (overrides: Partial<TmChatMatch> = {}): TmChatMatch => ({
    tmEventId: 'tm-1',
    name: 'Wolf Parade',
    date: '2027-02-07',
    venueName: 'Castro Theatre',
    venueCity: 'San Francisco',
    kind: 'concert',
    performers: [
      { name: 'Wolf Parade', tmAttractionId: 'a1', imageUrl: null },
      { name: 'Opener', tmAttractionId: 'a2', imageUrl: null },
    ],
    ...overrides,
  });

  it('fills venue, date and lineup and keeps the seat', () => {
    const { values, message } = applyTmMatch(
      emptyShowFormValues({ seat: 'GA', title: 'wolf parade' }),
      match(),
      rowId,
    );
    assert.equal(values.title, 'Wolf Parade');
    assert.deepEqual(values.venue, { name: 'Castro Theatre', city: 'San Francisco' });
    assert.equal(values.date, '2027-02-07');
    assert.equal(values.seat, 'GA');
    assert.deepEqual(
      values.performers.map((p) => p.name),
      ['Opener'],
    );
    assert.equal(
      message,
      'Filled in Wolf Parade · Castro Theatre · 2027-02-07 from Ticketmaster. Check the rest, then save.',
    );
  });

  it('copes with an event that has no venue', () => {
    const { message } = applyTmMatch(
      emptyShowFormValues(),
      match({ venueName: null, venueCity: null, date: '' }),
      rowId,
    );
    assert.equal(message, 'Filled in Wolf Parade from Ticketmaster. Check the rest, then save.');
  });
});

describe('chatThreadMaxHeight', () => {
  it('uses 45% of the screen with the keyboard down', () => {
    assert.equal(chatThreadMaxHeight(874, 0), 393);
  });
  it('shrinks so the composer stays above the keyboard', () => {
    // iPhone 17: 874pt tall, 336pt keyboard.
    assert.equal(chatThreadMaxHeight(874, 336), 238);
  });
  it('never goes below a few lines on a small screen', () => {
    assert.equal(chatThreadMaxHeight(667, 260), 136);
  });
  it('keeps the 45% cap on a tall screen with the keyboard up', () => {
    assert.equal(chatThreadMaxHeight(1366, 400), 615);
  });
});

describe('a festival being added while it is on', () => {
  // NOW is 2026-12-09.
  it('goes to Upcoming until its last day has passed', () => {
    assert.equal(dateStatus('2026-12-08', NOW, '2026-12-10').line, 'on now → Upcoming');
    assert.equal(addSaveLabel('2026-12-08', NOW, '2026-12-10'), 'Add to Upcoming');
    assert.equal(hasTicketsForCreate('2026-12-08', true, NOW, '2026-12-10'), true);
    assert.equal(dateStatus('2026-12-06', NOW, '2026-12-08').timing, 'past');
  });
});

describe('walletSourceRefs', () => {
  const pass = { serialNumber: 'w1', passTypeIdentifier: '', date: '2026-12-20', startTime: '19:30' };
  const wallet = { passTypeIdentifier: null, serialNumber: 'w1', importedAt: NOW.toISOString() };

  it("sends the start with the pass's own day only", () => {
    assert.deepEqual(walletSourceRefs(pass, '2026-12-20', NOW), { wallet, startTime: '19:30' });
    assert.deepEqual(walletSourceRefs(pass, '2026-12-21', NOW), { wallet });
    assert.deepEqual(walletSourceRefs({ ...pass, startTime: '' }, '2026-12-20', NOW), { wallet });
  });
});

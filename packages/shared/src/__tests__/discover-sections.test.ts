import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRODUCTIONS,
  feedDayHeading,
  feedRowWords,
  feedSections,
  isOnDay,
  isProduction,
  nextDay,
  pickedDay,
  runRangeWords,
  onSaleDay,
  stripDayWords,
  unsaidDates,
  stripDays,
  type FeedRowInput,
} from '../discover-sections';

const TODAY = '2027-02-05';
const row = (over: Partial<FeedRowInput> & { id?: string } = {}): FeedRowInput & { id: string } => ({
  id: 'x',
  kind: 'concert',
  showDate: '2027-02-06',
  onSaleStatus: 'on_sale',
  ...over,
});
const run = (start: string, end: string, dates: string[] | null, over: Partial<FeedRowInput> & { id?: string } = {}) =>
  row({ showDate: start, runStartDate: start, runEndDate: end, performanceDates: dates, ...over });
const ids = (sections: { key: string; items: { id: string }[] }[]) =>
  sections.map((s) => [s.key, s.items.map((i) => i.id).join()]);

const RENT = run('2026-12-11', '2027-02-06', null, { id: 'rent', kind: 'theatre' });
const AWAY = run('2027-02-19', '2027-03-21', ['2027-02-19', '2027-02-20', '2027-03-21'], { id: 'away', kind: 'theatre' });
const COMIC = run('2027-02-01', '2027-02-13', ['2027-02-01', '2027-02-07', '2027-02-13'], { id: 'comic', kind: 'comedy' });
const BAND = row({ id: 'band' });
const LATE = row({ id: 'late', showDate: '2027-02-20' });

describe('feedSections', () => {
  const feed = [RENT, COMIC, BAND, AWAY, LATE];

  it('puts productions first, then each day in order', () => {
    assert.deepEqual(ids(feedSections(feed, TODAY)), [
      [PRODUCTIONS, 'rent,away'],
      ['2027-02-06', 'band'],
      // Its next night, not today and not the night it opened.
      ['2027-02-07', 'comic'],
      ['2027-02-20', 'late'],
    ]);
  });

  it('turns the days round for latest first, and keeps productions on top', () => {
    assert.deepEqual(
      feedSections(feed, TODAY, null, true).map((s) => s.key),
      [PRODUCTIONS, '2027-02-20', '2027-02-07', '2027-02-06'],
    );
  });

  it('keeps only what is on the picked day, productions included', () => {
    assert.deepEqual(ids(feedSections(feed, TODAY, '2027-02-20')), [['2027-02-20', 'away,late']]);
    // Rent's nights aren't known, so any day of its run may be one.
    assert.deepEqual(ids(feedSections(feed, TODAY, '2027-02-06')), [['2027-02-06', 'rent,band']]);
    assert.deepEqual(feedSections(feed, TODAY, '2027-02-22'), []);
    assert.deepEqual(feedSections([], TODAY), []);
  });

  it('only a play, or what a venue lists itself, is a production', () => {
    assert.equal(isProduction(COMIC), false);
    assert.equal(isProduction({ ...COMIC, listing: { performances: 2, room: null } }), true);
    assert.equal(isProduction(row({ kind: 'theatre' })), false);
  });

  it('knows a run under way with no dates only as today', () => {
    assert.equal(nextDay(RENT, TODAY), TODAY);
    assert.equal(isOnDay(RENT, '2027-02-07'), false);
  });
});

describe('the day strip', () => {
  it('has the next days with something on', () => {
    assert.deepEqual(stripDays([RENT, COMIC, AWAY, LATE, BAND], TODAY, null, 4), [
      '2027-02-06', '2027-02-07', '2027-02-13', '2027-02-19',
    ]);
  });

  it('makes room for a day picked in the calendar', () => {
    assert.deepEqual(stripDays([COMIC, AWAY], TODAY, '2027-04-01', 3), ['2027-02-07', '2027-02-13', '2027-04-01']);
    assert.deepEqual(stripDays([COMIC, AWAY], TODAY, '2027-02-06', 3), ['2027-02-06', '2027-02-07', '2027-02-13']);
    assert.deepEqual(stripDays([COMIC], TODAY, '2027-02-13', 3), ['2027-02-07', '2027-02-13']);
  });

  it('takes a day from the address only when it is one, and still to come', () => {
    assert.equal(pickedDay('2027-02-06', TODAY), '2027-02-06');
    assert.equal(pickedDay(TODAY, TODAY), TODAY);
    for (const raw of [null, '', '2027-02-04', '2027-02-30', '2027-13-01', 'tomorrow', '2027-02-06T10:00']) {
      assert.equal(pickedDay(raw, TODAY), null, String(raw));
    }
  });

  it('names a day by what shows, then in full', () => {
    assert.deepEqual(stripDayWords('2027-02-13', TODAY), { top: 'Sat', num: '13', label: 'Sat 13, Saturday, February 13' });
    assert.equal(stripDayWords(TODAY, TODAY).label, 'Today 5, Friday, February 5');
    assert.equal(feedDayHeading('2027-02-06'), 'Sat, Feb 6, 2027');
  });
});

describe('unsaidDates', () => {
  const day = (iso: string) => ({ start: iso, end: iso });
  it('gives the day or the run, and never what the row says already', () => {
    assert.deepEqual(unsaidDates(row(), TODAY), day(row().showDate));
    assert.deepEqual(unsaidDates(COMIC, TODAY), { start: COMIC.runStartDate, end: COMIC.runEndDate });
    // One night left is a show like any other, whatever the run was.
    assert.deepEqual(unsaidDates({ ...COMIC, performanceDates: ['2027-02-01', '2027-02-13'] }, '2027-02-10'), day('2027-02-13'));
    // Its words are the range already.
    assert.equal(unsaidDates({ ...COMIC, performanceDates: null }, TODAY), null);
    assert.equal(unsaidDates(RENT, TODAY), null);
  });
});

describe('feedRowWords', () => {
  const line = (a: FeedRowInput) => {
    const { lead, tone, rest } = feedRowWords(a, TODAY);
    return `${lead} · ${rest} (${tone})`;
  };

  it('a show: how it sells and when it starts, never a made-up time', () => {
    assert.equal(line(row({ startTime: '20:00', timeZone: 'America/Los_Angeles' })), 'On sale · 8 PM PT (positive)');
    assert.equal(line(row({ startTime: '19:30' })), 'On sale · 7:30 PM (positive)');
    assert.equal(line(row()), 'On sale · Concert (positive)');
    assert.equal(line(row({ kind: 'unknown', onSaleStatus: 'sold_out' })), 'Sold out · Show (danger)');
    assert.equal(line(row({ onSaleStatus: 'cancelled' })), 'Cancelled · Concert (danger)');
  });

  it('a sale still to come leads, and a past one is not news', () => {
    const announced = row({ onSaleStatus: 'announced', startTime: '19:00', timeZone: 'America/Los_Angeles' });
    assert.equal(line({ ...announced, onSaleDate: '2027-02-08T18:00:00Z' }), 'Sale Feb 8 · Show 7 PM PT (accent)');
    assert.equal(line({ ...announced, onSaleDate: new Date('2028-01-08T18:00:00Z') }), 'Sale Jan 8, 2028 · Show 7 PM PT (accent)');
    assert.equal(line({ ...announced, onSaleDate: '2027-02-05T18:00:00Z' }), 'Sale today · Show 7 PM PT (accent)');
    assert.equal(line({ ...announced, onSaleDate: '2027-02-01T18:00:00Z' }), 'Announced · 7 PM PT (neutral)');
    assert.equal(line({ ...announced, onSaleDate: 'soon' }), 'Announced · 7 PM PT (neutral)');
    assert.equal(line(row({ onSaleStatus: 'presale', onSaleDate: '2027-02-08T18:00:00Z' })), 'Presale, sale Feb 8 · Concert (accent)');
    assert.equal(line(row({ onSaleDate: '2027-02-08T18:00:00Z' })), 'On sale · Concert (positive)');
  });

  it('takes the sale day from the venue, not from UTC', () => {
    // 5 PM in San Francisco on the 5th.
    const evening = row({ onSaleStatus: 'announced', onSaleDate: '2027-02-06T01:00:00Z' });
    assert.equal(line({ ...evening, venue: { timeZone: 'America/Los_Angeles' } }), 'Sale today · Concert (accent)');
    assert.equal(line(evening), 'Sale today · Concert (accent)');
    assert.equal(line({ ...evening, venue: { timeZone: 'Europe/London' } }), 'Sale Feb 6 · Concert (accent)');
    assert.equal(onSaleDay('2027-02-06', 'America/Los_Angeles'), '2027-02-06');
    assert.equal(onSaleDay('soon', null), null);
  });

  it('gives in words what only the color says', () => {
    assert.equal(feedRowWords(RENT, TODAY).unsaid, 'On sale');
    assert.equal(feedRowWords({ ...RENT, onSaleStatus: 'sold_out' }, TODAY).unsaid, undefined);
    assert.equal(feedRowWords(BAND, TODAY).unsaid, undefined);
  });

  it('an act on for a few nights counts the ones left', () => {
    assert.equal(line(COMIC), 'On sale · 2 dates (positive)');
    assert.equal(line({ ...COMIC, performanceDates: ['2027-02-13'] }), 'On sale · Comedy (positive)');
    assert.equal(line({ ...COMIC, performanceDates: null }), 'On sale · Feb 1 – Feb 13, 2027 (positive)');
  });

  it('a production leads with its dates while it is on sale', () => {
    assert.equal(line({ ...AWAY, listing: { performances: 17, room: null } }), 'Feb 19 – Mar 21, 2027 · 17 performances (positive)');
    assert.equal(line(AWAY), 'Feb 19 – Mar 21, 2027 · 3 dates (positive)');
    assert.equal(line(RENT), 'Dec 11, 2026 – Feb 6, 2027 · Run only (positive)');
    assert.equal(line({ ...RENT, onSaleStatus: 'sold_out' }), 'Sold out · Dec 11, 2026 – Feb 6, 2027 (danger)');
    assert.equal(line({ ...AWAY, onSaleStatus: 'announced', onSaleDate: '2027-02-08T18:00:00Z' }), 'Sale Feb 8 · Feb 19 – Mar 21, 2027 · 3 dates (accent)');
    assert.equal(runRangeWords('2027-02-19', '2027-03-21'), 'Feb 19 – Mar 21, 2027');
  });
});

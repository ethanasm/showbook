import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOnSaleDate, readTmListing, type TMEvent } from '../ticketmaster';

const event = (over: Partial<TMEvent> = {}): TMEvent => ({
  id: 'e1',
  name: 'A band',
  url: 'https://www.ticketmaster.com/a-band-san-francisco-california-03-12-2027/event/1C00',
  dates: {
    start: { localDate: '2027-03-12', localTime: '20:00:00' },
    timezone: 'America/Los_Angeles',
    status: { code: 'offsale' },
  },
  ...over,
});
const sales = (value: TMEvent['sales']) => readTmListing(event({ sales: value }))!.sales;

describe('readTmListing', () => {
  it('reads the public sale and every presale', () => {
    const listing = readTmListing(
      event({
        sales: {
          public: { startDateTime: '2027-01-15T18:00:00Z', endDateTime: '2027-03-13T04:00:00Z', startTBD: false },
          presales: [
            { name: ' Artist Presale ', startDateTime: '2027-01-13T18:00:00Z', endDateTime: '2027-01-15T06:00:00Z', url: 'https://example.com/p' },
            { startDateTime: '2027-01-14T18:00:00Z', url: 'javascript:alert(1)' },
          ],
        },
      }),
    )!;
    assert.deepEqual(listing, {
      eventId: 'e1',
      localDate: '2027-03-12',
      dateSettled: true,
      venue: null,
      localTime: '20:00:00',
      timeZone: 'America/Los_Angeles',
      endsAt: null,
      status: 'scheduled',
      sourceStatus: 'offsale',
      ticketUrl: event().url,
      sales: [
        { kind: 'public', name: null, startsAt: new Date('2027-01-15T18:00:00Z'), endsAt: new Date('2027-03-13T04:00:00Z'), url: null },
        { kind: 'presale', name: 'Artist Presale', startsAt: new Date('2027-01-13T18:00:00Z'), endsAt: new Date('2027-01-15T06:00:00Z'), url: 'https://example.com/p' },
        { kind: 'presale', name: null, startsAt: new Date('2027-01-14T18:00:00Z'), endsAt: null, url: null },
      ],
    });
  });

  it('keeps a sale that is still to be announced, without its placeholder time', () => {
    assert.deepEqual(sales({ public: { startDateTime: '1900-01-01T06:00:00Z', startTBD: true } }), [
      { kind: 'public', name: null, startsAt: null, endsAt: null, url: null },
    ]);
  });

  it("keeps a listed sale without a time that can't be this show's", () => {
    const starts = (value: TMEvent['sales']) => sales(value)!.map((sale) => sale.startsAt);
    assert.deepEqual(starts({ public: { startDateTime: '1900-01-01T06:00:00Z' }, presales: [{ startDateTime: '2009-05-01T17:00:00Z' }, { startDateTime: 'soon' }] }), [null, null, null]);
    assert.deepEqual(starts({ public: {}, presales: [{}] }), [null, null]);
    assert.deepEqual(starts({ public: { startDateTime: '2027-01-15T18:00:00Z', startTBA: true } }), [null]);
    assert.equal(sales({ public: { startDateTime: '2027-01-15T18:00:00Z', endDateTime: '2027-01-15T18:00:00Z' } })![0]!.endsAt, null);
  });

  it('takes no sale that opens after the show, so none can be reminded about', () => {
    assert.deepEqual(
      sales({
        public: { startDateTime: '9999-12-30T08:00:00Z', endDateTime: '9999-12-31T08:00:00Z' },
        presales: [{ startDateTime: '2027-03-15T18:00:00Z' }, { startDateTime: '2027-03-12T23:00:00Z', endDateTime: '2027-03-14T08:00:00Z' }],
      })!.map((sale) => [sale.startsAt?.toISOString() ?? null, sale.endsAt?.toISOString() ?? null]),
      [[null, null], [null, null], ['2027-03-12T23:00:00.000Z', '2027-03-14T08:00:00.000Z']],
    );
  });

  it("ends the show's day at the venue's midnight, for a sale and a presale", () => {
    /** Whether a sale at that time is believed, by both readers. */
    const taken = (localDate: string, startDateTime: string, timezone?: string, venueZone?: string, code = 'onsale', location?: { latitude: string; longitude: string }) => {
      const read = event({
        dates: { start: { localDate }, timezone, status: { code } },
        sales: { public: { startDateTime }, presales: [{ name: 'Fans', startDateTime }] },
        _embedded: { venues: [{ id: 'v', name: 'Hall', timezone: venueZone, location }] },
      });
      const [first, presale] = readTmListing(read)!.sales!;
      const answers = [first!.startsAt, presale!.startsAt, parseOnSaleDate(read)].map((time) => time !== null);
      assert.equal(new Set(answers).size, 1, String(answers));
      return answers[0];
    };
    const LA = 'America/Los_Angeles';
    assert.deepEqual(['2027-01-19T07:59:00Z', '2027-01-19T08:00:00Z', '2027-01-19T08:01:00Z'].map((t) => taken('2027-01-18', t, LA)), [true, false, false]);
    // The clocks go forward on March 14, so that day ends an hour sooner than the one before.
    assert.deepEqual(['2027-03-14T07:59:00Z', '2027-03-14T08:01:00Z'].map((t) => taken('2027-03-13', t, LA)), [true, false]);
    assert.deepEqual(['2027-03-15T06:59:00Z', '2027-03-15T07:01:00Z'].map((t) => taken('2027-03-14', t, LA)), [true, false]);
    assert.deepEqual(['2027-01-18T12:59:00Z', '2027-01-18T13:01:00Z'].map((t) => taken('2027-01-18', t, 'Australia/Sydney')), [true, false]);
    assert.equal(taken('2027-01-18', '2027-01-19T08:01:00Z', undefined, LA), false, "the venue's zone does too");
    const offZone = (latitude: string, longitude: string) => taken('2027-01-18', '2027-01-19T08:01:00Z', undefined, undefined, 'onsale', { latitude, longitude });
    assert.deepEqual([offZone('37.77', '-122.42'), offZone('0', '0'), offZone('north', '999')], [false, true, true], 'or where it is');
    assert.deepEqual(['2027-01-19T11:59:00Z', '2027-01-19T12:01:00Z'].map((t) => taken('2027-01-18', t, 'Nowhere/Here')), [true, false], 'over everywhere, without a zone');
    assert.equal(taken('2027-01-18', '2027-01-19T08:01:00Z', LA, undefined, 'postponed'), true);
  });

  it('tells no sales from no word about sales', () => {
    assert.deepEqual(sales({}), []);
    assert.equal(sales(undefined), null);
  });

  it("doesn't take a time that isn't settled", () => {
    const at = (start: Partial<TMEvent['dates']['start']>, rest: Partial<TMEvent['dates']> = {}) =>
      readTmListing(event({ dates: { start: { localDate: '2027-03-12', localTime: '20:00:00', ...start }, ...rest } }))!;
    assert.equal(at({ timeTBA: true }).localTime, null);
    assert.equal(at({ noSpecificTime: true }).localTime, null);
    assert.equal(at({ dateTBA: true }).status, 'postponed');
    assert.equal(at({}, { end: { dateTime: '2027-03-13T07:00:00Z', approximate: true } }).endsAt, null);
    assert.deepEqual(at({}, { end: { dateTime: '2027-03-13T07:00:00Z' } }).endsAt, new Date('2027-03-13T07:00:00Z'));
  });

  it('reads the status, and leaves out a resale link', () => {
    const coded = (code: string) => readTmListing(event({ dates: { ...event().dates, status: { code } } }))!.status;
    assert.deepEqual(['onsale', 'rescheduled', 'postponed', 'canceled'].map(coded), ['scheduled', 'scheduled', 'postponed', 'cancelled']);
    assert.equal(readTmListing(event({ url: 'https://www.ticketmaster.com/event/Z7r9jZ1A' }))!.ticketUrl, null);
  });

  it('skips an event without a date', () => {
    assert.equal(readTmListing(event({ dates: { start: {} as never } })), null);
  });
});

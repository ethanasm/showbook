import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readTmListing, type TMEvent } from '../ticketmaster';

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

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseMoment, parseProductionPage, withCalendar } from '../listings/parse';
import { readsListings } from '../listings/sources';

const PAGE = 'https://venue.test/event/play/';
const LA = 'America/Los_Angeles';
const page = (...blocks: unknown[]) =>
  `<title>Play – Venue</title><meta property="og:title" content="Play &amp; Music">${blocks
    .map((b) => `<script type="application/ld+json">${typeof b === 'string' ? b : JSON.stringify(b)}</script>`)
    .join('')}`;
const event = (startDate: string, extra: object = {}) => ({ '@type': 'Event', name: 'Play', startDate, ...extra });
const parse = (...blocks: unknown[]) => parseProductionPage(page(...blocks), PAGE, LA).performances;

describe('parseMoment', () => {
  it('reads a time with an offset, one without, and a day', () => {
    assert.deepEqual(parseMoment('2027-03-14T14:00:00-07:00', LA), {
      localDate: '2027-03-14', localTime: '14:00', at: new Date('2027-03-14T21:00:00Z'),
    });
    assert.deepEqual(parseMoment('2027-03-13 19:00', LA), {
      localDate: '2027-03-13', localTime: '19:00', at: new Date('2027-03-14T03:00:00Z'),
    });
    assert.deepEqual(parseMoment('2027-02-20', LA), { localDate: '2027-02-20', localTime: null, at: null });
    assert.equal(parseMoment('2027-02-21T03:00:00Z', LA)?.localDate, '2027-02-20');
    assert.equal(parseMoment('2027-02-20T19:00:00-0800', LA)?.localTime, '19:00');
  });

  it('refuses what is not a date', () => {
    for (const value of ['0000-01-01T00:00:00Z', '2027-02-30', '2027-02-20T27:00', 'Feb 20, 2027', '', null, 20270220]) {
      assert.equal(parseMoment(value, LA), null, String(value));
    }
  });
});

describe('parseProductionPage', () => {
  it('finds events in arrays, graphs, subtypes and series, once each', () => {
    const found = parse(
      [event('2027-02-19T19:00:00-08:00'), event('2027-02-19T19:00:00-08:00')],
      { '@graph': [{ '@type': 'WebPage' }, { ...event('2027-02-20T13:00:00-08:00'), '@type': ['TheaterEvent'] }] },
      { ...event('2027-02-20'), '@type': 'EventSeries', subEvent: [event('2027-02-20T19:00:00-08:00')] },
    );
    assert.deepEqual(found.map((p) => p.sourceId), ['start:2027-02-19T19:00', 'start:2027-02-20T13:00', 'start:2027-02-20T19:00']);
  });

  it('keeps the room and the status, and takes the title from the page', () => {
    const parsed = parseProductionPage(
      page(
        event('2027-02-19T19:00:00-08:00', { location: { name: 'Small \u0000 Room' }, eventStatus: 'https://schema.org/EventCancelled' }),
        event('2027-02-20T19:00:00-08:00', { eventStatus: 'EventPostponed' }),
        event('2027-02-21T19:00:00-08:00', { eventStatus: 'https://schema.org/EventRescheduled' }),
      ),
      PAGE,
      LA,
    );
    assert.equal(parsed.title, 'Play & Music');
    assert.equal(parsed.performances[0]!.room, 'Small Room');
    assert.deepEqual(parsed.performances.map((p) => p.status), ['cancelled', 'postponed', 'scheduled']);
  });

  it('reads a published sale date, and never makes up a link', () => {
    const [none, later, day, early, script] = parse(
      event('2027-02-19T19:00:00-08:00'),
      event('2027-02-20T19:00:00-08:00', { offers: [{ url: '/buy/1', validFrom: '2027-01-15T10:00:00-08:00' }] }),
      event('2027-02-21T19:00:00-08:00', { offers: { url: 'https://t.test/2', availabilityStarts: '2027-01-15' } }),
      event('2027-02-22T19:00:00-08:00', { offers: { url: 'https://t.test/3', availability: 'https://schema.org/PreSale' } }),
      event('2027-02-23T19:00:00-08:00', { offers: { url: 'javascript:alert(1)' } }),
    );
    assert.deepEqual([none!.ticketUrl, none!.saleStartsAt, none!.salesOpened], [null, null, null]);
    assert.equal(later!.ticketUrl, 'https://venue.test/buy/1');
    assert.equal(later!.saleStartsAt?.toISOString(), '2027-01-15T18:00:00.000Z');
    assert.equal(day!.saleStartsAt?.toISOString(), '2027-01-15T08:00:00.000Z');
    assert.equal(early!.salesOpened, false);
    assert.equal(script!.ticketUrl, null);
  });

  it('asks only the same site for its calendar', () => {
    const calendar = (url: string) =>
      parseProductionPage(`${page()}<div vem-admin-url="${url}" vem-event="7" vem-calendar-id="3">`, PAGE, LA).calendar;
    assert.deepEqual(calendar('https://venue.test/ajax'), { url: 'https://venue.test/ajax', calendarId: '3', eventId: '7' });
    assert.equal(calendar('https://elsewhere.test/ajax'), null);
  });

  it('skips an empty event block, and refuses broken or endless data', () => {
    assert.equal(parse('', event('2027-02-19')).length, 1);
    assert.throws(() => parse('{broken'), /data is broken/);
    assert.throws(() => parse(Array.from({ length: 501 }, () => event('2027-02-19'))), /more performances/);
  });

  it('refuses a page with no title', () => {
    assert.throws(() => parseProductionPage('<p>Checking your browser</p>', PAGE, LA), /without a title/);
  });
});

describe('withCalendar', () => {
  const at = (iso: string) => String(Date.parse(iso) / 1000);

  it('adds ids and links by start time, and keeps what only one side has', () => {
    const merged = withCalendar(
      parse(event('2027-02-20T13:00:00-08:00', { location: { name: 'Room' } }), event('2027-02-21T14:00:00-08:00'), event('2027-02-23'), event('2027-02-24')),
      JSON.stringify({
        events: [
          { id: 1, start: at('2027-02-20T13:00:00-08:00'), end: false, tickets: 'https://t.test/1', buytext: 'Buy Tickets' },
          { id: '2', start: at('2027-02-20T19:00:00-08:00'), end: at('2027-02-20T21:00:00-08:00'), tickets: 'https://t.test/2', buytext: 'On sale March 1' },
          { id: '3', start: at('2027-02-22T19:00:00-08:00'), tickets: '', buytext: 'Buy Tickets' },
        ],
      }),
      PAGE,
      LA,
    );
    assert.deepEqual(
      merged.map((p) => [p.sourceId, p.localTime, p.room, p.ticketUrl, p.salesOpened]),
      [
        ['1', '13:00', 'Room', 'https://t.test/1', true],
        ['2', '19:00', null, 'https://t.test/2', false],
        ['3', '19:00', null, null, false],
        ['start:2027-02-21T14:00', '14:00', null, null, null],
        ['start:2027-02-23', null, null, null, null],
        ['start:2027-02-24', null, null, null, null],
      ],
    );
    assert.equal(merged[1]!.endsAt?.toISOString(), '2027-02-21T05:00:00.000Z');
  });

  it('believes the button over the offer about sales', () => {
    const start = '2027-02-20T19:00:00-08:00';
    const opened = (buytext: string) =>
      withCalendar(
        parse(event(start, { offers: { url: 'https://t.test/1' } })),
        JSON.stringify({ events: [{ id: 1, start: at(start), tickets: 'https://t.test/1', buytext }] }),
        PAGE,
        LA,
      )[0]!.salesOpened;
    for (const label of ['Buy Tickets', 'Get tickets now', 'Sold Out', '']) assert.equal(opened(label), true, label);
    for (const label of ['On sale March 1', 'Buy tickets from March 1', 'Get notified']) assert.equal(opened(label), false, label);
  });

  it('takes a label it does not know, or no answer, for neither yes nor no', () => {
    const start = '2027-02-20T19:00:00-08:00';
    const opened = (events: object[]) =>
      withCalendar(parse(event(start)), JSON.stringify({ events }), PAGE, LA)[0]!.salesOpened;
    const night = { id: 1, start: at(start), tickets: 'https://t.test/1' };
    assert.equal(opened([{ ...night, buytext: 'Limited Availability' }]), null);
    assert.equal(opened([]), null);
    assert.equal(opened([{ id: 1, start: at(start) }]), false);
  });

  it('refuses an answer that is not a calendar, so nothing is stored from it', () => {
    for (const body of ['0', '<html>', '{"events":[{"id":1}]}']) {
      assert.throws(() => withCalendar([], body, PAGE, LA), /something else/);
    }
  });
});

describe('readsListings', () => {
  it('is on only on the live site, until switched off', () => {
    const on = (env: object) => readsListings(env as NodeJS.ProcessEnv);
    assert.equal(on({ NODE_ENV: 'production' }), true);
    assert.equal(on({ NODE_ENV: 'production', APP_STAGE: 'qa' }), false);
    assert.equal(on({ NODE_ENV: 'production', VENUE_LISTINGS: 'off' }), false);
    assert.equal(on({ NODE_ENV: 'test' }), false);
  });
});

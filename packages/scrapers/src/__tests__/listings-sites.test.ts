import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseRun, parseRunPage } from '../listings/sf-playhouse';
import { isSourceOn, LISTING_SOURCES } from '../listings/sources';
import { dayOf, parseTicketWebList } from '../listings/ticketweb';

const LA = 'America/Los_Angeles';
const NOW = new Date('2027-01-02T20:00:00Z');

describe('a site that says only when a production runs', () => {
  const page = ({ run = 'February 25 – April 3, 2027', room = '<h4 class="location">Creativity Theater</h4>', where = 'Creativity Theater • <a href="https://maps.test">221 4th Street</a> • Yerba Buena Gardens', buy = '<a href="https://tickets.test/1">Buy Tickets</a>' } = {}) => `
    <style>.playdescription h2 { color: #fff }</style><h1>Perfect &amp; Daughter</h1>
    <div class="su-column playdescription"><h2>World premiere</h2><h2>${run}</h2>${room}</div>
    <div class="buytickets">${buy}<p>${where}</p></div>`;

  it('reads the run, the stage and its street', () => {
    assert.deepEqual(parseRunPage(page(), 'https://play.test/x/'), {
      title: 'Perfect & Daughter', runStart: '2027-02-25', runEnd: '2027-04-03', room: 'Creativity Theater', address: '221 4th Street', onSale: true,
    });
    const bare = parseRunPage(page({ room: '', buy: '<a href="/season/">Subscribe</a>' }), 'https://play.test/x/');
    assert.partialDeepStrictEqual(bare, { room: null, address: null, onSale: false });
  });

  it('knows which year a run starts in', () => {
    assert.deepEqual(parseRun('December 11, 2026 – February 6, 2027'), { runStart: '2026-12-11', runEnd: '2027-02-06' });
    assert.deepEqual(parseRun('December 11 - February 6, 2027'), { runStart: '2026-12-11', runEnd: '2027-02-06' });
    assert.deepEqual(parseRun('April 16 – 30, 2027'), { runStart: '2027-04-16', runEnd: '2027-04-30' });
  });

  it('refuses a page without dates it can be sure of', () => {
    for (const run of ['Spring 2027', 'February 30 – April 3, 2027', 'Smarch 1 – April 3, 2027', 'May 1, 2027 – April 3, 2027', 'April 3, 2027']) {
      assert.throws(() => parseRunPage(page({ run }), 'https://play.test/x/'), /without the title or the dates/, run);
    }
  });
});

describe('a club’s list', () => {
  interface Item { title?: string; weekday?: string; date?: string; time?: string; acts?: string[]; label?: string; href?: string; link?: string }
  let n = 0;
  const item = ({ title = 'STS9', weekday = 'Sun', date = '1.17', time = 'Show: 8:00 PM', acts = [], label = 'Buy Tickets', href = 'https://www.ticketweb.com/event/1', link = `/tm-event/${++n}/` }: Item) => `
    <div class="tw-section"><div class="tw-event-item extra">
      <span class="tw-day-of-week">${weekday}</span><span class="tw-event-date">${date}</span>
      <div class="tw-name"><a href="${link}">${title}</a></div>
      <div class="tw-attractions">with ${acts.map((a) => `<span>${a}</span>`).join(', ')}</div>
      <span class="tw-event-time">${time}</span><a class="button tw-buy-tix-btn" href="${href}">${label}</a>
    </div></div>`;
  const parse = (...items: Item[]) => parseTicketWebList(items.map(item).join(''), 'https://club.test/', LA, NOW);
  const one = (i: Item) => parse(i).productions[0]!;

  it('reads the night, its time, the bill and the tickets', () => {
    const { productions, failed } = parse({ link: '/tm-event/sts9/', acts: ['Opener', 'plus special guest (TBD)'] });
    assert.deepEqual(failed, []);
    assert.deepEqual(productions, [{
      url: 'https://club.test/tm-event/sts9/', title: 'STS9', support: ['Opener'], saleState: 'on_sale',
      performances: [{
        sourceId: 'night', localDate: '2027-01-17', localTime: '20:00', startsAt: new Date('2027-01-18T04:00:00Z'), endsAt: null,
        status: 'scheduled', room: null, ticketUrl: 'https://www.ticketweb.com/event/1', saleStartsAt: null, salesOpened: true,
      }],
    }]);
  });

  it('takes the year from the weekday, and refuses a day that fits none', () => {
    assert.equal(dayOf('Sun', '10.17', '2027-01-02'), '2027-10-17');
    assert.equal(dayOf('Thu', '12.31', '2027-01-02'), '2026-12-31', 'just been');
    assert.equal(dayOf('Sat', '1.1', '2027-12-20'), '2028-01-01');
    for (const [weekday, date] of [['Mon', '1.17'], ['Sun', '2.30'], ['Sun', 'TBA'], ['', '1.17']]) {
      assert.equal(dayOf(weekday!, date!, '2027-01-02'), null, `${weekday} ${date}`);
    }
    assert.deepEqual(parse({ weekday: 'Mon', link: '/tm-event/odd/' }), { productions: [], failed: ['https://club.test/tm-event/odd/'] });
  });

  it('leaves the headliner out of the support', () => {
    assert.deepEqual(one({ title: 'Com Truise b2b Matthew Dear', acts: ['Com Truise', 'Matthew Dear', 'Third'] }).support, ['Third']);
    assert.deepEqual(one({ title: 'Yesterday', acts: ['Yes', '!!!'] }).support, ['Yes', '!!!'], 'other names');
  });

  it('tells sold out, not on sale, called off, put off and moved away apart', () => {
    assert.partialDeepStrictEqual(one({ label: 'SOLD OUT' }), { saleState: 'sold_out', performances: [{ salesOpened: true }] });
    assert.partialDeepStrictEqual(one({ label: 'Coming soon' }), { saleState: null, performances: [{ salesOpened: null }] });
    assert.equal(one({ label: 'Cancelled' }).performances[0]!.status, 'cancelled');
    assert.equal(one({ title: 'POSTPONED: STS9' }).performances[0]!.status, 'postponed');
    assert.partialDeepStrictEqual(one({ title: 'strongboi - MOVED TO CASTRO THEATRE' }), { title: 'strongboi', saleState: 'moved', performances: [] });
    assert.partialDeepStrictEqual(one({ label: 'SHOW MOVED TO CASTRO' }), { saleState: 'moved', performances: [] });
    for (const label of ['MOVED TO FEBRUARY 11', 'Moved to Feb. 11th', 'Moved to 2/11', 'moved to Sunday', 'Moved to Thurs, Feb 11', 'Moved to the 11th', 'Moved to 9 PM', 'Moved to a later date', 'Moved to an earlier time', 'Moved to Sunday at 9PM', 'Moved to next Friday', 'Moved to March 2027', 'MOVED TO TBA']) assert.partialDeepStrictEqual(one({ label }), { saleState: null, performances: [{ status: 'scheduled' }] });
    for (const label of ['Moved to Sunset Hall', 'MOVED TO AUGUST HALL', 'Moved to 1015 Folsom', 'Moved to 9th Street Hall', 'Moved to The Chapel']) assert.equal(one({ label }).saleState, 'moved', label);
    assert.deepEqual(parse({ title: 'Lotus Two-Day Pass' }).productions, []);
  });

  it('reads noon, midnight and half hours, and no time at all', () => {
    assert.deepEqual(
      ['Show: 12:00 PM', 'Show: 12:30 AM', 'Doors: 1:00 PM | Show: 2:30 PM', 'Show 7pm', 'Show: 13:00 PM', 'Show: 7:75 PM', 'Show: 0:30 PM', ''].map((time) => one({ time }).performances[0]!.localTime),
      ['12:00', '00:30', '14:30', '19:00', null, null, null, null],
    );
  });

  it('is unreadable without its list', () => {
    assert.throws(() => parse(), /without its list of shows/);
  });
});

it('reads a pilot only where it is named', () => {
  const on = (VENUE_PILOT?: string) => LISTING_SOURCES.filter((s) => isSourceOn(s, { NODE_ENV: 'test', VENUE_PILOT })).map((s) => s.id);
  assert.deepEqual(on(), ['berkeley-playhouse']);
  assert.deepEqual(on('sf-playhouse, the-independent'), ['berkeley-playhouse', 'sf-playhouse', 'the-independent']);
  assert.deepEqual(on('the'), ['berkeley-playhouse']);
});

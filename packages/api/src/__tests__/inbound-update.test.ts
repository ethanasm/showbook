/** What forwarded news about a show keeps (`inbound-email/update.ts`): only what the message says. */

import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { __test } from '../inbound-email/extract';
import { pickLinks } from '../inbound-email/mime';
import {
  checkUpdate,
  emailUpdatesOn,
  extractUpdateFromEmail,
  looksLikeUpdate,
  saidDay,
  saidTime,
  type UpdateAnswer,
} from '../inbound-email/update';

const SENT = 'Mon, 11 Jan 2027 10:00:00 +0000';
const PRESALE = {
  forwarded: false,
  subject: 'Wilco presale starts soon',
  from: 'Fox Theater <news@foxtheater.test>',
  date: SENT,
  body: [
    'Wilco plays Fox Theater, Oakland on Saturday, April 17 at 8 PM.',
    'Artist Presale: Thursday, January 14 at 10 AM PT until Friday, January 15 at 11:59 pm PT.',
    'Use code WiLCO27 to get in.',
  ].join('\n'),
};
const LINKS = [
  { url: 'https://foxtheater.test/wilco', label: 'Get tickets' },
  { url: 'https://foxtheater.test/map', label: 'Directions' },
];

const NOTHING: UpdateAnswer = {
  kind: 'none', headliner: null, production_name: null, venue_name: null, venue_city: null, date: null, time: null,
  program: null, code: null, opens_date: null, opens_time: null, closes_date: null, closes_time: null, time_zone: null,
  link: null, change: null, new_date: null, new_time: null, new_venue: null, refund_by_date: null, refund_by_time: null,
  instructions: null, confidence: 'high',
};
const SALE: UpdateAnswer = {
  ...NOTHING,
  kind: 'sale', headliner: 'Wilco', venue_name: 'Fox Theater', venue_city: 'Oakland', date: '2027-04-17', time: '20:00',
  program: 'Artist Presale', code: 'WiLCO27', opens_date: '2027-01-14', opens_time: '10:00',
  closes_date: '2027-01-15', closes_time: '23:59', time_zone: 'PT', link: 1,
};

describe('looksLikeUpdate', () => {
  const of = (subject: string, body = '') => looksLikeUpdate({ subject, body });
  it('asks first about sales and changes, and last about anything less sure', () => {
    assert.equal(of('Wilco presale starts Thursday'), 'first');
    assert.equal(of('Event update: Wilco'), 'first');
    assert.equal(of('About your tickets', 'Your show has been rescheduled to May 2.'), 'first');
    assert.equal(of('Know before you go'), 'maybe');
    assert.equal(of('See you Saturday', 'Clear bags only.'), 'maybe');
    assert.equal(of('Lunch?', 'Are you free on Friday?'), 'no');
  });

  it("does not take a receipt's small print for a change", () => {
    assert.equal(of('Your order confirmation', 'Section 1. If the event is cancelled, you get a refund.'), 'no');
  });
});

describe('checkUpdate', () => {
  it('keeps what a presale email says', () => {
    assert.deepEqual(checkUpdate(SALE, PRESALE, LINKS), {
      kind: 'sale', headliner: 'Wilco', production_name: null, venue_name: 'Fox Theater', venue_city: 'Oakland',
      date: '2027-04-17', time: '20:00', link: 'https://foxtheater.test/wilco', from: 'foxtheater.test',
      program: 'Artist Presale', code: 'WiLCO27',
      opens: { date: '2027-01-14', time: '10:00', zone: 'PT' },
      closes: { date: '2027-01-15', time: '23:59', zone: 'PT' },
    });
  });

  it('drops what the message does not say', () => {
    const made = checkUpdate(
      { ...SALE, code: 'WILCO27', opens_date: '2027-01-13', closes_time: '22:00', time_zone: 'EST', link: 9,
        venue_name: 'The Fillmore', program: 'Fan Club' },
      PRESALE, LINKS,
    );
    assert.ok(made?.kind === 'sale');
    assert.deepEqual(
      [made.code, made.opens, made.closes, made.link, made.venue_name, made.program],
      [null, null, { date: '2027-01-15', time: null, zone: null }, null, null, null],
    );
  });

  it('keeps nothing when nothing is left, or the show is not named', () => {
    assert.equal(checkUpdate({ ...SALE, code: null, opens_date: null, closes_date: null }, PRESALE, LINKS), null);
    assert.equal(checkUpdate({ ...SALE, headliner: 'Phish' }, PRESALE, LINKS), null);
    assert.equal(checkUpdate({ ...SALE, confidence: 'low' }, PRESALE, LINKS), null);
    assert.equal(checkUpdate(NOTHING, PRESALE, LINKS), null);
  });

  it('keeps instructions only word for word', () => {
    const email = { ...PRESALE, body: 'Wilco on April 17.\nBags must be clear.\nDoors open at 7 PM.' };
    const info = { ...SALE, kind: 'info' as const, instructions: ['Bags must be clear.', 'Bring a photo ID.'] };
    const kept = checkUpdate(info, email, []);
    assert.deepEqual(kept?.kind === 'info' && kept.instructions, ['Bags must be clear.']);
    assert.equal(checkUpdate({ ...info, instructions: ['Bring a photo ID.'] }, email, []), null);
  });

  it('keeps a change with where it went, and a refund deadline only if one is given', () => {
    const email = {
      ...PRESALE,
      body: 'Wilco on April 17 has been rescheduled to May 2 at 7:30 PM. Ask for a refund by February 1, 2027.',
    };
    const moved = {
      ...SALE, kind: 'change' as const, change: 'date' as const, new_date: '2027-05-02', new_time: '19:30',
      refund_by_date: '2027-02-01', refund_by_time: '17:00',
    };
    const kept = checkUpdate(moved, email, []);
    assert.ok(kept?.kind === 'change');
    assert.deepEqual(
      [kept.date, kept.new_date, kept.new_time, kept.refund_by],
      ['2027-04-17', '2027-05-02', '19:30', { date: '2027-02-01', time: null, zone: null }],
    );
    assert.equal(checkUpdate({ ...moved, new_date: '2027-05-03' }, email, []), null);
    const off = checkUpdate({ ...moved, change: 'cancelled', new_date: null, refund_by_date: '2027-03-01' }, email, []);
    assert.ok(off?.kind === 'change' && off.refund_by === null);
  });
});

describe('a day and a time as written', () => {
  it('reads the usual ways to write a day', () => {
    for (const said of ['Jan 14', 'January 14th', '14 January', '14th of Jan.', '1/14', '01/14/2027', '2027-01-14']) {
      assert.equal(saidDay(`Opens ${said}, 10am`, '2027-01-14', SENT), '2027-01-14', said);
    }
    for (const said of ['tomorrow', 'January 4', 'January 140', '11/14', 'on the 14th']) {
      assert.equal(saidDay(`Opens ${said}.`, '2027-01-14', SENT), null, said);
    }
    assert.equal(saidDay('Feb 30', '2027-02-30', SENT), null);
  });

  it('needs the year written out when the day it was sent does not settle it', () => {
    assert.equal(saidDay('March 4', '2027-03-04', null), null);
    assert.equal(saidDay('March 4, 2027', '2027-03-04', null), '2027-03-04');
    assert.equal(saidDay('January 5', '2028-01-05', SENT), null);
    assert.equal(saidDay('January 5', '2027-01-05', SENT), null);
  });

  it('tells morning from evening', () => {
    for (const said of ['10am', '10 AM', '10:00 a.m.', '10:00']) assert.equal(saidTime(`at ${said} PT`, '10:00'), '10:00', said);
    for (const said of ['10pm', '10:00 PM', '10:30 am', '110 am', '']) assert.equal(saidTime(`at ${said}`, '10:00'), null, said);
    assert.equal(saidTime('at noon', '12:00'), '12:00');
    assert.equal(saidTime('at 12:00 AM', '12:00'), null);
    assert.equal(saidTime('10am', 'soon'), null);
  });
});

describe('pickLinks', () => {
  it('takes https links and what they say, without the footer', () => {
    const html =
      '<a class="b" href="https://a.test/buy?x=1&amp;y=2"><b>Get tickets</b></a> <a href="http://a.test/plain">No</a>' +
      '<a href="https://a.test/out">Unsubscribe</a><a href="https://a.test/buy?x=1&amp;y=2">Again</a><a name="x">y</a>';
    assert.deepEqual(pickLinks('ignored https://b.test', html), [{ url: 'https://a.test/buy?x=1&y=2', label: 'Get tickets' }]);
    assert.deepEqual(pickLinks('Tickets: https://a.test/buy.', undefined), [{ url: 'https://a.test/buy', label: 'Tickets:' }]);
    assert.deepEqual(pickLinks(undefined, undefined), []);
  });

  it('stays quick on a hostile message', () => {
    const started = performance.now();
    for (const piece of ['<a href=', '<a ', 'href  ', `<a href="https://x.test/${'a'.repeat(1000)}`, 'https://']) {
      pickLinks(undefined, piece.repeat(Math.ceil(500_000 / piece.length)));
      pickLinks(piece.repeat(Math.ceil(500_000 / piece.length)), undefined);
      looksLikeUpdate({ subject: piece.repeat(1000), body: piece.repeat(50_000) });
    }
    assert.ok(performance.now() - started < 5000);
  });
});

describe('extractUpdateFromEmail', () => {
  afterEach(() => __test.setClient(null));

  it('sends the message and its links by name, and reads the answer', async () => {
    const sent: { messages: { content: string }[] }[] = [];
    const create = async (request: (typeof sent)[number]) => {
      sent.push(request);
      return { choices: [{ message: { content: JSON.stringify(SALE) } }] };
    };
    __test.setClient({ chat: { completions: { create } } });
    assert.deepEqual(await extractUpdateFromEmail(PRESALE, LINKS), SALE);
    const content = sent[0]!.messages[1]!.content;
    assert.match(content, /1\. foxtheater\.test: Get tickets/);
    assert.ok(!content.includes('https://'));
  });

  it('is off unless it is switched on', () => {
    assert.equal(emailUpdatesOn({} as NodeJS.ProcessEnv), false);
    assert.equal(emailUpdatesOn({ EMAIL_UPDATES: 'on' } as unknown as NodeJS.ProcessEnv), true);
  });
});

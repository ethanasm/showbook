import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  closedCopy,
  draftErrors,
  draftOf,
  editsOf,
  emailSays,
  movesShow,
  parseClockTime,
  reviewCopy,
  reviewDetails,
  reviewHeader,
  reviewTime,
  showWhen,
  timeDetail,
  type ReviewedShow,
  type TicketReview,
} from '../import-review';

const SHOW: ReviewedShow = {
  id: 's1', state: 'watching', title: 'Shrek', venueName: 'Julia Morgan Theater', venueCity: 'Berkeley',
  timeZone: 'America/Los_Angeles', date: '2027-02-20', time: '19:00', seat: null, pricePaid: null,
  ticketCount: 1, notes: null, saleReminder: false,
};
const review = (step: TicketReview['step'], over: Partial<TicketReview> = {}): TicketReview => ({
  step,
  ticket: {
    title: 'SHREK', kind: 'theatre', venueName: 'Julia Morgan', venueCity: null,
    date: '2027-02-20', time: '19:00', seat: 'F 12', price: '48', ticketCount: 1,
  },
  result: { seat: 'F 12', price: '48', ticketCount: 1 }, adds: {}, conflicts: false,
  times: [], shows: [], others: [], ...over,
});

describe('import review words', () => {
  it('reads a start however it is typed, and refuses to guess', () => {
    const cases: [string, string | null][] = [
      ['7:30 PM', '19:30'], ['7pm', '19:00'], ['7 p.m.', '19:00'], ['12 am', '00:00'], ['12:15 PM', '12:15'],
      ['19:30', '19:30'], ['9:05', '09:05'], ['7', null], ['13 pm', null], ['24:00', null], ['7:75 pm', null], ['', null],
    ];
    for (const [text, time] of cases) assert.equal(parseClockTime(text), time, text);
  });

  it('gives the start in the venue’s own time zone', () => {
    assert.equal(reviewTime('19:00', 'America/Los_Angeles'), '7 PM PT');
    assert.equal(reviewTime('19:00', 'Europe/Lisbon'), '7 PM');
    assert.equal(reviewTime('19:00', null), '7 PM');
    // An engine that refuses the zone must not take the page down.
    assert.equal(reviewTime('19:00', 'Not/AZone'), '7 PM');
    assert.equal(showWhen(SHOW), 'Sat, Feb 20, 2027, 7 PM PT');
    assert.equal(showWhen({ date: null, time: null, timeZone: null }), 'No date yet');
  });

  it('shows the saved show on the ticket once it is known, and the gaps before', () => {
    const matched = reviewHeader(review('watch', { shows: [SHOW] }));
    assert.deepEqual([matched.badge, matched.title, matched.city, matched.time], ['Watching', 'Shrek', 'Berkeley', '7 PM PT']);
    const open = review('time', { shows: [SHOW] });
    open.ticket.time = null;
    assert.deepEqual([reviewHeader(open).badge, reviewHeader(open).title, reviewHeader(open).time], ['Time missing', 'SHREK', 'Check the time']);
    const bare = review('date');
    Object.assign(bare.ticket, { date: null, time: null, venueName: null });
    assert.deepEqual(
      [reviewHeader(bare).badge, reviewHeader(bare).day, reviewHeader(bare).time, reviewHeader(bare).venue],
      ['Date missing', 'No date given', 'Time not given', 'Venue not given'],
    );
    assert.equal(reviewHeader(review('which', { shows: [SHOW] })).badge, 'Check the show');
    assert.equal(reviewHeader(review('new')).badge, 'New show');
    assert.equal(reviewHeader(review('same', { shows: [{ ...SHOW, state: 'past' }] })).badge, 'Attended');
    assert.equal(reviewHeader(review('same', { shows: [{ ...SHOW, state: 'ticketed' }] })).badge, 'Have tickets');
  });

  it('names what saving does, and offers no save while a question is open', () => {
    for (const step of ['date', 'time', 'which'] as const) assert.equal(reviewCopy(review(step)).save, null);
    const watch = reviewCopy(review('watch', { shows: [{ ...SHOW, notes: 'Hi', saleReminder: true }] }));
    assert.equal(watch.notice?.text, 'Your note stays. The sale reminder stops.');
    assert.equal(reviewCopy(review('watch', { shows: [SHOW] })).notice?.text, 'It changes to a show you have tickets to.');
    const over = review('watch', { shows: [SHOW] });
    over.ticket.date = '2020-02-20';
    assert.equal(reviewCopy(over).notice?.text, 'It moves to your past shows.');
    assert.equal(reviewCopy(review('adds', { shows: [SHOW], adds: { price: '48' } })).save, 'Add price');
    assert.equal(reviewCopy(review('adds', { shows: [{ ...SHOW, pricePaid: '48' }], adds: { seat: 'F 12' } })).save, 'Add details');
    assert.equal(reviewCopy(review('differs', { shows: [SHOW] })).save, 'Keep my details');
    const gap = reviewCopy(review('differs', { shows: [SHOW], adds: { price: '48' } }));
    assert.deepEqual([gap.save, gap.notice?.text], ['Add price', '$48.00 is added to your spending. The rest stays as you saved it.']);
    assert.equal(reviewCopy(review('differs', { shows: [SHOW], adds: { seat: 'F 12' } })).save, 'Add details');
    assert.equal(reviewCopy(review('same', { shows: [SHOW] })).save, 'Done');
    assert.equal(reviewCopy(review('new')).save, 'Add to my shows');
    const separate = reviewCopy(review('new', { others: [SHOW, { ...SHOW, time: null }] }));
    assert.equal(separate.notice?.text, 'Your 7 PM PT and Sat, Feb 20, 2027 show stays as it is.');
  });

  it('speaks of the pass when the ticket came from Wallet', () => {
    for (const step of ['date', 'time', 'which', 'watch', 'differs', 'same'] as const) {
      const shown = review(step, { shows: [SHOW] });
      const email = reviewCopy(shown);
      const pass = reviewCopy(shown, 'wallet');
      assert.doesNotMatch(`${pass.title} ${pass.intro} ${pass.notice?.text}`, /email|total/);
      assert.deepEqual([pass.title, pass.save, pass.notice], [email.title, email.save, email.notice]);
    }
  });

  it('lists the details, the gaps named', () => {
    assert.deepEqual(reviewDetails(review('new').result).map(([, v]) => v), ['F 12', '1', '$48.00']);
    assert.deepEqual(reviewDetails({ seat: null, price: null, ticketCount: 1 }).map(([, v]) => v), ['Not given', '1', 'Unknown']);
    assert.equal(emailSays(review('differs').ticket), 'F 12, 1 ticket, $48.00');
    assert.equal(emailSays({ ...review('differs').ticket, seat: null, ticketCount: 2 }), '2 tickets, $48.00');
    const { ticket } = review('time');
    const times = { ticket, shows: [SHOW], others: [{ ...SHOW, state: 'ticketed' as const, time: '14:00' }] };
    assert.deepEqual(
      ['19:00', '14:00', '21:00'].map((t) => timeDetail(times, t)),
      ['The show you’re watching', 'Already in your shows', 'A separate show'],
    );
    assert.equal(timeDetail({ ticket, shows: [{ ...SHOW, time: null }], others: [] }, '19:00'), 'Could be the show you saved');
    assert.equal(timeDetail({ ticket, shows: [{ ...SHOW, date: null, time: null }], others: [] }, '19:00'), 'Could be the show you saved');
    assert.equal(timeDetail({ ticket, shows: [], others: [SHOW] }, '20:30'), 'Could be the show you saved');
    assert.equal(timeDetail({ ticket, shows: [], others: [SHOW] }, '20:31'), 'A separate show');
  });

  it('sends only what was changed', () => {
    const r = review('new');
    const draft = draftOf(r);
    assert.deepEqual(editsOf(r, draft), {});
    assert.deepEqual(editsOf(r, { ...draft, time: '7 PM' }), {});
    assert.deepEqual(editsOf(r, { ...draft, time: ' ' }), { time: '' });
    assert.deepEqual([{ price: '5' }, { time: '' }, { date: '2027-02-21' }].map(movesShow), [false, true, true]);
    assert.deepEqual(editsOf(r, { date: '2027-02-21', time: '2 PM', seat: ' ', ticketCount: '2', price: '' }), {
      date: '2027-02-21', time: '14:00', seat: '', ticketCount: 2, price: '',
    });
  });

  it('says what became of a ticket that is not waiting any more', () => {
    assert.equal(closedCopy('imported').title, 'This ticket is in your shows');
    assert.equal(closedCopy('dismissed').title, closedCopy(undefined).title);
  });

  it('says what is wrong, field by field', () => {
    const draft = draftOf(review('new'));
    assert.deepEqual(draftErrors(draft), {});
    assert.deepEqual(
      Object.keys(draftErrors({ date: '', time: 'late', seat: '', ticketCount: '0', price: 'abc' })).sort(),
      ['date', 'price', 'ticketCount', 'time'],
    );
  });
});

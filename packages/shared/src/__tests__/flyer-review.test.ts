import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkFlyer, flyerCopy, flyerForm, flyerHeader, flyerIntro, flyerWatch, isHttpsLink, moveToStop, stopLabel, type FlyerReview } from '../flyer-review';
import type { ReviewedShow } from '../import-review';

const SF = { monthDay: '03-06', year: null, time: null, venue: 'Brava Theater Center', city: 'San Francisco' };
const OAKLAND = { ...SF, monthDay: '03-13', venue: 'Oakland Theater', city: 'Oakland' };
const form = { ...flyerForm({ title: 'Rent', kind: 'theatre', link: null }, SF), year: '2027' };
const problems = (more: Partial<typeof form>, today = '2027-01-02') => {
  const checked = checkFlyer({ ...form, ...more }, today);
  return 'problems' in checked ? Object.keys(checked.problems) : [];
};
const run: ReviewedShow = {
  id: 's1', state: 'watching', title: 'Rent', venueName: 'SF Playhouse', venueCity: 'San Francisco', timeZone: 'America/Los_Angeles',
  date: null, time: null, seat: null, pricePaid: null, ticketCount: 1, notes: null, saleReminder: false,
};
const listing = { id: 'p1', time: '19:30', timeZone: 'America/Los_Angeles', date: '2027-03-06', venueName: 'Brava Theater Center' };
const review = (more: Partial<FlyerReview>): FlyerReview => ({ step: 'run', certain: false, shows: [run], listings: [], ...more });

describe('flyer review words', () => {
  it('asks for what the flyer leaves out', () => {
    assert.deepEqual([SF, OAKLAND].map(stopLabel), ['San Francisco, Mar 6', 'Oakland, Mar 13']);
    assert.equal(stopLabel({ ...SF, city: null, venue: null, monthDay: null }), 'No place or date');
    assert.equal(flyerIntro([SF, OAKLAND], { ...form, year: '' }), 'Choose a stop and fill in the missing year.');
    assert.equal(flyerIntro([SF], form), 'Check the details.');
    assert.deepEqual(flyerForm({ title: null, kind: null, link: null }, undefined), { title: '', kind: '', monthDay: '', year: '', time: '', venue: '', city: '', link: '' });
    assert.equal(flyerForm({ title: 'x', kind: null, link: null }, { ...SF, year: 2027 }).year, '2027');
  });

  it('names everything that is missing', () => {
    assert.equal(flyerIntro([SF], { ...form, title: '', kind: '', city: '' }), 'Fill in the missing name, kind and city.');
  });

  it('takes a year the person typed to another stop, and never a printed one', () => {
    const dated = { ...SF, year: 2026 };
    const printed = flyerForm({ title: 'Rent', kind: 'comedy', link: null }, dated);
    assert.equal(moveToStop(printed, dated, OAKLAND).year, '');
    const typed = moveToStop({ ...printed, year: '2027' }, dated, OAKLAND);
    assert.deepEqual([typed.year, typed.kind, typed.venue], ['2027', 'comedy', 'Oakland Theater']);
    assert.equal(moveToStop(typed, OAKLAND, dated).year, '2026');
    assert.equal(moveToStop({ ...typed, year: '2028' }, OAKLAND, undefined).year, '2028');
  });

  it('checks every field and never guesses', () => {
    assert.deepEqual(checkFlyer({ ...form, time: '7:30 pm' }, '2027-01-02'), {
      ok: { title: 'Rent', kind: 'theatre', link: null, date: '2027-03-06', time: '19:30', venue: 'Brava Theater Center', city: 'San Francisco' },
    });
    assert.deepEqual(problems({ monthDay: '3-6' }), []);
    assert.deepEqual(problems({ year: '' }), ['year']);
    assert.deepEqual(problems({ year: '2026' }), ['year']);
    assert.deepEqual(problems({ monthDay: '02/30' }), ['monthDay']);
    assert.deepEqual(problems({ monthDay: 'March' }), ['monthDay']);
    assert.deepEqual(problems({ title: ' ', kind: '', venue: '', city: '', time: 'late', link: 'http://plain.test' }), ['title', 'kind', 'time', 'venue', 'city', 'link']);
    for (const bad of ['javascript:alert(1)', 'https://brava.test@evil.test', 'brava.test']) assert.equal(isHttpsLink(bad), false);
  });

  it('offers to link only where something is listed, and never moves the saved run by itself', () => {
    const waiting = flyerCopy(review({}), run);
    assert.deepEqual([waiting.title, waiting.keep, waiting.link, waiting.add], ['Review watch', 'Keep saved run', null, 'Save separately']);
    const listed = flyerCopy(review({ listings: [listing] }), run);
    assert.deepEqual([listed.title, listed.keep, listed.link], ['Link this performance?', 'Keep undated', 'Link to saved run']);
    const fresh = flyerCopy(review({ step: 'new', shows: [] }), undefined);
    assert.deepEqual([fresh.keep, fresh.link, fresh.add], [null, null, 'Save new watch']);
    const have = flyerCopy(review({ step: 'saved', certain: true }), { ...run, state: 'ticketed', date: '2027-03-06' });
    assert.deepEqual([have.lead, have.keep, have.add], ['Already ticketed', 'Keep ticket', null]);
    const several = flyerCopy(review({ step: 'saved', shows: [{ ...run, date: '2027-03-06' }, { ...run, id: 's2', state: 'ticketed', date: '2027-03-06' }] }), undefined);
    assert.deepEqual([several.intro, several.lead, several.keep], ['Which saved show do you mean?', 'Saved for that day', 'Keep as it is']);
    assert.equal(flyerCopy(review({ shows: [run, { ...run, id: 's2' }], listings: [listing] }), undefined).link, 'Link to saved run');
    const maybe = flyerCopy(review({ step: 'saved' }), { ...run, date: '2027-03-06' });
    assert.deepEqual([maybe.title, maybe.keep, maybe.add], ['Is this the same show?', 'Keep watching', 'Save separately']);
  });

  it('saves a watch, never a ticket', () => {
    const checked = checkFlyer({ ...form, time: '19:30', link: 'https://brava.test/rent' }, '2027-01-02');
    assert.ok('ok' in checked);
    assert.deepEqual(flyerWatch(checked.ok, 'id-1', '2027-01-02'), {
      id: 'id-1', kind: 'theatre', headliner: { name: 'Rent' }, productionName: 'Rent', venue: { name: 'Brava Theater Center', city: 'San Francisco' },
      date: '2027-03-06', hasTickets: false, clientToday: '2027-01-02', ticketUrl: 'https://brava.test/rent',
      sourceRefs: { flyer: true, startTime: '19:30' },
    });
    const act = flyerWatch({ ...checked.ok, kind: 'concert', time: null, link: null }, 'id-2', '2027-01-02');
    assert.deepEqual([act.productionName, act.ticketUrl, act.sourceRefs], [undefined, undefined, { flyer: true }]);
  });

  it('shows a start on the ticket only when one is known', () => {
    const ok = { title: 'Rent', kind: 'theatre' as const, link: null, date: '2027-03-06', time: null, venue: 'Brava', city: 'San Francisco' };
    assert.deepEqual([flyerHeader(ok).time, flyerHeader(ok).badge], ['Time not given', 'Watch only']);
    assert.deepEqual([flyerHeader(ok, listing).time, flyerHeader(ok, listing).venue], ['7:30 PM PT', 'Brava Theater Center']);
  });
});

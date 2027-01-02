import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ReviewedShow } from '../import-review';
import {
  doorsCopy, doorsPicked, doorsToChoose, newsCopy, newsDetails, newsHeader, newsLabel, newsLink, newsMoment, newsShowLabel, savedEntrance,
  type NewsReview, type ShownNews,
} from '../news-review';

const SHOW: ReviewedShow = {
  id: 's1', state: 'watching', title: 'North Coast', venueName: 'The Independent', venueCity: 'San Francisco',
  timeZone: 'America/Los_Angeles', date: '2027-04-10', time: '20:00', seat: null, pricePaid: null,
  ticketCount: 1, notes: null, saleReminder: false,
};
const ABOUT = {
  headliner: 'NORTH COAST', production_name: null, venue_name: 'Independent', venue_city: null, date: '2027-04-10', time: null,
  link: 'https://www.hall.test/presale?x=1',
};
const SALE: ShownNews = {
  ...ABOUT, kind: 'sale', program: 'Member presale', hasCode: true,
  opens: { date: '2027-03-03', time: '10:00', zone: 'PT' }, closes: { date: '2027-03-04', time: null, zone: null },
};
const INFO: ShownNews = { ...ABOUT, kind: 'info', instructions: ['Clear bags only.'], doors: '18:15', entrance: 'south lobby' };
const change = (kind: 'cancelled' | 'date'): ShownNews => ({
  ...ABOUT, kind: 'change', change: kind, new_date: '2027-05-01', new_time: '19:30', new_venue: null,
  refund_by: { date: '2027-04-20', time: '17:00', zone: 'PT' },
});
const news = (update: ShownNews, over: Partial<NewsReview> = {}): NewsReview => ({
  saved: false, step: 'save', update, show: SHOW, choices: [], current: { doors: null, entrance: null }, ...over,
});

describe('news review words', () => {
  it('gives the sale’s times as the email does', () => {
    assert.equal(newsMoment({ date: '2027-03-03', time: '10:00', zone: 'PT' }), 'Wed, Mar 3, 2027, 10 AM PT');
    assert.deepEqual(newsDetails(news(SALE)), [['Starts', 'Wed, Mar 3, 2027, 10 AM PT'], ['Ends', 'Thu, Mar 4, 2027']]);
    assert.deepEqual(newsDetails(news(INFO)), [['Doors', '6:15 PM PT'], ['Entrance', 'south lobby']]);
    assert.deepEqual(newsDetails(news(change('date'), { show: null })).map(([label]) => label), ['New date', 'New start', 'Ask for a refund by']);
  });

  it('offers to put a change on the show only where that works', () => {
    assert.equal(newsCopy(news(change('date'))).save, null);
    assert.deepEqual(newsCopy(news(change('date'), { applies: true })), {
      title: 'This show has a new date', intro: 'Check it before your show changes. Your ticket, seat and notes stay.', save: 'Update my show',
    });
  });

  it('names the site a link goes to, and offers no other kind', () => {
    assert.equal(newsLink(SALE), 'Presale page on hall.test');
    assert.equal(newsLink({ ...SALE, hasCode: false, program: null } as ShownNews), 'Ticket sale page on hall.test');
    assert.equal(newsLink(INFO), 'Details on hall.test');
    for (const link of [null, 'http://hall.test', 'https://hall.test@evil.test/', 'javascript:alert(1)']) assert.equal(newsLink({ kind: 'sale', hasCode: true, link }), null);
  });

  it('shows the saved show on the ticket, or what the email names', () => {
    assert.deepEqual([newsHeader(news(SALE)).badge, newsHeader(news(SALE)).title, newsHeader(news(SALE)).time], ['Watching', 'North Coast', '8 PM PT']);
    const none = newsHeader(news({ ...SALE, venue_name: null, date: null }, { step: 'none', show: null }));
    assert.deepEqual([none.badge, none.title, none.venue, none.day, none.time], ['Not in your shows', 'NORTH COAST', 'Venue not given', 'No date given', 'Time not given']);
    assert.equal(newsHeader(news(SALE, { step: 'which', show: null })).badge, 'Check the show');
    assert.equal(newsHeader(news(INFO, { show: { ...SHOW, state: 'ticketed' } })).badge, 'Have tickets');
    assert.equal(newsHeader(news(INFO, { show: { ...SHOW, state: 'past' } })).badge, 'Attended');
    assert.deepEqual(newsShowLabel(SHOW), { label: 'Sat, Apr 10, 2027, 8 PM PT', detail: 'North Coast, The Independent' });
  });

  it('asks about doors only when they differ from the saved ones', () => {
    assert.equal(doorsToChoose(news(INFO)), null);
    assert.equal(doorsToChoose(news(INFO, { current: { doors: '18:15', entrance: null } })), null);
    assert.equal(doorsToChoose(news(SALE, { current: { doors: '18:30', entrance: null } })), null);
    const review = news(INFO, { current: { doors: '18:30', entrance: null } });
    const choice = doorsToChoose(review)!;
    assert.deepEqual(doorsCopy(choice, SHOW), { title: 'Doors open earlier', text: 'The show still starts at 8 PM PT.' });
    assert.deepEqual(doorsCopy({ fresh: '19:00', kept: '18:30' }, null), { title: 'Doors open later', text: 'Nothing else about the show changes.' });
    assert.equal(newsCopy(review).save, 'Update plan');
    assert.deepEqual(
      [doorsPicked(null, choice, ''), doorsPicked('fresh', choice, ''), doorsPicked('kept', choice, ''), doorsPicked('own', choice, '6 pm'), doorsPicked('own', choice, 'six')],
      [undefined, '18:15', '18:30', '18:00', undefined],
    );
  });

  it('leaves a saved email alone when the plan was edited afterwards', () => {
    const review = news(INFO, { saved: true, current: { doors: '18:00', entrance: 'North door' } });
    assert.deepEqual([doorsToChoose(review), savedEntrance(review)], [null, undefined]);
    assert.deepEqual([newsCopy(review).title, newsCopy(review).save], ['From the venue', null]);
  });

  it('says what saving does, and offers it only where there is something to save', () => {
    assert.equal(newsCopy(news(SALE)).save, 'Save privately');
    assert.equal(newsCopy(news(INFO)).save, 'Save instructions');
    assert.equal(newsCopy(news(INFO, { current: { doors: null, entrance: 'North door' } })).title, 'Your entry has changed');
    assert.match(newsCopy(news(INFO, { show: { ...SHOW, state: 'ticketed' } })).intro, /seat and payment stay/);
    const general = { ...SALE, hasCode: false, program: 'General on-sale' } as ShownNews;
    assert.deepEqual([newsCopy(news(general)).title, newsCopy(news(general)).save, newsLabel(general)], ['Ticket sale', 'Save to my show', 'Ticket sale']);
    assert.equal(newsCopy(news(SALE, { step: 'which', show: null, choices: [SHOW] })).title, 'Is this the show?');
    assert.equal(savedEntrance(news(INFO, { current: { doors: null, entrance: 'North door' } })), 'You saved: North door');
    assert.equal(savedEntrance(news(INFO)), undefined);
    for (const step of ['which', 'none', 'bought', 'ended'] as const) assert.equal(newsCopy(news(SALE, { step })).save, null);
    assert.equal(newsCopy(news(SALE, { saved: true })).save, null);
    assert.deepEqual([newsCopy(news(INFO, { saved: true })).title, newsCopy(news(INFO, { saved: true })).save], ['From the venue', null]);
    assert.deepEqual([newsCopy(news(change('cancelled'))).title, newsCopy(news(change('cancelled'))).save], ['This show is cancelled', null]);
    assert.deepEqual([SALE, INFO, change('date')].map(newsLabel), ['Presale', 'Venue message', 'Change of plans']);
  });
});

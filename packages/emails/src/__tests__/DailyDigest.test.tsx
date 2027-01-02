import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderDailyDigest } from '../render';
import { leadStory, type DailyDigestProps } from '../DailyDigest';
import { sampleDigest } from '../preview/sample';

const APP = 'https://showbook.example';
const news = sampleDigest('news', APP);
const render = async (props: DailyDigestProps) => (await renderDailyDigest(props)).replace(/<!-- -->/g, '');
const count = (html: string, text: string) => html.split(text).length - 1;
const PICTURE = 'https://s1.ticketm.net/dam/a/1.jpg';

describe('renderDailyDigest', () => {
  it('is a whole light-only document with the day, settings and a way out', async () => {
    const html = await render(news);
    assert.match(html, /<html[^>]*>[\s\S]*<body[^>]*>[\s\S]*<\/html>/i);
    assert.match(html, /<meta name="color-scheme" content="light only"/);
    for (const text of ['Sat, Jan 2', 'Email settings', 'Unsubscribe', '123 Example St', `href="${news.unsubscribeUrl}"`]) assert.ok(html.includes(text), text);
  });

  it('leads with who they follow, each place linked, and lists the rest under it', async () => {
    const html = await render(news);
    assert.equal(leadStory(news)?.name, 'Calvin Harris');
    for (const text of ['Calvin Harris in Oakland and Los Angeles', 'You follow Calvin Harris', `href="${APP}/notices/1"`, 'May 27 – 30', 'See the dates', 'Also from who you follow', 'Saint Levant', 'Just announced near you', 'Foo Fighters', 'General sale Fri, Jan 8, 10 AM PT']) {
      assert.ok(html.includes(text), text);
    }
  });

  it('leads with a show near them when nobody they follow has news', async () => {
    const near = sampleDigest('near', APP);
    assert.equal(leadStory(near)?.name, 'Foo Fighters');
    const html = await render(near);
    assert.ok(html.includes('Foo Fighters at Dodger Stadium') && html.includes('Also just announced') && !html.includes('who you follow'));
  });

  it('puts tickets that open today before any other news', async () => {
    const opening = [{ ...news.near[0]!, key: 'o', title: 'Foo Fighters tickets open at 10 AM PT' }];
    assert.equal(leadStory({ ...news, opening })?.key, 'o');
    const html = await render({ ...news, opening });
    assert.ok(html.indexOf('tickets open at 10 AM PT') < html.indexOf('Calvin Harris</'));
  });

  it("puts tonight's show on top, with its seat, and the news as a list", async () => {
    const html = await render(sampleDigest('tonight', APP));
    for (const text of ['Tonight', 'Hadestown', 'Seat Orch G 14', 'Your shows this week', 'Caroline Polachek', 'Tue, Jan 5', 'Calvin Harris']) assert.ok(html.includes(text), text);
    assert.ok(!html.includes('Calvin Harris in Oakland'));
  });

  it('hides setlist titles when spoilers are off, and names them when on', async () => {
    const today = sampleDigest('tonight', APP);
    const tile = { summary: '12 song setlist predicted (90%)', topTitles: ['One', 'Two'], blurred: false };
    const html = await render({ ...today, todayShows: [...today.todayShows, { headliner: 'Open Band', venueName: 'Elsewhere', seat: null, predictedSetlistTile: tile }] });
    assert.ok(html.includes('Titles hidden to avoid spoilers') && html.includes('Change this in settings') && html.includes('One, Two'));
    assert.equal(count(html, 'Seat '), 1, 'no seat, no line');
  });

  it('shows the picture when there is one, and the yellow panel when there is none', async () => {
    const [lead, ...rest] = news.followed;
    const html = await render({ ...news, followed: [{ ...lead!, image: PICTURE }, ...rest] });
    assert.ok(html.includes(PICTURE));
    assert.ok(!(await render(news)).includes('s1.ticketm.net'));
  });

  it('sends people to Discover for what it left out, one link for each area', async () => {
    const html = await render({ ...news, moreFollowed: true });
    for (const text of ['San Francisco', '52 shows', `href="${APP}/discover?tab=new&amp;region=1"`]) assert.ok(html.includes(text), text);
    assert.ok(!(await render({ ...news, areas: [] })).includes('All new in Discover'));
  });

  it('asks for a region only when there is none', async () => {
    assert.match(await render({ ...news, areas: [], noRegionNudge: true }), /region/i);
  });
});

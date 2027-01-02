/** News about who somebody follows: what is found, for whom, what it says, and the morning email it is in. */
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { and, asc, eq, inArray, like } from 'drizzle-orm';
import {
  announcements, announcementSupports, db, listedPerformances, listedProductions, performances, performanceSales, performers,
  pushDevices, pushNotifications, showNotices, showPerformers, shows, userPerformerFollows, userPreferences, userRegions,
  users, userVenueFollows, venues,
} from '@showbook/db';
import { deliverDuePushes, getNotice } from '@showbook/api';
import { findNotices } from '../find-notices';
import { runDailyDigest, type ResendDigestClient } from '../notifications';

const P = 'b05d0001';
const USER = `${P}-user`;
const OTHER = `${P}-other`;
/** 7:20 in the morning in New York. */
const NOW = new Date('2031-03-02T12:20:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const LONG_AGO = hoursAgo(24 * 20);
const FRESH = hoursAgo(2);
const saved = { ...process.env };
let venue: string;
let far: string;
let artist: string;
let star: string;

async function clean() {
  const ours = (await db.select({ id: venues.id }).from(venues).where(like(venues.name, `${P}%`))).map((v) => v.id);
  await db.delete(shows).where(inArray(shows.userId, [USER, OTHER]));
  await db.delete(users).where(inArray(users.id, [USER, OTHER]));
  if (ours.length > 0) {
    await db.delete(performances).where(inArray(performances.venueId, ours));
    await db.delete(announcements).where(inArray(announcements.venueId, ours));
    await db.delete(venues).where(inArray(venues.id, ours));
  }
  await db.delete(listedProductions).where(eq(listedProductions.source, P));
  await db.delete(performers).where(like(performers.name, `${P}%`));
}

type ListingInput = Partial<typeof announcements.$inferInsert> & { at?: Date; nights?: { date: string; time?: string; at?: Date; sourceId?: string }[] };

/** A listing with its nights, found at `at`. */
async function list({ at = FRESH, nights, ...more }: ListingInput = {}) {
  const dates = (nights ?? []).map((night) => night.date);
  const [row] = await db.insert(announcements).values({
    venueId: venue, kind: 'concert', headliner: `${P} North Coast`, headlinerPerformerId: artist, showDate: dates[0] ?? '2031-04-10',
    onSaleStatus: 'announced', source: 'ticketmaster', discoveredAt: at,
    ...(dates.length > 1 && { runStartDate: dates[0], runEndDate: dates.at(-1), performanceDates: dates }),
    ...more,
  }).returning();
  const made = nights?.length ? await db.insert(performances).values(nights.map((night) => ({
    announcementId: row!.id, venueId: row!.venueId, localDate: night.date, localTime: night.time ?? '20:00',
    timeZone: 'America/Los_Angeles', startsAt: new Date(`${night.date}T${night.time ?? '20:00'}:00-07:00`),
    source: P, sourceId: night.sourceId ?? randomUUID(), firstSeenAt: night.at ?? at,
  }))).returning() : [];
  return { id: row!.id, nights: made };
}

const find = (now = NOW) => findNotices(now, true, { userIds: [USER, OTHER], venueIds: [venue, far] });
const mine = (userId = USER) => db.select().from(showNotices).where(eq(showNotices.userId, userId)).orderBy(asc(showNotices.firstDate));
const wordsOf = async (id: string, now = NOW) => (await getNotice(db, USER, id, now))!.words!;
const followArtist = (id = artist, followedAt = LONG_AGO, userId = USER) => db.insert(userPerformerFollows).values({ userId, performerId: id, followedAt });
const followVenue = (id = venue, followedAt = LONG_AGO) => db.insert(userVenueFollows).values({ userId: USER, venueId: id, followedAt });

before(() => {
  Object.assign(process.env, {
    SHOW_ALERTS: 'on',
    APNS_KEY_ID: 'KEY1234567', APNS_TEAM_ID: 'TEAM123456', AUTH_SECRET: 'test',
    APNS_PRIVATE_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  });
});
after(async () => {
  await clean();
  process.env = saved;
});
beforeEach(async () => {
  await clean();
  await db.insert(users).values([USER, OTHER].map((id) => ({ id, email: `${id}@example.test` })));
  await db.insert(userPreferences).values({ userId: USER, emailNotifications: true, timeZone: 'America/Los_Angeles' });
  await db.insert(pushDevices).values({ userId: USER, installationId: randomUUID(), token: 'ab'.repeat(32) });
  const places = await db.insert(venues).values([
    { name: `${P} The Independent`, city: 'San Francisco', country: 'US', latitude: 37.77, longitude: -122.43, timeZone: 'America/Los_Angeles' },
    { name: `${P} Far Hall`, city: 'Denver', country: 'US', latitude: 39.7, longitude: -105, timeZone: 'America/Denver' },
  ]).returning();
  [venue, far] = places.map((v) => v.id) as [string, string];
  const acts = await db.insert(performers).values([{ name: `${P} North Coast` }, { name: `${P} Golden Hour` }]).returning();
  [artist, star] = acts.map((p) => p.id) as [string, string];
});

describe('a night that is added', () => {
  async function saturdayAdded() {
    await followArtist();
    await followVenue();
    const friday = await list({ at: LONG_AGO, nights: [{ date: '2031-04-11' }] });
    const [show] = await db.insert(shows).values({
      userId: USER, venueId: venue, kind: 'concert', state: 'watching', date: '2031-04-11', performanceId: friday.nights[0]!.id,
    }).returning();
    await db.insert(showPerformers).values({ showId: show!.id, performerId: artist, role: 'headliner', sortOrder: 0 });
    const saturday = await list({ nights: [{ date: '2031-04-12' }] });
    await db.insert(performanceSales).values({
      performanceId: saturday.nights[0]!.id, kind: 'presale', name: 'Member presale', startsAt: new Date('2031-03-03T18:00:00Z'), lastSeenAt: NOW, firstSeenAt: NOW,
    });
    return { show: show!, saturday };
  }

  it('is one notice and one notification, however many follows it matches and however often it is looked for', async () => {
    const { show, saturday } = await saturdayAdded();
    assert.deepEqual(await find(), { notices: 1, users: 1, pushes: 1 });
    assert.deepEqual(await find(), { notices: 0, users: 0, pushes: 0 });
    assert.deepEqual(await find(new Date(NOW.getTime() + 24 * 3_600_000)), { notices: 0, users: 0, pushes: 0 });
    const [notice, ...more] = await mine();
    assert.equal(more.length, 0);
    assert.deepEqual([notice!.kind, notice!.reasons, notice!.dates, notice!.announcementId], ['added_night', ['artist', 'venue'], ['2031-04-12'], saturday.id]);
    const words = await wordsOf(notice!.id);
    assert.equal(words.title, `${P} North Coast added Saturday`);
    assert.equal(words.where, `Apr 12 · 8 PM PT · ${P} The Independent`);
    assert.deepEqual(words.note, { title: 'Member presale tomorrow', text: 'Mar 3 · 10 AM PT. Your Friday watch stays separate.' });
    assert.equal(words.why, 'One match · You follow the artist and venue.');
    assert.equal(words.action, 'See Saturday');
    // What they watch isn't touched.
    assert.deepEqual(await db.select({ id: shows.id, date: shows.date }).from(shows).where(eq(shows.userId, USER)), [{ id: show.id, date: '2031-04-11' }]);
    assert.equal(await getNotice(db, OTHER, notice!.id, NOW), null, "somebody else's");
  });

  it('is announced without a name, and not at all when it was called off before', async () => {
    const { saturday } = await saturdayAdded();
    await find();
    const sent: Parameters<Parameters<typeof deliverDuePushes>[1]>[0][] = [];
    const deliver = (now: Date) => deliverDuePushes(db, async (message) => (sent.push(message), { kind: 'accepted' as const }), () => now, { userIds: [USER] });
    await deliver(NOW); // 4:20 AM for them
    assert.equal(sent.length, 0, 'quiet hours');
    await deliver(new Date('2031-03-02T18:00:00Z'));
    assert.equal(sent.length, 1);
    const [notice] = await mine();
    assert.match(JSON.stringify(sent[0]), new RegExp(`/notice/${notice!.id}`));
    assert.doesNotMatch(JSON.stringify(sent[0]), /North Coast|Independent|Saturday/);

    await db.update(pushNotifications).set({ status: 'pending' }).where(eq(pushNotifications.userId, USER));
    await db.update(performances).set({ status: 'cancelled' }).where(eq(performances.id, saturday.nights[0]!.id));
    await deliver(new Date('2031-03-02T18:10:00Z'));
    assert.equal(sent.length, 1);
    assert.equal((await getNotice(db, USER, notice!.id, NOW))!.words, null);
  });

  it('leads the next email at 8 by their own clock, and only that one', async () => {
    await saturdayAdded();
    await find();
    const sent: { subject: string; html: string }[] = [];
    const resend: ResendDigestClient = { emails: { send: async (mail) => (sent.push(mail), { data: { id: '1' }, error: null }) } };
    const run = (now: string) => runDailyDigest({ resend, alerts: true, now: new Date(now), userIds: [USER] });
    await run('2031-03-02T13:00:00Z');
    assert.equal(sent.length, 0, '5 in the morning in California');
    await run('2031-03-02T16:00:00Z');
    assert.equal(sent.length, 1);
    await run('2031-03-02T17:00:00Z');
    assert.equal(sent.length, 1, 'once a day');
    assert.equal(sent[0]!.subject, `${P} North Coast added Saturday`);
    const html = sent[0]!.html.replace(/<!-- -->/g, '');
    for (const text of ['Sun, Mar 2', 'You follow the artist and the venue', 'San Francisco', 'Saturday, Apr 12', '8 PM PT', 'Member presale', 'See Saturday', 'Email settings']) {
      assert.ok(html.includes(text), text);
    }
    assert.doesNotMatch(html, /from who you follow/i, 'not listed again');
    await run('2031-03-03T16:00:00Z');
    assert.equal(sent.length, 1, 'nothing new the next day');
  });

  it('is in the email an hour later when the first one they ever got failed, and not twice for somebody who flew west', async () => {
    await saturdayAdded();
    await find();
    const sent: string[] = [];
    const run = (now: string, fails = false) => runDailyDigest({
      resend: { emails: { send: async (mail) => (sent.push(mail.subject), fails ? { data: null, error: { name: 'x', message: 'down' } } : { data: { id: '1' }, error: null }) } },
      alerts: true, now: new Date(now), userIds: [USER],
    });
    await run('2031-03-02T16:00:00Z', true);
    await run('2031-03-02T17:00:00Z');
    assert.deepEqual(sent, Array(2).fill(`${P} North Coast added Saturday`));
    await db.update(userPreferences).set({ timeZone: 'Pacific/Honolulu', lastDigestSentAt: new Date('2031-03-01T23:00:00Z') }).where(eq(userPreferences.userId, USER));
    await list({ headliner: 'Late', nights: [{ date: '2031-05-01' }], at: new Date('2031-03-02T17:30:00Z') });
    await run('2031-03-02T18:00:00Z');
    assert.equal(sent.length, 2);
  });

  it("isn't news when it is saved already, was there before the follow, or the switch is off", async () => {
    await list({ at: LONG_AGO, nights: [{ date: '2031-04-11' }] });
    const saturday = await list({ nights: [{ date: '2031-04-12' }] });
    await followArtist(artist, FRESH);
    assert.equal((await find())!.notices, 0, 'followed just now');
    await db.update(userPerformerFollows).set({ followedAt: LONG_AGO }).where(eq(userPerformerFollows.userId, USER));
    await db.update(userPreferences).set({ followAlerts: false }).where(eq(userPreferences.userId, USER));
    assert.equal((await find())!.notices, 0, 'turned off');
    await db.update(userPreferences).set({ followAlerts: true }).where(eq(userPreferences.userId, USER));
    const [show] = await db.insert(shows).values({
      userId: USER, venueId: venue, kind: 'concert', state: 'ticketed', date: '2031-04-12', performanceId: saturday.nights[0]!.id,
    }).returning();
    await db.insert(showPerformers).values({ showId: show!.id, performerId: artist, role: 'headliner', sortOrder: 0 });
    assert.equal((await find())!.notices, 0, 'saved');
    assert.equal(await findNotices(NOW, false, { userIds: [USER], venueIds: [venue] }), null);
  });

  it('is found inside a run its listing was joined to, and a VIP package for a known night is nothing new', async () => {
    await followArtist();
    await list({ at: LONG_AGO, nights: [{ date: '2031-04-11', at: LONG_AGO }, { date: '2031-04-12', at: FRESH }, { date: '2031-04-13', at: FRESH }] });
    await list({ nights: [{ date: '2031-04-11' }] });
    assert.equal((await find())!.notices, 1);
    const [notice] = await mine();
    assert.deepEqual(notice!.dates, ['2031-04-12', '2031-04-13']);
    assert.equal((await wordsOf(notice!.id)).title, `${P} North Coast added 2 nights`);
  });
});

describe('other news', () => {
  it('is a new show near them, or anywhere at a venue they follow', async () => {
    await db.insert(userRegions).values({ userId: USER, cityName: 'San Francisco', latitude: 37.77, longitude: -122.42, radiusMiles: 30, active: true });
    await followArtist();
    await list({ nights: [{ date: '2031-04-11' }] });
    await list({ venueId: far, nights: [{ date: '2031-05-11' }] });
    await find();
    const [notice, ...more] = await mine();
    assert.equal(more.length, 0, 'not in Denver');
    assert.equal((await wordsOf(notice!.id)).title, `${P} North Coast at ${P} The Independent`);
    await followVenue(far);
    assert.equal((await find())!.notices, 1);
  });

  it('is a longer run', async () => {
    await followVenue();
    await list({
      at: LONG_AGO, kind: 'theatre', headliner: 'Come From Away', productionName: 'Come From Away', headlinerPerformerId: null,
      nights: [{ date: '2031-02-10', at: LONG_AGO }, { date: '2031-04-01', at: LONG_AGO }, { date: '2031-04-08' , at: FRESH }, { date: '2031-04-20', at: FRESH }],
    });
    await find();
    const [notice] = await mine();
    assert.equal(notice!.kind, 'extension');
    const words = await wordsOf(notice!.id);
    assert.deepEqual([words.title, words.text, words.action], ['Come From Away extended', `${P} The Independent added performances through April 20.`, 'Check new dates']);
  });

  it('is a followed artist who joins a bill, but not one who was there when we first looked', async () => {
    await followArtist();
    const bill = await list({ at: LONG_AGO, headliner: `${P} Golden Hour`, headlinerPerformerId: star, supportPerformerIds: [artist], nights: [{ date: '2031-04-11' }] });
    assert.equal((await find())!.notices, 0);
    await db.delete(announcementSupports).where(eq(announcementSupports.announcementId, bill.id));
    await db.insert(announcementSupports).values({ announcementId: bill.id, performerId: star });
    assert.equal((await find())!.notices, 1);
    assert.equal((await find(new Date(NOW.getTime() + 3_600_000)))!.notices, 0);
    const [notice] = await mine();
    const words = await wordsOf(notice!.id);
    assert.deepEqual([words.title, words.action, words.why], [`${P} North Coast joins ${P} Golden Hour`, 'See the lineup', null]);
  });

  it('is a support act once for two nights listed apart, and not one that came with the follow', async () => {
    await followArtist();
    const golden = { headliner: `${P} Golden Hour`, headlinerPerformerId: star, supportPerformerIds: [artist] };
    await list({ at: LONG_AGO, supportPerformerIds: [star], nights: [{ date: '2031-07-01' }] });
    await find();
    await db.update(userPerformerFollows).set({ followedAt: new Date(FRESH.getTime() - 60_000) }).where(eq(userPerformerFollows.userId, USER));
    await list({ ...golden, nights: [{ date: '2031-04-11' }] });
    await list({ ...golden, nights: [{ date: '2031-04-12' }] });
    assert.equal((await find())!.notices, 0, 'the follow brought it in');
    await db.update(userPerformerFollows).set({ followedAt: LONG_AGO }).where(eq(userPerformerFollows.userId, USER));
    assert.deepEqual(await find(), { notices: 1, users: 1, pushes: 1 });
    assert.deepEqual((await mine())[0]!.dates, ['2031-04-11', '2031-04-12']);
    // A package for a night that is known has the same support act.
    const later = new Date(NOW.getTime() + 48 * 3_600_000);
    await list({ ...golden, at: new Date(later.getTime() - 3_600_000), nights: [{ date: '2031-04-11' }] });
    assert.equal((await find(later))!.notices, 0);
  });

  it('is each followed artist who joins, also one after another', async () => {
    await followArtist();
    const [third] = await db.insert(performers).values({ name: `${P} Third` }).returning();
    await followArtist(third!.id);
    const day = (n: number) => new Date(NOW.getTime() + n * 24 * 3_600_000);
    const bill = await list({
      kind: 'festival', headliner: 'Bay Lights', productionName: 'Bay Lights', headlinerPerformerId: null,
      at: LONG_AGO, supportPerformerIds: [star], nights: [{ date: '2031-06-01' }],
    });
    await find(day(-1));
    for (const [n, ids] of [[0, [star, artist]], [5, [star, artist, third!.id]]] as const) {
      await db.update(announcements).set({ supportPerformerIds: [...ids] }).where(eq(announcements.id, bill.id));
      assert.equal((await find(day(n)))!.notices, 1, `day ${n}`);
      assert.equal((await find(day(n + 1)))!.notices, 0, `day ${n}, again`);
    }
    const told = await db.select().from(showNotices).where(eq(showNotices.userId, USER)).orderBy(asc(showNotices.createdAt));
    assert.deepEqual(told.map((notice) => notice.performerIds), [[artist], [third!.id]]);
  });

  it('is a support act on the night they play, not on the other one that is new', async () => {
    await followArtist();
    await list({ headliner: `${P} Golden Hour`, headlinerPerformerId: star, nights: [{ date: '2031-04-11' }] });
    const saturday = await list({ headliner: `${P} Golden Hour`, headlinerPerformerId: star, supportPerformerIds: [artist], nights: [{ date: '2031-04-12' }] });
    assert.equal((await find())!.notices, 1);
    const [notice] = await mine();
    assert.deepEqual([notice!.dates, notice!.announcementId], [['2031-04-12'], saturday.id]);
  });

  it('is not a show that was called off, or a night that is over', async () => {
    await followArtist();
    const off = await list({ nights: [{ date: '2031-04-11' }] });
    await db.update(performances).set({ status: 'cancelled' }).where(eq(performances.announcementId, off.id));
    await list({ onSaleStatus: 'cancelled', nights: [{ date: '2031-04-20' }] });
    await list({ nights: [{ date: '2031-03-01' }] });
    assert.equal((await find())!.notices, 0);

    await list({ nights: [{ date: '2031-03-02' }] });
    assert.equal((await find())!.pushes, 1);
    const sent: unknown[] = [];
    await deliverDuePushes(db, async (message) => (sent.push(message), { kind: 'accepted' as const }), () => new Date('2031-03-03T09:00:00Z'), { userIds: [USER] });
    assert.equal(sent.length, 0);
    const [push] = await db.select().from(pushNotifications).where(eq(pushNotifications.userId, USER));
    assert.equal(push!.reason, 'show_over');
  });

  it('is a festival with their favorites on it, once', async () => {
    await followArtist();
    await followArtist(star);
    await list({
      kind: 'festival', headliner: 'Bay Lights', productionName: 'Bay Lights', headlinerPerformerId: null,
      supportPerformerIds: [artist, star], nights: [{ date: '2031-06-01' }, { date: '2031-06-02' }],
    });
    assert.equal((await find())!.notices, 1);
    const [notice] = await mine();
    assert.equal((await wordsOf(notice!.id)).title, 'Two favorites at Bay Lights');
  });

  it('is an artist they have seen, when they asked for that', async () => {
    const [show] = await db.insert(shows).values({ userId: USER, venueId: venue, kind: 'concert', state: 'past', date: '2030-04-11' }).returning();
    await db.insert(showPerformers).values({ showId: show!.id, performerId: artist, role: 'headliner', sortOrder: 0 });
    await list({ nights: [{ date: '2031-04-11' }] });
    assert.equal((await find())!.notices, 0);
    await db.update(userPreferences).set({ seenArtistAlerts: true, followAlerts: false }).where(eq(userPreferences.userId, USER));
    await db.update(shows).set({ attendance: 'missed' }).where(eq(shows.id, show!.id));
    assert.equal((await find())!.notices, 0);
    await db.update(shows).set({ attendance: null }).where(eq(shows.id, show!.id));
    assert.equal((await find())!.notices, 1);
    assert.equal((await wordsOf((await mine())[0]!.id)).why, 'You’ve seen this artist before.');
  });

  it("is not what a venue's website already had when it was first read", async () => {
    await followVenue();
    const listed = async (date: string, firstSeenAt: Date) => {
      const [production] = await db.insert(listedProductions).values({
        source: P, title: 'Rent', url: `https://example.test/${date}`, firstSeenAt, lastSeenAt: NOW,
      }).returning();
      const [night] = await db.insert(listedPerformances).values({
        productionId: production!.id, sourceId: date, localDate: date, timeZone: 'America/Los_Angeles', status: 'scheduled', firstSeenAt, lastSeenAt: NOW,
      }).returning();
      await list({ headliner: date, productionName: date, kind: 'theatre', headlinerPerformerId: null, nights: [{ date, sourceId: night!.id }] });
    };
    await listed('2031-04-11', hoursAgo(20));
    await listed('2031-04-12', hoursAgo(2));
    await find();
    assert.deepEqual((await mine()).map((notice) => notice.dates), [['2031-04-12']]);
  });

  it("is a night the venue's website added after Ticketmaster took over, which nobody could see", async () => {
    await followVenue();
    const title = `${P} Musical`;
    const [production] = await db.insert(listedProductions).values({
      source: P, url: 'https://venue.test/musical', title, firstSeenAt: LONG_AGO, lastSeenAt: NOW, shownVenueId: venue,
    }).returning();
    await db.insert(listedPerformances).values([{ localDate: '2031-04-11', shownAt: LONG_AGO }, { localDate: '2031-04-18', shownAt: null }].map((night) => ({
      ...night, productionId: production!.id, sourceId: night.localDate, localTime: '20:00', timeZone: 'America/Los_Angeles', status: 'scheduled' as const,
      firstSeenAt: hoursAgo(24 * 5), lastSeenAt: NOW,
    })));
    const { id } = await list({
      kind: 'theatre', headliner: title, productionName: title, headlinerPerformerId: null, nights: [{ date: '2031-04-11' }, { date: '2031-04-18' }],
    });
    await db.update(performances).set({ source: 'ticketmaster' }).where(eq(performances.announcementId, id));
    await find();
    assert.deepEqual((await mine()).map(({ kind, dates }) => ({ kind, dates })), [{ kind: 'extension', dates: ['2031-04-18'] }]);

    // One inside a run they knew to go on longer isn't an extension of it.
    await db.delete(showNotices).where(eq(showNotices.userId, USER));
    await db.update(listedPerformances).set({ localDate: '2031-04-25', shownAt: LONG_AGO }).where(and(eq(listedPerformances.productionId, production!.id), eq(listedPerformances.localDate, '2031-04-18')));
    await db.update(performances).set({ firstSeenAt: LONG_AGO }).where(and(eq(performances.announcementId, id), eq(performances.localDate, '2031-04-11')));
    await db.insert(performances).values({ source: 'ticketmaster', sourceId: randomUUID(), venueId: venue, announcementId: id, localDate: '2031-04-25', localTime: '20:00', firstSeenAt: FRESH });
    await db.update(announcements).set({ runEndDate: '2031-04-25' }).where(eq(announcements.id, id));
    await find();
    assert.deepEqual((await mine()).map(({ kind, dates }) => ({ kind, dates })), [{ kind: 'added_night', dates: ['2031-04-18'] }]);
  });

  it('is one notification when there is a lot of it', async () => {
    await followVenue();
    for (let i = 1; i <= 5; i++) await list({ headliner: `Act ${i}`, headlinerPerformerId: null, nights: [{ date: `2031-04-1${i}` }] });
    assert.deepEqual(await find(), { notices: 5, users: 1, pushes: 1 });
    const [push] = await db.select().from(pushNotifications).where(eq(pushNotifications.userId, USER));
    assert.deepEqual([push!.kind, push!.noticeId, push!.showId], ['notices', null, null]);
    // Either of the two settings is enough for one that is about several.
    await db.update(userPreferences).set({ followAlerts: false, seenArtistAlerts: true }).where(eq(userPreferences.userId, USER));
    const sent: unknown[] = [];
    await deliverDuePushes(db, async (message) => (sent.push(message), { kind: 'accepted' as const }), () => new Date('2031-03-02T18:00:00Z'), { userIds: [USER] });
    assert.match(JSON.stringify(sent), /discover\?tab=new/);
  });
});

describe('the morning email without news from who they follow', () => {
  const sunday = new Date('2031-03-02T16:00:00Z'); // 8 AM in San Francisco
  async function morning() {
    const sent: { subject: string; html: string }[] = [];
    await runDailyDigest({
      resend: { emails: { send: async (mail) => (sent.push(mail), { data: { id: '1' }, error: null }) } }, alerts: true, now: sunday, userIds: [USER],
    });
    return sent.map(({ subject, html }) => ({ subject, html: html.replace(/<!-- -->/g, '') }));
  }
  beforeEach(async () => {
    await db.insert(userRegions).values([
      { userId: USER, cityName: 'Denver', latitude: 39.7, longitude: -105, radiusMiles: 25 },
      { userId: USER, cityName: 'San Francisco', latitude: 37.77, longitude: -122.43, radiusMiles: 25 },
    ]);
  });

  it('leads with a show just announced near them, not the one that is soonest', async () => {
    await db.update(performers).set({ upcomingEvents: 5 }).where(eq(performers.id, artist));
    await db.update(performers).set({ upcomingEvents: 9 }).where(eq(performers.id, star));
    await list({ nights: [{ date: '2031-03-08' }], headliner: 'Old Sale', headlinerPerformerId: null, onSaleDate: LONG_AGO, onSaleStatus: 'on_sale' });
    const fresh = await list({ nights: [{ date: '2031-09-10' }], onSaleDate: new Date('2031-03-07T18:00:00Z') });
    await db.insert(performanceSales).values({ performanceId: fresh.nights[0]!.id, kind: 'presale', name: 'Artist presale', startsAt: new Date('2031-03-03T18:00:00Z'), lastSeenAt: NOW, firstSeenAt: NOW });
    await list({ venueId: far, nights: [{ date: '2031-09-12' }], headliner: `${P} Golden Hour`, headlinerPerformerId: star, onSaleDate: new Date('2031-03-07T18:00:00Z') });
    // Most of their own shows are in San Francisco, so the smaller act there wins.
    await db.insert(shows).values({ userId: USER, venueId: venue, kind: 'concert', state: 'past', date: '2030-05-01' });

    const [email, ...more] = await morning();
    assert.equal(more.length, 0);
    assert.equal(email!.subject, `Just announced: ${P} North Coast at ${P} The Independent`);
    for (const text of ['Just announced near you', 'Artist presale', 'Tomorrow, 10 AM PT', `${P} Golden Hour`, 'All new in Discover', '2 shows', '1 show']) assert.ok(email!.html.includes(text), text);
    assert.ok(!email!.html.includes('Old Sale'));
  });

  it('names a show we had already, the first time its tickets have a date, and only then', async () => {
    const old = await list({ at: LONG_AGO, nights: [{ date: '2031-09-10' }] });
    assert.deepEqual(await morning(), [], 'nothing to say yet');
    const sale = { performanceId: old.nights[0]!.id, kind: 'presale' as const, name: 'Artist presale', startsAt: new Date('2031-03-05T18:00:00Z'), lastSeenAt: NOW };
    const [row] = await db.insert(performanceSales).values({ ...sale, firstSeenAt: LONG_AGO }).returning();
    assert.deepEqual(await morning(), [], 'known for weeks');
    // It was listed without a time, which came last night.
    await db.update(performanceSales).set({ movedAt: FRESH }).where(eq(performanceSales.id, row!.id));
    const [email] = await morning();
    assert.equal(email!.subject, `Just announced: ${P} North Coast at ${P} The Independent`);
  });

  it('leaves out what is called off, over, or saved already', async () => {
    const onSaleDate = new Date('2031-03-07T18:00:00Z');
    await followVenue();
    await list({ nights: [{ date: '2031-04-01' }], headliner: 'Called off', headlinerPerformerId: null, onSaleDate: LONG_AGO, onSaleStatus: 'cancelled' });
    await list({ nights: [{ date: '2031-03-01' }], headliner: 'Last night', headlinerPerformerId: null, onSaleDate });
    const mine = await list({ nights: [{ date: '2031-04-11' }], onSaleDate });
    await db.insert(shows).values({ userId: USER, venueId: venue, kind: 'concert', state: 'watching', date: '2031-04-11', performanceId: mine.nights[0]!.id });
    assert.deepEqual(await morning(), []);
  });

  it("isn't sent for shows that are only new to Discover", async () => {
    await list({ nights: [{ date: '2031-03-08' }], onSaleDate: LONG_AGO, onSaleStatus: 'on_sale' });
    assert.deepEqual(await morning(), []);
  });

  it('puts first a show they watch whose tickets open today, unless they muted it', async () => {
    const { id, nights } = await list({ at: LONG_AGO, nights: [{ date: '2031-04-11' }], onSaleDate: new Date('2031-03-02T18:00:00Z') });
    await db.insert(performanceSales).values({ performanceId: nights[0]!.id, kind: 'public', startsAt: new Date('2031-03-02T18:00:00Z'), lastSeenAt: NOW, firstSeenAt: NOW });
    const [show] = await db.insert(shows).values({ userId: USER, venueId: venue, kind: 'concert', state: 'watching', date: '2031-04-11', performanceId: nights[0]!.id, alertsMuted: true }).returning();
    assert.ok(id);
    assert.deepEqual(await morning(), []);
    await db.update(shows).set({ alertsMuted: false }).where(eq(shows.id, show!.id));
    const [email] = await morning();
    assert.equal(email!.subject, `${P} North Coast tickets open at 10 AM PT`);
    assert.ok(email!.html.includes(`/shows/${show!.id}`) && email!.html.includes('General sale'));
  });
});

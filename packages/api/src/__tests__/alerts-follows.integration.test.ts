/** Alert settings, and which follows count on Free Logbook. */
import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, performers, shows, userPerformerFollows, userPreferences, userVenueFollows } from '@showbook/db';
import { activeFollowIds, followImported } from '../active-follows';
import { appRouter } from '../root';
import { createContext } from '../trpc';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'b05b0003';
const artist = (n: number) => fakeUuid(PREFIX, `artist-${n}`);
const venue = (n: number) => fakeUuid(PREFIX, `venue-${n}`);
const saved = { ...process.env };
const plans = () => Object.assign(process.env, { BILLING_MODE: 'test', ACCESS_POLICY: 'enforce' });

async function user(name: string, artists = 0, venues = 0) {
  const id = `${PREFIX}-${name}`;
  await createTestUser(id);
  const followedAt = (n: number) => new Date(Date.UTC(2026, 0, n));
  for (let n = 1; n <= artists; n++) await db.insert(userPerformerFollows).values({ userId: id, performerId: artist(n), followedAt: followedAt(n) });
  for (let n = 1; n <= venues; n++) await db.insert(userVenueFollows).values({ userId: id, venueId: venue(n), followedAt: followedAt(n) });
  return { id, api: callerFor(id) };
}
const clean = async () => {
  for (let n = 1; n <= 5; n++) {
    await db.delete(userPerformerFollows).where(eq(userPerformerFollows.performerId, artist(n)));
    await db.delete(userVenueFollows).where(eq(userVenueFollows.venueId, venue(n)));
  }
  await cleanupByPrefix(PREFIX);
};

before(async () => {
  await clean();
  for (let n = 1; n <= 5; n++) {
    await db.insert(performers).values({ id: artist(n), name: `Artist ${n}` }).onConflictDoNothing();
    await createTestVenue({ id: venue(n), name: `${PREFIX} Hall ${n}`, city: 'Oakland' });
  }
});
after(clean);
afterEach(() => { process.env = { ...saved }; });

describe('which follows count', () => {
  it('all of them while the plans are off', async () => {
    const { api } = await user('off', 5, 2);
    const list = await api.follows.list();
    assert.equal(list.limits, null);
    assert.ok([...list.artists, ...list.venues].every((f) => f.active));
  });

  it('the newest on Free, until somebody chooses, and the rest stay followed', async () => {
    const { id, api } = await user('free', 5, 2);
    plans();
    const before = await api.follows.list();
    assert.deepEqual(before.limits, { artists: 3, venues: 1 });
    assert.deepEqual(before.artists.map((f) => [f.name, f.active]), [
      ['Artist 5', true], ['Artist 4', true], ['Artist 3', true], ['Artist 2', false], ['Artist 1', false],
    ]);
    const after = await api.follows.setActive({ artistIds: [artist(1), artist(5), fakeUuid(PREFIX, 'nobody')], venueIds: [venue(1)] });
    assert.deepEqual(after.artists.filter((f) => f.active).map((f) => f.name), ['Artist 5', 'Artist 1']);
    assert.equal(after.artists.length, 5);
    assert.deepEqual(await activeFollowIds(db, id, 'venues'), [venue(1)]);
    await assert.rejects(api.follows.setActive({ artistIds: [1, 2, 3, 4].map(artist), venueIds: [] }), { code: 'FORBIDDEN' });
    assert.deepEqual(await activeFollowIds(db, id, 'artists'), [artist(5), artist(1)], 'and nothing changed');
    process.env = { ...saved };
    assert.equal((await activeFollowIds(db, id, 'artists')).length, 5, 'Pro brings all of them back');
  });

  it('one more asks which gives way, and a replaced one stays followed', async () => {
    const { id, api } = await user('full', 0, 1);
    plans();
    await assert.rejects(api.venues.follow({ venueId: venue(2) }), (err: Error & { info?: unknown }) => {
      assert.deepEqual(err.info, { kind: 'venues', max: 1, active: [{ id: venue(1), name: `${PREFIX} Hall 1` }], wanted: `${PREFIX} Hall 2` });
      return true;
    });
    assert.equal((await api.follows.list()).venues.length, 1);
    await api.venues.follow({ venueId: venue(2), replacing: venue(1) });
    assert.deepEqual((await api.follows.list()).venues.map((f) => [f.id, f.active]), [[venue(2), true], [venue(1), false]]);
    await api.venues.follow({ venueId: venue(2) });
    await api.venues.follow({ venueId: venue(1), replacing: venue(2) });
    assert.deepEqual(await activeFollowIds(db, id, 'venues'), [venue(1)]);
  });

  it('two at once get one place', async () => {
    const { id, api } = await user('race', 0, 0);
    plans();
    const results = await Promise.allSettled([api.venues.follow({ venueId: venue(1) }), api.venues.follow({ venueId: venue(2) })]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal((await activeFollowIds(db, id, 'venues')).length, 1);
  });

  it('an import follows everything and pushes out nothing', async () => {
    const { id } = await user('import', 2, 0);
    plans();
    for (const n of [3, 4, 5]) await followImported(db, id, artist(n));
    assert.deepEqual((await activeFollowIds(db, id, 'artists')).sort(), [artist(1), artist(2), artist(3)].sort());
    process.env = { ...saved };
    assert.equal((await activeFollowIds(db, id, 'artists')).length, 5);
  });
});

describe('alert settings', () => {
  it("aren't there while the screens are off", async () => {
    const { api } = await user('hidden');
    assert.equal(await api.alerts.get(), null);
    await assert.rejects(api.alerts.save({ push: false }), { code: 'NOT_FOUND' });
  });

  it('start with quiet nights, and keep what is saved', async () => {
    const { id, api } = await user('settings');
    process.env.SHOW_ALERTS = 'on';
    const first = (await api.alerts.get())!;
    assert.deepEqual(
      [first.push, first.dailyEmail, first.follows, first.seenArtists, first.quietStart, first.quietEnd, first.hasPhone, first.tier],
      [true, true, true, false, '22:00', '08:00', false, 'pro'],
    );
    await api.alerts.save({ quietStart: '23:30', presalePrograms: [' Citi ', 'citi', '', 'SFJAZZ'] });
    await api.alerts.save({ dailyEmail: false });
    const now = (await api.alerts.get())!;
    assert.deepEqual([now.quietStart, now.presalePrograms, now.dailyEmail, now.push], ['23:30', ['Citi', 'SFJAZZ'], false, true]);
    await assert.rejects(api.alerts.save({ quietEnd: '24:00' }), { code: 'BAD_REQUEST' });
    await api.alerts.save({});
    const [row] = await db.select().from(userPreferences).where(eq(userPreferences.userId, id));
    assert.equal(row!.emailNotifications, false);
  });

  it('quiet hours go by the clock of the phone or browser used last', async () => {
    const { id } = await user('zones');
    process.env.SHOW_ALERTS = 'on';
    const from = (timeZone: string) => appRouter.createCaller(createContext({ session: { user: { id } }, timeZone }));
    assert.equal((await from('America/Denver').alerts.get())!.timeZone, 'America/Denver');
    await from('America/Denver').alerts.save({ quietStart: '21:00' });
    await from('Europe/Paris').alerts.save({ quietStart: '20:00' });
    const stored = async () => (await db.select().from(userPreferences).where(eq(userPreferences.userId, id)))[0]!.timeZone;
    assert.equal(await stored(), 'Europe/Paris');
    assert.equal((await from('not a place').alerts.get())!.timeZone, 'Europe/Paris');
    assert.equal((await from('Asia/Tokyo').alerts.get())!.timeZone, 'Asia/Tokyo', 'before it is stored');
  });

  it('say what a plan covers', async () => {
    const { api } = await user('plan');
    process.env.SHOW_ALERTS = 'on';
    plans();
    const settings = (await api.alerts.get())!;
    assert.deepEqual([settings.tier, settings.passShowId], ['free', null]);
  });

  it('mute only their own show', async () => {
    const mine = await user('mute');
    const other = await user('mute-other');
    process.env.SHOW_ALERTS = 'on';
    const showId = fakeUuid(PREFIX, 'show');
    await createTestShow({ id: showId, userId: mine.id, venueId: venue(1), state: 'watching', date: '2031-08-10' });
    await assert.rejects(other.api.alerts.muteShow({ showId, muted: true }), { code: 'NOT_FOUND' });
    const seen = async (who: typeof mine) => (await who.api.alerts.get({ showId }))!.show;
    assert.deepEqual(await seen(mine), { id: showId, title: `${PREFIX} Hall 1`, muted: false });
    assert.equal(await seen(other), null);
    await mine.api.alerts.muteShow({ showId, muted: true });
    assert.equal((await seen(mine))!.muted, true);
    assert.equal((await db.select().from(shows).where(eq(shows.id, showId)))[0]!.alertsMuted, true);
  });
});

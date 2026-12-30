/**
 * The demo account against real Postgres: seeding, the daily refresh, and
 * the read-only rule every visitor's session runs under.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/demo.integration.test.ts
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { db, pgClient, performers, showPerformers, shows, userRegions, users } from '@showbook/db';
import { AI_CONSENT_REQUIRED_MESSAGE, DEMO_USER_ID } from '@showbook/shared';
import { DemoReadOnlyError, ensureDemoUser } from '../demo';
import { DEMO_SHOWS } from '../demo-data';
import { appRouter } from '../root';
import { getUserAccess, musicServices } from '../user-access';
import { APPLE_ENV } from './_fake-apple-music';
import { callerFor, withTimeout } from './_test-helpers';

const savedFlag = process.env.SHOWBOOK_DEMO_ENABLED;
const demoShows = () => db.select().from(shows).where(eq(shows.userId, DEMO_USER_ID));

describe('demo account', () => {
  before(async () => {
    process.env.SHOWBOOK_DEMO_ENABLED = '1';
    await db.delete(users).where(eq(users.id, DEMO_USER_ID));
  });

  after(async () => {
    if (savedFlag === undefined) delete process.env.SHOWBOOK_DEMO_ENABLED;
    else process.env.SHOWBOOK_DEMO_ENABLED = savedFlag;
    await withTimeout(10_000, async () => {
      await db.delete(users).where(eq(users.id, DEMO_USER_ID));
      await pgClient.end({ timeout: 5 });
    });
  });

  it('seeds once when two visitors arrive together', async () => {
    await Promise.all([ensureDemoUser(), ensureDemoUser()]);
    assert.equal((await demoShows()).length, DEMO_SHOWS.length);
    const regions = await db.select().from(userRegions).where(eq(userRegions.userId, DEMO_USER_ID));
    assert.equal(regions.length, 1);
  });

  it('keeps show ids and moves the dates on a later day', async () => {
    const before = new Map((await demoShows()).map((s) => [s.id, s.date]));
    await ensureDemoUser({ now: new Date(Date.now() + 10 * 86_400_000) });
    for (const s of await demoShows()) {
      const was = Date.parse(before.get(s.id)!);
      assert.equal(Date.parse(s.date!) - was, 10 * 86_400_000, s.id);
    }
    const cast = await db
      .select()
      .from(showPerformers)
      .innerJoin(shows, eq(shows.id, showPerformers.showId))
      .where(eq(shows.userId, DEMO_USER_ID));
    const expected = DEMO_SHOWS.reduce((n, s) => n + (s.headliner ? 1 : 0) + (s.support?.length ?? 0), 0);
    assert.equal(cast.length, expected);
    await ensureDemoUser();
  });

  it('uses the artist rows the catalog already has', async () => {
    const rows = await db.select().from(performers).where(eq(performers.name, 'Wolf Parade'));
    await ensureDemoUser({ force: true });
    const again = await db.select().from(performers).where(eq(performers.name, 'Wolf Parade'));
    assert.equal(again.length, rows.length);
  });

  it('answers queries', async () => {
    const list = await callerFor(DEMO_USER_ID).shows.list({});
    assert.equal(list.length, DEMO_SHOWS.length);
  });

  it('refuses every protected mutation before it runs', async () => {
    const procedures = Object.entries(
      (appRouter as unknown as { _def: { procedures: Record<string, { _def: { type: string } }> } })._def
        .procedures,
    );
    const mutations = procedures.filter(([, p]) => p._def.type === 'mutation').map(([path]) => path);
    assert.ok(mutations.length > 50);
    const caller = callerFor(DEMO_USER_ID) as unknown as Record<
      string,
      Record<string, (input?: unknown) => Promise<unknown>>
    >;
    // Admin procedures that live outside the admin router.
    const adminElsewhere = [
      'eval.deleteSpecialEventRule',
      'eval.rerunShow',
      'eval.upsertSpecialEventRule',
      'venues.saveScrapeConfig',
    ];
    const isAdminPath = (path: string) => path.startsWith('admin.') || adminElsewhere.includes(path);
    const ran: string[] = [];
    for (const path of mutations) {
      const [router, name] = path.split('.') as [string, string];
      const err = await caller[router]![name]!(undefined).then(
        () => null,
        (e: unknown) => e,
      );
      // Admin procedures refuse everyone but an operator, demo or not.
      const refused =
        err instanceof DemoReadOnlyError ||
        (isAdminPath(path) && err instanceof TRPCError && err.code === 'FORBIDDEN');
      if (!refused) ran.push(path);
    }
    // The two lookups behind Add write nothing (DEMO_LOOKUPS), and public
    // client telemetry writes a log line, not a row.
    assert.deepEqual(ran.sort(), [
      'enrichment.fetchTMEventByUrl',
      'enrichment.parseChat',
      'telemetry.logEvent',
    ]);
  });

  it('sends nothing to AI for an app that does not say the visitor agreed', async () => {
    // Its yes can't be saved on the shared account, so it comes with the call.
    await assert.rejects(
      callerFor(DEMO_USER_ID).enrichment.parseChat({ freeText: 'Radiohead at MSG' }),
      (err: unknown) =>
        err instanceof TRPCError &&
        err.code === 'PRECONDITION_FAILED' &&
        err.message === AI_CONSENT_REQUIRED_MESSAGE,
    );
  });

  it('never has Gmail, Spotify or Apple Music, whatever the switches say', async (t) => {
    const saved = Object.keys(APPLE_ENV).map((name) => [name, process.env[name]] as const);
    t.after(() => {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    Object.assign(process.env, APPLE_ENV);
    await db
      .update(users)
      .set({ gmailEnabled: true, spotifyEnabled: true })
      .where(eq(users.id, DEMO_USER_ID));
    assert.deepEqual(await getUserAccess(DEMO_USER_ID), {
      approved: true,
      gmail: false,
      spotify: false,
      appleMusic: false,
    });
    const demoServices = musicServices({ id: DEMO_USER_ID, spotifyEnabled: true });
    const otherServices = musicServices({ id: 'someone-else', spotifyEnabled: true });
    assert.deepEqual(
      [demoServices.spotify.available, demoServices.appleMusic.available],
      [false, false],
    );
    assert.deepEqual(
      [otherServices.spotify.available, otherServices.appleMusic.available],
      [true, true],
    );
  });

  it('ends its sessions when the demo is switched off', async () => {
    delete process.env.SHOWBOOK_DEMO_ENABLED;
    await assert.rejects(
      callerFor(DEMO_USER_ID).shows.list({}),
      (err) => err instanceof TRPCError && err.code === 'UNAUTHORIZED',
    );
    assert.equal((await getUserAccess(DEMO_USER_ID))?.approved, false);
    process.env.SHOWBOOK_DEMO_ENABLED = '1';
  });
});

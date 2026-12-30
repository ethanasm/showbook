/**
 * Integration tests for upsertProviderUser in apps/web/lib/mobile-token.ts.
 *
 * These tests require a real Postgres database (the showbook_e2e database).
 * They are excluded from the unit-test glob and run via:
 *   pnpm test:integration
 * which sets DATABASE_URL to the e2e database.
 *
 * Skip gracefully when DATABASE_URL is not set so local development without
 * a running database doesn't break.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, accounts, users, eq, and } from '@showbook/db';
import { sql } from 'drizzle-orm';
import {
  appRouter,
  chargePaidCall,
  countersUsable,
  createContext,
  runAsUserId,
  userDailyUsage,
} from '@showbook/api';
import { upsertProviderUser } from '../../lib/mobile-token';
import { EMAIL_TAKEN_REDIRECT, EmailTakenError } from '../../lib/email-linking';
import { completeMobileSignIn } from '../../lib/mobile-signin';
import { webSignedIn, webSignIn } from '../../lib/web-sign-in';
import { findUserByEmail, linkedEmail } from '../../lib/user-by-email';

const HAS_DB = Boolean(process.env.DATABASE_URL);

/**
 * Wrap a hook in a wall-clock timeout. Node's --test-timeout only applies to
 * `it()` callbacks; DB-touching `before`/`after` hooks can hang otherwise.
 */
async function withTimeout<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Hook exceeded ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([fn(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Test prefix for deterministic cleanup
// ---------------------------------------------------------------------------
const PREFIX = 'mtit-'; // mobile-token integration test

async function cleanupTestRows() {
  const p = `${PREFIX}%`;
  // accounts reference users via FK (ON DELETE CASCADE), but we delete
  // accounts first via the providerAccountId prefix to be explicit.
  await db.execute(
    sql`DELETE FROM accounts WHERE provider_account_id LIKE ${p}`,
  );
  // Delete any remaining users whose email matches our test prefix.
  // Some may be "loser" users from concurrent tests (no accounts row).
  await db.execute(
    sql`DELETE FROM users WHERE lower(email) LIKE ${p}`,
  );
}

function makeGoogleSub(suffix: string) {
  return `${PREFIX}${suffix}`;
}

function makeEmail(suffix: string) {
  return `${PREFIX}${suffix}@test.local`;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('upsertProviderUser — integration', { skip: !HAS_DB }, () => {
  before(async () => {
    await withTimeout(10_000, cleanupTestRows);
  });

  after(async () => {
    await withTimeout(10_000, cleanupTestRows);
  });

  it('sequential first-login then second-login returns the same userId, no duplicate rows', async () => {
    const googleSub = makeGoogleSub('seq-001');
    const email = makeEmail('seq-001');

    const result1 = await upsertProviderUser({
      provider: 'google',
      providerAccountId: googleSub,
      email,
      name: 'Seq User',
      image: null,
      emailVerified: true,
      linkByEmail: false,
    });

    const result2 = await upsertProviderUser({
      provider: 'google',
      providerAccountId: googleSub,
      email,
      name: 'Seq User',
      image: null,
      emailVerified: true,
      linkByEmail: false,
    });

    assert.equal(result1.id, result2.id, 'both calls should return the same userId');

    // Verify exactly one users row and one accounts row
    const userRows = await db.select().from(users).where(eq(users.id, result1.id));
    assert.equal(userRows.length, 1, 'exactly one users row');

    const accountRows = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.provider, 'google'),
          eq(accounts.providerAccountId, googleSub),
        ),
      );
    assert.equal(accountRows.length, 1, 'exactly one accounts row');
    assert.equal(accountRows[0]!.userId, result1.id, 'accounts row points at correct user');
  });

  it('concurrent first-logins for the same googleSub result in exactly one accounts row', async () => {
    const googleSub = makeGoogleSub('conc-001');
    const email = makeEmail('conc-001');

    // Fire two upsertProviderUser calls concurrently without awaiting between
    const [result1, result2] = await Promise.all([
      upsertProviderUser({
        provider: 'google',
        providerAccountId: googleSub,
        email,
        name: 'Conc User',
        image: null,
        emailVerified: true,
        linkByEmail: false,
      }),
      upsertProviderUser({
        provider: 'google',
        providerAccountId: googleSub,
        email,
        name: 'Conc User',
        image: null,
        emailVerified: true,
        linkByEmail: false,
      }),
    ]);

    // Both calls must have resolved to the same userId (whichever transaction won)
    assert.equal(result1.id, result2.id, 'concurrent calls must return the same userId');

    // Exactly one accounts row must exist for this google sub
    const accountRows = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.provider, 'google'),
          eq(accounts.providerAccountId, googleSub),
        ),
      );
    assert.equal(accountRows.length, 1, 'exactly one accounts row even under concurrency');

    // The winning accounts row must point at the winning user
    const winningUserId = accountRows[0]!.userId;
    assert.equal(result1.id, winningUserId, 'returned userId matches the accounts row userId');

    // NOTE: In the concurrent case, a "loser" users row may exist (no accounts
    // row pointing at it). That is expected and documented in the upsert
    // comment. We only assert there's no SECOND accounts row.
  });

  it('gives Google and Apple sign-ins with the same verified address one account', async () => {
    const email = makeEmail('link-001');
    // A leftover row from a lost race must not win.
    await db.insert(users).values({ email, name: 'Leftover', createdAt: new Date(0) });
    const google = await upsertProviderUser({
      provider: 'google',
      providerAccountId: makeGoogleSub('link-google'),
      email: makeEmail('link-002'),
      name: 'Link',
      image: null,
      emailVerified: true,
      linkByEmail: false,
    });
    await db.update(users).set({ email }).where(eq(users.id, google.id));

    const apple = {
      provider: 'apple' as const,
      providerAccountId: makeGoogleSub('link-apple'),
      email: email.toUpperCase(),
      name: null,
      image: null,
      emailVerified: true,
      linkByEmail: true,
    };
    const linked = await upsertProviderUser(apple);
    assert.equal(linked.id, google.id);
    assert.deepEqual([google.isNewUser, linked.isNewUser], [true, false]);
    assert.equal(linked.name, 'Link');
    const [row] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, google.id), eq(accounts.provider, 'apple')));
    assert.equal(row?.providerAccountId, apple.providerAccountId);
  });

  it('stores addresses in lower case and finds old rows that are not', async () => {
    const email = makeEmail('Case-001');
    const args = { provider: 'google' as const, name: null, image: null, emailVerified: true, linkByEmail: false };
    const fresh = await upsertProviderUser({ ...args, email, providerAccountId: makeGoogleSub('case') });
    assert.equal(fresh.email, email.toLowerCase());
    await db.update(users).set({ email }).where(eq(users.id, fresh.id));
    assert.equal((await findUserByEmail(db, email.toLowerCase()))?.id, fresh.id);
  });

  it('finds the stored address of a linked account, whatever the provider says now', async () => {
    const account = { provider: 'google' as const, providerAccountId: makeGoogleSub('moved') };
    assert.equal(await linkedEmail(db, account), null);
    const email = makeEmail('moved-old');
    await upsertProviderUser({ ...account, email, name: null, image: null, emailVerified: true, linkByEmail: false });
    assert.equal(await linkedEmail(db, account), email);
  });

  // The website's real callback, as Auth.js calls it on a first sign-in.
  const web = (provider: string, sub: string, profile: { email: string; hd?: string; email_verified?: boolean }) =>
    webSignIn({
      user: { email: profile.email },
      account: { provider, providerAccountId: sub, type: 'oidc' },
      profile: { email_verified: true, ...profile },
    } as Parameters<typeof webSignIn>[0]);

  const appleOwner = (suffix: string, email: string) =>
    upsertProviderUser({
      provider: 'apple',
      providerAccountId: makeGoogleSub(suffix),
      email,
      name: null,
      image: null,
      emailVerified: true,
      linkByEmail: true,
    });

  it('does not open an existing account for a Google address Google does not host', async () => {
    const email = makeEmail('taken');
    const owner = await appleOwner('taken-apple', email);
    const sub = makeGoogleSub('taken-google');
    const google = { provider: 'google' as const, providerAccountId: sub };
    const signIn = { ...google, email: email.toUpperCase(), name: null, image: null, emailVerified: true };

    await assert.rejects(upsertProviderUser({ ...signIn, linkByEmail: false }), EmailTakenError);
    const response = await completeMobileSignIn({ ...signIn, linkByEmail: false }, 'x'.repeat(32));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'email_taken' });
    assert.equal(await web('google', sub, { email }), EMAIL_TAKEN_REDIRECT);
    assert.equal(await linkedEmail(db, google), null);
    assert.equal((await db.select().from(users).where(eq(users.email, email))).length, 1);

    // The same address on Google Workspace links, and stays linked without the claim.
    assert.equal(await web('google', sub, { email, hd: 'test.local' }), true);
    assert.equal((await upsertProviderUser({ ...signIn, linkByEmail: true })).id, owner.id);
    assert.equal(await web('google', sub, { email }), true);
    assert.equal((await upsertProviderUser({ ...signIn, linkByEmail: false })).id, owner.id);
  });

  it('lets a new address and Apple through, and keeps an earlier refusal', async () => {
    const email = makeEmail('gate');
    await appleOwner('gate-apple', email);
    const sub = makeGoogleSub('gate-other');
    assert.equal(await web('google', sub, { email: makeEmail('nobody') }), true);
    assert.equal(await web('apple', sub, { email }), true);
    assert.equal(await web('google', sub, { email, email_verified: false }), false);
  });

  it('gives a new account the limits of its deleted one, in the app and on the website of its deleted one', async () => {
    const saved = process.env.TOKEN_KEY;
    process.env.TOKEN_KEY ??= '0'.repeat(64);
    try {
      assert.ok(await countersUsable());
      const google = { provider: 'google' as const, providerAccountId: makeGoogleSub('again') };
      const email = makeEmail('again');
      const signIn = { ...google, email, name: null, image: null, emailVerified: true, linkByEmail: true };
      const { id: first } = await upsertProviderUser(signIn);
      await runAsUserId(first, () => chargePaidCall('places.photo'));
      const { spentUsd } = await userDailyUsage(first);
      assert.ok(spentUsd > 0);
      const caller = appRouter.createCaller(createContext({ session: { user: { id: first } } }));
      await caller.account.delete({ confirmation: 'DELETE' });

      const response = await completeMobileSignIn(signIn, 'x'.repeat(32));
      const { user } = (await response.json()) as { user: { id: string } };
      assert.notEqual(user.id, first);
      assert.equal((await userDailyUsage(user.id)).spentUsd, spentUsd);

      // The website: Auth.js makes the rows, then fires the event.
      await db.delete(users).where(eq(users.id, user.id));
      const { id: web } = await upsertProviderUser(signIn);
      const account = { ...google, type: 'oidc' as const };
      await webSignedIn({ user: { id: web }, account, isNewUser: false });
      assert.equal((await userDailyUsage(web)).spentUsd, 0);
      await webSignedIn({ user: { id: web }, account, isNewUser: true });
      assert.equal((await userDailyUsage(web)).spentUsd, spentUsd);
    } finally {
      if (saved === undefined) delete process.env.TOKEN_KEY;
    }
  });

  it('finishes a first sign-in that broke off before its account row', async () => {
    const email = makeEmail('half');
    const [half] = await db.insert(users).values({ email }).returning();
    const sub = makeGoogleSub('half');
    assert.equal(await web('google', sub, { email }), true);
    const user = await upsertProviderUser({
      provider: 'google',
      providerAccountId: sub,
      email,
      name: null,
      image: null,
      emailVerified: true,
      linkByEmail: false,
    });
    assert.equal(user.id, half!.id);
  });
});

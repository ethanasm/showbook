/**
 * The plumbing the daily cap rides on: who the cost actor is, how a refusal
 * is shaped for the clients, and the tRPC middleware that connects the two.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';

import {
  currentCostActor,
  isCostExemptEmail,
  parseExemptEmails,
  runAsSystem,
  runAsUser,
} from '../cost-actor';
import { DailyLimitError, isDailyLimitError, nextUtcMidnight } from '../daily-limit';
import { isUniqueViolation } from '../pg-errors';
import {
  _resetPlaceSuggestions,
  recallPlaceName,
  rememberPlaceSuggestions,
} from '../places-suggestions';
import { protectedProcedure, adminProcedure, router } from '../trpc';
import { TmDailyShareError, TMError } from '../ticketmaster';
import { makeFakeDb, fakeCtx } from './_fake-db';

const savedExempt = process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
const savedAdmin = process.env.ADMIN_EMAILS;
afterEach(() => {
  if (savedExempt === undefined) delete process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
  else process.env.SHOWBOOK_COST_EXEMPT_EMAILS = savedExempt;
  if (savedAdmin === undefined) delete process.env.ADMIN_EMAILS;
  else process.env.ADMIN_EMAILS = savedAdmin;
});

describe('cost actor', () => {
  it('is the system when nothing set one', () => {
    assert.deepEqual(currentCostActor(), { kind: 'system' });
  });

  it('follows the request through awaits, timers and nested calls', async () => {
    await runAsUser({ userId: 'u1' }, async () => {
      await new Promise((r) => setTimeout(r, 1));
      assert.deepEqual(currentCostActor(), { kind: 'user', userId: 'u1', exempt: false });
      await Promise.all([
        (async () => assert.equal((currentCostActor() as { userId: string }).userId, 'u1'))(),
        runAsUser({ userId: 'u2', exempt: true }, async () => {
          assert.deepEqual(currentCostActor(), { kind: 'user', userId: 'u2', exempt: true });
        }),
      ]);
      // A job that must not bill the user who happened to trigger it.
      runAsSystem(() => assert.deepEqual(currentCostActor(), { kind: 'system' }));
      assert.equal((currentCostActor() as { userId: string }).userId, 'u1');
    });
    assert.deepEqual(currentCostActor(), { kind: 'system' });
  });

  it('two concurrent requests never see each other', async () => {
    const seen: string[] = [];
    await Promise.all(
      ['a', 'b', 'c'].map((id, i) =>
        runAsUser({ userId: id }, async () => {
          await new Promise((r) => setTimeout(r, 3 - i));
          seen.push(`${id}:${(currentCostActor() as { userId: string }).userId}`);
        }),
      ),
    );
    assert.deepEqual(seen.sort(), ['a:a', 'b:b', 'c:c']);
  });
});

describe('exempt list', () => {
  it('parses a comma-separated list, trimmed and lower-cased', () => {
    assert.deepEqual(parseExemptEmails(' A@x.com, ,b@Y.com,'), ['a@x.com', 'b@y.com']);
    assert.deepEqual(parseExemptEmails(undefined), []);
    assert.deepEqual(parseExemptEmails(''), []);
  });

  it('matches case-insensitively and is closed by default', () => {
    delete process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
    assert.equal(isCostExemptEmail('owner@example.com'), false);
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'Owner@Example.com';
    assert.equal(isCostExemptEmail('owner@example.com'), true);
    assert.equal(isCostExemptEmail('OWNER@EXAMPLE.COM'), true);
    assert.equal(isCostExemptEmail('owner@example.com.evil.test'), false);
    assert.equal(isCostExemptEmail('someone@example.com'), false);
    assert.equal(isCostExemptEmail(null), false);
    assert.equal(isCostExemptEmail(undefined), false);
    assert.equal(isCostExemptEmail(''), false);
  });
});

describe('DailyLimitError', () => {
  it('is a 429 TRPCError carrying which limit and when it resets', () => {
    const now = new Date('2026-12-12T23:59:30Z');
    const err = new DailyLimitError('places', now);
    assert.ok(err instanceof TRPCError);
    assert.equal(err.code, 'TOO_MANY_REQUESTS');
    assert.equal(err.limit, 'places');
    assert.equal(err.resetsAt, '2026-12-13T00:00:00.000Z');
    assert.deepEqual(err.toInfo(), { limit: 'places', resetsAt: '2026-12-13T00:00:00.000Z' });
    assert.match(err.message, /Daily limit reached/);
  });

  it('resets at the next UTC midnight, including across a month and a year', () => {
    assert.equal(nextUtcMidnight(new Date('2026-12-12T00:00:00Z')).toISOString(), '2026-12-13T00:00:00.000Z');
    assert.equal(nextUtcMidnight(new Date('2026-11-30T12:00:00Z')).toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(nextUtcMidnight(new Date('2026-12-31T23:59:59Z')).toISOString(), '2027-01-01T00:00:00.000Z');
  });

  it('isDailyLimitError tells it from every other error', () => {
    assert.equal(isDailyLimitError(new DailyLimitError('spend')), true);
    assert.equal(isDailyLimitError(new TRPCError({ code: 'TOO_MANY_REQUESTS' })), false);
    assert.equal(isDailyLimitError(new Error('Daily limit reached')), false);
    assert.equal(isDailyLimitError(null), false);
  });
});

describe('tRPC wiring', () => {
  const probe = router({
    whoPays: protectedProcedure.query(() => currentCostActor()),
    adminWhoPays: adminProcedure.query(() => currentCostActor()),
    tmShare: protectedProcedure.query(() => {
      throw new TmDailyShareError();
    }),
    tmShareWrapped: protectedProcedure.query(() => {
      // What a procedure that wraps upstream errors produces.
      throw new TRPCError({ code: 'BAD_GATEWAY', message: 'upstream', cause: new TmDailyShareError() });
    }),
    tmOther: protectedProcedure.query(() => {
      throw new TMError('Ticketmaster API error: 429', 429);
    }),
    overCap: protectedProcedure.query(() => {
      throw new DailyLimitError('spend');
    }),
  });
  const call = (opts: Parameters<typeof makeFakeDb>[0] = {}) =>
    probe.createCaller(fakeCtx(makeFakeDb(opts)) as never);

  it('runs every protected procedure as the signed-in user', async () => {
    assert.deepEqual(await call().whoPays(), { kind: 'user', userId: 'test-user', exempt: false });
  });

  it('derives the exemption from the stored email on each call', async () => {
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'owner@example.com';
    assert.deepEqual(await call({ authEmail: 'Owner@Example.com' }).whoPays(), {
      kind: 'user',
      userId: 'test-user',
      exempt: true,
    });
    assert.equal(
      ((await call({ authEmail: 'someone@example.com' }).whoPays()) as { exempt: boolean }).exempt,
      false,
    );
    // Removing the address from the list takes effect on the next request.
    delete process.env.SHOWBOOK_COST_EXEMPT_EMAILS;
    assert.equal(
      ((await call({ authEmail: 'owner@example.com' }).whoPays()) as { exempt: boolean }).exempt,
      false,
    );
  });

  it('admin procedures are charged to the admin, exempt only if on the exempt list', async () => {
    process.env.ADMIN_EMAILS = 'admin@example.com';
    assert.deepEqual(await call({ authEmail: 'admin@example.com' }).adminWhoPays(), {
      kind: 'user',
      userId: 'test-user',
      exempt: false,
    });
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'admin@example.com';
    assert.equal(
      ((await call({ authEmail: 'admin@example.com' }).adminWhoPays()) as { exempt: boolean }).exempt,
      true,
    );
  });

  it('turns a used-up Ticketmaster share into the daily-limit error, raw or wrapped', async () => {
    for (const run of [() => call().tmShare(), () => call().tmShareWrapped()]) {
      await assert.rejects(run, (err) => isDailyLimitError(err) && err.limit === 'ticketmaster');
    }
  });

  it('leaves an ordinary Ticketmaster rate limit alone', async () => {
    await assert.rejects(
      () => call().tmOther(),
      (err) => !isDailyLimitError(err) && err instanceof TRPCError,
    );
  });

  it('the error formatter puts { limit, resetsAt } on error.data.dailyLimit, and null otherwise', () => {
    const format = probe._def._config.errorFormatter as unknown as (opts: {
      shape: { data: Record<string, unknown> };
      error: TRPCError;
    }) => { data: { dailyLimit: unknown } };
    const shape = { data: { code: 'TOO_MANY_REQUESTS' } };

    const direct = new DailyLimitError('places');
    assert.deepEqual(format({ shape, error: direct }).data.dailyLimit, direct.toInfo());

    const wrapped = new TRPCError({ code: 'INTERNAL_SERVER_ERROR', cause: new DailyLimitError('ai') });
    assert.deepEqual(
      (format({ shape, error: wrapped }).data.dailyLimit as { limit: string }).limit,
      'ai',
    );

    const other = new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'slow down' });
    assert.equal(format({ shape, error: other }).data.dailyLimit, null);
  });

  it('a procedure that throws the cap error surfaces it unchanged', async () => {
    await assert.rejects(() => call().overCap(), (err) => isDailyLimitError(err) && err.limit === 'spend');
  });
});

describe('isUniqueViolation', () => {
  it('finds SQLSTATE 23505 at any depth of the cause chain', () => {
    assert.equal(isUniqueViolation({ code: '23505' }), true);
    assert.equal(isUniqueViolation({ cause: { cause: { code: '23505' } } }), true);
    assert.equal(isUniqueViolation({ code: '23503' }), false);
    assert.equal(isUniqueViolation(new Error('nope')), false);
    assert.equal(isUniqueViolation(null), false);
    assert.equal(isUniqueViolation('23505'), false);
  });
});

describe('place suggestion memory', () => {
  it('remembers a suggested name for 15 minutes and no longer', () => {
    _resetPlaceSuggestions();
    const t0 = 1_000_000;
    rememberPlaceSuggestions([{ placeId: 'p1', displayName: 'The Fillmore' }], t0);
    assert.equal(recallPlaceName('p1', t0 + 14 * 60_000), 'The Fillmore');
    assert.equal(recallPlaceName('p1', t0 + 15 * 60_000), null);
    // Expired entries are dropped, not resurrected.
    assert.equal(recallPlaceName('p1', t0), null);
    assert.equal(recallPlaceName('never-seen', t0), null);
  });

  it('skips suggestions with no id or no name, and the latest name wins', () => {
    _resetPlaceSuggestions();
    rememberPlaceSuggestions([
      { placeId: '', displayName: 'No Id' },
      { placeId: 'p2', displayName: '' },
      { placeId: 'p3', displayName: 'Old Name' },
    ]);
    rememberPlaceSuggestions([{ placeId: 'p3', displayName: 'New Name' }]);
    assert.equal(recallPlaceName('p2'), null);
    assert.equal(recallPlaceName('p3'), 'New Name');
  });

  it('holds at most 2,000 entries, dropping the oldest', () => {
    _resetPlaceSuggestions();
    rememberPlaceSuggestions(
      Array.from({ length: 2_005 }, (_, i) => ({ placeId: `p${i}`, displayName: `Venue ${i}` })),
    );
    assert.equal(recallPlaceName('p0'), null);
    assert.equal(recallPlaceName('p4'), null);
    assert.equal(recallPlaceName('p5'), 'Venue 5');
    assert.equal(recallPlaceName('p2004'), 'Venue 2004');
  });
});

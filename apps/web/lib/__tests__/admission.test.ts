/**
 * The admission gate (`lib/admission.ts`): who may create an account once
 * sign-in is open. The database is a two-query fake: the first select is the
 * "does this address already have an account" lookup, the second the count.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Database } from '@showbook/db';
import {
  AT_CAPACITY_REDIRECT,
  admitSignIn,
  gateSignIn,
  maxUsersFromEnv,
  type Admission,
} from '../admission';

const ENV = ['SHOWBOOK_MAX_USERS', 'SHOWBOOK_COST_EXEMPT_EMAILS'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** A db whose selects answer from a queue, recording how many ran. */
function fakeDb(results: unknown[][]): { db: Database; selects: () => number } {
  let n = 0;
  const chain = (rows: unknown[]) => {
    const proxy: object = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            return (resolve: (v: unknown) => unknown) => Promise.resolve(rows).then(resolve);
          }
          return () => proxy;
        },
      },
    );
    return proxy;
  };
  const db = {
    select: () => {
      const rows = results[n] ?? [];
      n++;
      return chain(rows);
    },
  } as unknown as Database;
  return { db, selects: () => n };
}

describe('maxUsersFromEnv', () => {
  it('defaults to 100 and ignores values that are not a positive number', () => {
    assert.equal(maxUsersFromEnv(), 100);
    for (const bad of ['', 'banana', '0', '-3']) {
      process.env.SHOWBOOK_MAX_USERS = bad;
      assert.equal(maxUsersFromEnv(), 100, `SHOWBOOK_MAX_USERS=${bad}`);
    }
  });

  it('reads a whole number of accounts, at least one', () => {
    process.env.SHOWBOOK_MAX_USERS = '40';
    assert.equal(maxUsersFromEnv(), 40);
    process.env.SHOWBOOK_MAX_USERS = '7.9';
    assert.equal(maxUsersFromEnv(), 7);
    process.env.SHOWBOOK_MAX_USERS = '0.5';
    assert.equal(maxUsersFromEnv(), 1);
  });
});

describe('admitSignIn', () => {
  it('always admits an address that already has an account, without counting', async () => {
    process.env.SHOWBOOK_MAX_USERS = '1';
    const { db, selects } = fakeDb([[{ id: 'u1' }]]);
    assert.deepEqual(await admitSignIn({ db, email: 'Existing@Example.com' }), {
      admitted: true,
      reason: 'existing',
    });
    assert.equal(selects(), 1);
  });

  it('refuses an existing account the operator un-approved, without counting', async () => {
    process.env.SHOWBOOK_MAX_USERS = '100';
    const { db, selects } = fakeDb([[{ id: 'u1', approved: false }]]);
    assert.deepEqual(await admitSignIn({ db, email: 'blocked@example.com' }), {
      admitted: false,
      reason: 'not_approved',
    });
    assert.equal(selects(), 1);
  });

  it('admits an existing approved account', async () => {
    const { db } = fakeDb([[{ id: 'u1', approved: true }]]);
    assert.deepEqual(await admitSignIn({ db, email: 'ok@example.com' }), {
      admitted: true,
      reason: 'existing',
    });
  });

  it('admits a new address while the deployment is under SHOWBOOK_MAX_USERS', async () => {
    process.env.SHOWBOOK_MAX_USERS = '3';
    const { db } = fakeDb([[], [{ n: 2 }]]);
    assert.deepEqual(await admitSignIn({ db, email: 'new@example.com' }), {
      admitted: true,
      reason: 'capacity',
    });
  });

  it('refuses a new address at the limit', async () => {
    process.env.SHOWBOOK_MAX_USERS = '3';
    const { db } = fakeDb([[], [{ n: 3 }]]);
    assert.deepEqual(await admitSignIn({ db, email: 'new@example.com' }), {
      admitted: false,
      reason: 'at_capacity',
      users: 3,
      max: 3,
    });
  });

  it('defaults to 100 accounts', async () => {
    const under = fakeDb([[], [{ n: 99 }]]);
    assert.equal((await admitSignIn({ db: under.db, email: 'a@example.com' })).admitted, true);
    const at = fakeDb([[], [{ n: 100 }]]);
    assert.deepEqual(await admitSignIn({ db: at.db, email: 'b@example.com' }), {
      admitted: false,
      reason: 'at_capacity',
      users: 100,
      max: 100,
    });
  });

  it('always admits an exempt address, even when full', async () => {
    process.env.SHOWBOOK_MAX_USERS = '1';
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'someone@example.com, Owner@Example.com';
    const { db, selects } = fakeDb([[], [{ n: 99 }]]);
    assert.deepEqual(await admitSignIn({ db, email: 'owner@example.com' }), {
      admitted: true,
      reason: 'exempt',
    });
    // Decided before the count.
    assert.equal(selects(), 1);
  });

  it('with an exempt list set, others are still counted against the limit', async () => {
    process.env.SHOWBOOK_MAX_USERS = '2';
    process.env.SHOWBOOK_COST_EXEMPT_EMAILS = 'owner@example.com';
    const full = fakeDb([[], [{ n: 2 }]]);
    assert.equal((await admitSignIn({ db: full.db, email: 'new@example.com' })).admitted, false);
    const room = fakeDb([[], [{ n: 1 }]]);
    assert.equal((await admitSignIn({ db: room.db, email: 'new@example.com' })).admitted, true);
  });

  it('an address-less sign-in is judged on capacity alone', async () => {
    process.env.SHOWBOOK_MAX_USERS = '1';
    const { db, selects } = fakeDb([[{ n: 1 }]]);
    assert.equal((await admitSignIn({ db, email: null })).admitted, false);
    assert.equal(selects(), 1);
  });

  it('treats a missing count row as zero accounts', async () => {
    const { db } = fakeDb([[], []]);
    assert.equal((await admitSignIn({ db, email: 'first@example.com' })).admitted, true);
  });
});

describe('gateSignIn', () => {
  const admit = (answer: Admission) => {
    const calls: Array<string | null | undefined> = [];
    const fn = (async (args: { email: string | null | undefined }) => {
      calls.push(args.email);
      return answer;
    }) as typeof admitSignIn;
    return { fn, calls };
  };

  it('passes an allowlist refusal through without consulting the gate', async () => {
    const { fn, calls } = admit({ admitted: true, reason: 'capacity' });
    assert.equal(await gateSignIn(false, 'mallory@example.com', fn), false);
    assert.equal(await gateSignIn('/somewhere', 'mallory@example.com', fn), '/somewhere');
    assert.deepEqual(calls, []);
  });

  it('lets an admitted sign-in through', async () => {
    const { fn, calls } = admit({ admitted: true, reason: 'existing' });
    assert.equal(await gateSignIn(true, 'alice@example.com', fn), true);
    assert.deepEqual(calls, ['alice@example.com']);
  });

  it('sends a refused first-time sign-in to the sign-in page with the capacity error', async () => {
    const { fn } = admit({ admitted: false, reason: 'at_capacity', users: 100, max: 25 });
    assert.equal(await gateSignIn(true, 'new@example.com', fn), AT_CAPACITY_REDIRECT);
    assert.equal(AT_CAPACITY_REDIRECT, '/signin?error=AtCapacity');
  });

  it('gives an un-approved account the plain access-denied answer', async () => {
    const { fn } = admit({ admitted: false, reason: 'not_approved' });
    assert.equal(await gateSignIn(true, 'blocked@example.com', fn), false);
  });
});

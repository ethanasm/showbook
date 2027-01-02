/** Where somebody is, kept from what their phone or browser sends. */
import { after, before, it } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { db, userPreferences, users } from '@showbook/db';
import { noteTimeZone, rememberTimeZone } from '../time-zone';

const USER = 'b05d0002-zone';
const zone = async () => (await db.select({ zone: userPreferences.timeZone }).from(userPreferences).where(eq(userPreferences.userId, USER)))[0]?.zone;

before(async () => {
  await db.delete(users).where(eq(users.id, USER));
  await db.insert(users).values({ id: USER, email: `${USER}@example.test` });
});
after(async () => {
  await db.delete(users).where(eq(users.id, USER));
});

it('follows them when they move, and only while the alerts are on', async () => {
  await rememberTimeZone(db, USER, 'America/Los_Angeles');
  assert.equal(await zone(), 'America/Los_Angeles');
  await rememberTimeZone(db, USER, 'Asia/Tokyo');
  assert.equal(await zone(), 'Asia/Tokyo');

  const before = process.env.SHOW_ALERTS;
  delete process.env.SHOW_ALERTS;
  const never = new Proxy({}, { get: () => assert.fail('wrote') }) as typeof db;
  noteTimeZone(never, USER, 'Europe/Paris');
  process.env.SHOW_ALERTS = 'on';
  noteTimeZone(never, USER, 'Nowhere/At all');
  noteTimeZone(never, USER, null);
  if (before === undefined) delete process.env.SHOW_ALERTS;
  else process.env.SHOW_ALERTS = before;
});

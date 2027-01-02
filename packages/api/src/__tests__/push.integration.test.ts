/**
 * 00G on the server: who gets a notification, how many, and what it says.
 * Apple is a local HTTP/2 server, or a function.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/push.integration.test.ts
 */

import { after, afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type Http2Server } from 'node:http2';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { and, eq, like } from 'drizzle-orm';
import { db, performances, pushDeliveries, pushDevices, pushNotifications, showChanges, shows, userPreferences, userSubscriptions } from '@showbook/db';
import { recordPerformance } from '../performances';
import { openApns, pushConfigured, readAnswer, type PushMessage, type PushResult } from '../push/apns';
import { deliverDuePushes, forgetOldPushes, queuePush, type QueueInput } from '../push/deliver';
import { callerFor, cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid, logged } from './_test-helpers';

const PREFIX = 'b05b0001';
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NAME = `${PREFIX} Secret Hall`;
const NOW = new Date('2031-05-01T12:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const user = (name: string) => `${PREFIX}-${name}`;
const showId = (name: string) => fakeUuid(PREFIX, `show-${name}`);
const phone = (name: string) => fakeUuid(PREFIX, `phone-${name}`);
const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
const saved = { ...process.env };
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

async function cleanup() {
  await db.delete(shows).where(like(shows.userId, `${PREFIX}%`));
  await db.delete(performances).where(eq(performances.source, PREFIX));
  await cleanupByPrefix(PREFIX);
}

function configure(origin?: string) {
  Object.assign(process.env, {
    APNS_KEY_ID: 'KEY1234567',
    APNS_TEAM_ID: 'TEAM123456',
    // As it sits in an env file.
    APNS_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n'),
    ...(origin && { APNS_ORIGIN: origin }),
  });
}

/** An account, a watched show on a performance, and its phones. */
async function setUp(name: string, tokens: (number | null)[]) {
  configure();
  const id = user(name);
  await createTestUser(id);
  await createTestShow({ id: showId(name), userId: id, venueId: VENUE, state: 'watching', date: '2031-05-10' });
  const night = { source: PREFIX, sourceId: name, venueId: VENUE, localDate: '2031-05-10' };
  const performance = await recordPerformance(db, night);
  await db.update(shows).set({ performanceId: performance.id }).where(eq(shows.id, showId(name)));
  for (const [i, n] of tokens.entries()) {
    await callerFor(id).push.register({
      installationId: phone(`${name}-${i}`), token: n === null ? null : token(n), sandbox: false,
    });
  }
  const queue = async ({ about = 'time', ...more }: Partial<QueueInput> = {}) => {
    const input = { userId: id, showId: showId(name), kind: 'show_changed' as const, sendAt: NOW, expiresAt: later(600), ...more };
    if (input.kind === 'sale_soon') return queuePush(db, { ...input, about });
    // News about a schedule names the change that the page shows, one for each schedule.
    const [listed] = await db.select().from(performances).where(eq(performances.id, performance.id));
    const change = fakeUuid(PREFIX, `change-${name}-${about}-${listed!.revision}`);
    await db.insert(showChanges).values({
      id: change, showId: input.showId, source: 'seller', kind: input.kind === 'show_cancelled' ? 'cancelled' : 'moved', fromStatus: 'scheduled', checkedAt: NOW,
      toDate: input.kind === 'show_cancelled' ? null : '2031-05-10',
    }).onConflictDoNothing();
    return queuePush(db, { ...input, about: change });
  };
  const sent: PushMessage[] = [];
  const answers: PushResult[] = [];
  const deliver = (now = NOW) =>
    deliverDuePushes(db, async (message) => {
      sent.push(message);
      return answers.shift() ?? { kind: 'accepted' };
    }, () => now, { userIds: [id] });
  return { id, night, queue, deliver, sent, answers };
}

const notificationOf = async (userId: string) =>
  (await db.select().from(pushNotifications).where(eq(pushNotifications.userId, userId)))[0]!;

before(async () => {
  await cleanup();
  await createTestVenue({ id: VENUE, name: VENUE_NAME, city: 'Oakland', stateRegion: 'CA' });
});
after(cleanup);
afterEach(() => {
  mock.restoreAll();
  process.env = { ...saved };
});

describe('00G who is told', () => {
  it('tells each allowed phone once, and nothing private', async () => {
    const { id, queue, deliver, sent } = await setUp('once', [1, null]);
    assert.equal(await queue(), true);
    assert.equal(await queue(), false, 'the same news again');
    await Promise.all([deliver(), deliver(), deliver()]);
    await deliver(later(1));
    assert.deepEqual(sent.map((m) => m.token), [token(1)]);
    assert.equal((await notificationOf(id)).status, 'done');
    const [message] = sent;
    const shown = JSON.stringify((message!.payload as { aps: object }).aps);
    assert.ok(!shown.includes(VENUE_NAME) && !shown.includes(showId('once')) && !shown.includes(id));
    assert.deepEqual(Object.keys(message!.payload).sort(), ['aps', 'url']);
  });

  it('uses the new address after Apple changes it', async () => {
    const { id, queue, deliver, sent } = await setUp('rotated', [2]);
    await queue();
    await callerFor(id).push.register({ installationId: phone('rotated-0'), token: token(3), sandbox: false });
    await deliver();
    assert.deepEqual(sent.map((m) => m.token), [token(3)]);
  });

  it('tries again when Apple is down, and stops after five', async () => {
    const { id, queue, deliver, sent, answers } = await setUp('retry', [4, 5]);
    answers.push({ kind: 'retry', reason: 'InternalServerError' });
    await queue();
    assert.equal((await deliver()).retry, 1);
    assert.equal((await notificationOf(id)).status, 'pending');
    assert.equal((await deliver()).accepted, 0, 'not before a minute');
    assert.equal((await deliver(later(1))).accepted, 1);
    assert.equal(sent.length, 3, 'the phone that got it is left alone');
    assert.equal((await notificationOf(id)).status, 'done');

    await queue({ about: 'again' });
    answers.push(...Array.from({ length: 20 }, () => ({ kind: 'retry' as const, reason: 'NoAnswer' })));
    for (let minute = 0; minute < 60; minute++) await deliver(later(minute));
    assert.equal(sent.length, 3 + 2 * 5);
  });

  it('a run that is overtaken neither undoes the other nor goes on for ever', async () => {
    const { id, queue, sent } = await setUp('slow', [17, 18]);
    await queue();
    let clock = NOW;
    const other = () =>
      deliverDuePushes(db, async (message) => (sent.push(message), { kind: 'accepted' }), () => clock, { userIds: [id] });
    // The first phone's answer takes so long that a second run gets there.
    const slow = await deliverDuePushes(db, async (message) => {
      sent.push(message);
      clock = later(4);
      assert.equal((await other()).accepted, 2);
      return { kind: 'retry', reason: 'NoAnswer' };
    }, () => clock, { userIds: [id] });
    assert.equal(slow.due, 1);
    assert.equal(sent.length, 3, 'the second phone got one');
    const rows = await db.select({ status: pushDeliveries.status }).from(pushDeliveries)
      .innerJoin(pushDevices, and(eq(pushDevices.id, pushDeliveries.deviceId), eq(pushDevices.userId, id)));
    assert.deepEqual(rows.map((r) => r.status), ['accepted', 'accepted']);
  });

  it('asks for somebody to look when Apple refuses our key', async () => {
    const { queue, deliver, answers } = await setUp('bad-key', [16]);
    await queue();
    answers.push({ kind: 'retry', reason: 'InvalidProviderToken' });
    const lines = logged();
    assert.equal((await deliver()).retry, 1);
    const line = lines.find((l) => l.event === 'push.delivery');
    assert.deepEqual([line?.alert, line?.level], ['action', 50]);
  });

  it('picks up after a run that died half-way', async () => {
    const { id, queue, deliver, sent } = await setUp('died', [6]);
    await queue();
    await assert.rejects(deliverDuePushes(db, async () => { throw new Error('killed'); }, () => NOW, { userIds: [id] }));
    await deliver(later(1));
    assert.equal(sent.length, 0, 'the claim still stands');
    await deliver(later(3));
    assert.equal(sent.length, 1);
  });

  it('forgets an address Apple says is dead, unless a new one came in', async () => {
    const { id, queue, deliver, answers, sent } = await setUp('gone', [7]);
    answers.push({ kind: 'gone', reason: 'Unregistered' });
    await queue();
    assert.equal((await deliver()).failed, 1);
    const [device] = await db.select().from(pushDevices).where(eq(pushDevices.userId, id));
    assert.equal(device!.token, null);
    await queue({ about: 'next' });
    assert.deepEqual((await deliver()).reasons, { no_device: 1 });
    assert.equal(sent.length, 1);
  });

  it('follows the phone to the next account, and stops at sign-out', async () => {
    const a = await setUp('account-a', [8]);
    const b = await setUp('account-b', []);
    await a.queue();
    await callerFor(b.id).push.register({ installationId: phone('account-a-0'), token: token(8), sandbox: false });
    assert.deepEqual((await a.deliver()).reasons, { no_device: 1 });
    await callerFor(a.id).push.revoke({ installationId: phone('account-a-0') });
    await b.queue();
    assert.equal((await b.deliver()).accepted, 1, 'A cannot revoke what is now B’s');
    await callerFor(b.id).push.revoke({ installationId: phone('account-a-0') });
    await b.queue({ about: 'after' });
    assert.deepEqual((await b.deliver()).reasons, { no_device: 1 });
  });

  it('moves the address when the app is reinstalled', async () => {
    const { id } = await setUp('reinstalled', [9]);
    await callerFor(id).push.register({ installationId: phone('reinstalled-new'), token: token(9), sandbox: false });
    const devices = await db.select().from(pushDevices).where(eq(pushDevices.userId, id));
    assert.deepEqual(devices.map((d) => d.installationId), [phone('reinstalled-new')]);
  });
});

describe('00G what is still true when it is due', () => {
  it('lets news wait for the morning, and sends silently what would be too late by then', async () => {
    const t = await setUp('quiet', [1]);
    // 5 AM where they are, with quiet hours until 8.
    await db.insert(userPreferences).values({ userId: t.id, timeZone: 'America/Los_Angeles' })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { timeZone: 'America/Los_Angeles' } });
    await t.queue({ expiresAt: later(600) });
    assert.deepEqual((await t.deliver()).reasons, { quiet_hours: 1 });
    await t.deliver(later(179));
    assert.equal(t.sent.length, 0);
    await t.deliver(later(180));
    assert.equal(t.sent.length, 1);
    assert.match(JSON.stringify(t.sent[0]!.payload), /"sound"/);
    await t.queue({ about: 'sooner', expiresAt: later(60) });
    await t.deliver(later(1));
    assert.equal(t.sent.length, 2);
    assert.match(JSON.stringify(t.sent[1]!.payload), /passive/);
    assert.doesNotMatch(JSON.stringify(t.sent[1]!.payload), /sound/);
  });

  it('sends nothing about a muted show', async () => {
    const t = await setUp('muted', [2]);
    await t.queue();
    await db.update(shows).set({ alertsMuted: true }).where(eq(shows.id, showId('muted')));
    assert.deepEqual((await t.deliver()).reasons, { muted: 1 });
  });

  it('drops news about a date that has moved, and keeps one on the phone', async () => {
    const { night, queue, deliver, sent } = await setUp('moved', [10]);
    await queue();
    await recordPerformance(db, { ...night, localDate: '2031-05-12' });
    assert.equal(await queue(), true, 'a new schedule is new news');
    const { accepted, reasons } = await deliver();
    assert.deepEqual([accepted, reasons], [1, { superseded: 1 }]);
    await recordPerformance(db, { ...night, localDate: '2031-05-13' });
    await queue();
    await deliver();
    assert.equal(new Set(sent.map((m) => m.collapseId)).size, 1);
  });

  it('sends only the cancellation once it is cancelled', async () => {
    const { night, queue, deliver, sent } = await setUp('cancelled', [11]);
    await queue({ kind: 'sale_soon', about: 'sale' });
    await recordPerformance(db, { ...night, status: 'cancelled' });
    await queue({ kind: 'sale_soon', about: 'sale' });
    await queue({ kind: 'show_cancelled', about: 'event' });
    const { accepted, skipped } = await deliver();
    assert.deepEqual([accepted, skipped], [1, 2]);
    assert.match(JSON.stringify(sent[0]!.payload), /cancelled/);
  });

  it('respects a ticket, an opt-out, lateness, and a deleted show', async () => {
    const { id, queue, deliver, sent } = await setUp('checks', [12]);
    await queue({ kind: 'sale_soon', about: 'sale' });
    await db.update(shows).set({ state: 'ticketed' }).where(eq(shows.id, showId('checks')));
    assert.deepEqual((await deliver()).reasons, { has_ticket: 1 });
    await queue({ about: 'late' });
    assert.deepEqual((await deliver(later(600))).reasons, { expired: 1 });
    await db.insert(userPreferences).values({ userId: id, pushNotifications: false })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { pushNotifications: false } });
    await queue({ about: 'off' });
    assert.deepEqual((await deliver()).reasons, { opted_out: 1 });
    await queue({ about: 'deleted' });
    await callerFor(id).shows.delete({ showId: showId('checks') });
    assert.equal((await deliver()).due, 0);
    assert.equal(sent.length, 0);
  });

  it('checks the plan again at the last moment', async () => {
    const { id, queue, deliver } = await setUp('plan', [13]);
    Object.assign(process.env, { BILLING_MODE: 'test', ACCESS_POLICY: 'enforce' });
    await db.insert(userSubscriptions).values({
      userId: id, store: 'stripe', sandbox: true, productId: 'showbook_monthly',
      periodStartedAt: new Date('2026-01-01'), expiresAt: later(5), willRenew: false,
    });
    await queue();
    assert.equal((await deliver()).accepted, 1);
    await queue({ about: 'later', sendAt: later(10) });
    assert.deepEqual((await deliver(later(10))).reasons, { not_in_plan: 1 });
  });

  it("queues nothing for somebody else's show, and forgets after a month", async () => {
    const { id, queue, deliver } = await setUp('others', [14]);
    await createTestUser(user('stranger'));
    assert.equal(await queue({ userId: user('stranger') }), false);
    await queue();
    await deliver();
    await forgetOldPushes(db, later(60 * 24 * 29));
    assert.ok(await notificationOf(id));
    await forgetOldPushes(db, later(60 * 24 * 31));
    assert.equal(await notificationOf(id), undefined);
    assert.equal((await db.select().from(pushDeliveries)
      .innerJoin(pushDevices, and(eq(pushDevices.id, pushDeliveries.deviceId), eq(pushDevices.userId, id)))).length, 0);
  });
});

describe('00G talking to Apple', () => {
  let server: Http2Server;
  const got: { headers: Record<string, unknown>; body: string }[] = [];
  let answer: { status: number; body?: string } | 'hang up' = { status: 200 };
  before(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        got.push({ headers: req.headers, body });
        if (answer === 'hang up') return void req.stream.session?.destroy();
        res.writeHead(answer.status);
        res.end(answer.body ?? '');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  after(() => new Promise((resolve) => server.close(resolve)));
  const message: PushMessage = {
    token: token(15), sandbox: true, collapseId: 'show', expiresAt: later(60), payload: { aps: { alert: 'x' } },
  };

  it('signs each request with our key and reads every kind of answer', async () => {
    configure(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const apns = openApns();
    try {
      assert.deepEqual(await apns.send(message), { kind: 'accepted' });
      const { headers, body } = got[0]!;
      assert.equal(headers[':path'], `/3/device/${token(15)}`);
      assert.equal(headers['apns-topic'], 'me.ethanasm.showbook');
      assert.equal(headers['apns-collapse-id'], 'show');
      assert.equal(body, '{"aps":{"alert":"x"}}');
      const [head, claims, signature] = String(headers.authorization).replace('bearer ', '').split('.');
      assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url')));

      for (const [status, reason, kind] of [
        [410, 'Unregistered', 'gone'], [400, 'BadDeviceToken', 'gone'], [429, 'TooManyRequests', 'retry'],
        [503, 'Shutdown', 'retry'], [403, 'InvalidProviderToken', 'retry'], [400, 'PayloadEmpty', 'refused'],
      ] as const) {
        answer = { status, body: JSON.stringify({ reason }) };
        assert.deepEqual(await apns.send(message), { kind, reason });
      }
      answer = 'hang up';
      assert.deepEqual(await apns.send(message), { kind: 'retry', reason: 'NoAnswer' });
      answer = { status: 200 };
      assert.deepEqual(await apns.send(message), { kind: 'accepted' }, 'it connects again');
    } finally {
      apns.close();
    }
    assert.deepEqual(readAnswer(500, 'HTTP500'), { kind: 'retry', reason: 'HTTP500' });
  });

  it('gives up on a server that never finishes connecting', async (t) => {
    const silent = createTcpServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    configure(`https://127.0.0.1:${(silent.address() as AddressInfo).port}`);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const apns = openApns();
    const answer = apns.send(message);
    t.mock.timers.tick(10_000);
    assert.deepEqual(await answer, { kind: 'retry', reason: 'NoAnswer' });
    apns.close();
    await new Promise((resolve) => silent.close(resolve));
  });

  it('says it is down when nobody answers, and is off without a key', async () => {
    configure('http://127.0.0.1:9');
    const apns = openApns();
    assert.deepEqual(await apns.send(message), { kind: 'retry', reason: 'NoAnswer' });
    apns.close();
    process.env.APNS_PRIVATE_KEY = 'not a key';
    const lines = logged();
    assert.equal(pushConfigured(), false);
    assert.equal(lines.find((l) => l.event === 'push.config_error')?.alert, 'action');
    delete process.env.APNS_PRIVATE_KEY;
    assert.equal(pushConfigured(), false);
    await createTestUser(user('no-key'));
    await assert.rejects(
      callerFor(user('no-key')).push.register({ installationId: phone('no-key'), token: null, sandbox: false }),
      { code: 'NOT_FOUND' },
    );
  });
});

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http2';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { queuedPush, queuePushFor } from './observe.mjs';
import { mintSession, PERSONAS, SESSION_COOKIE } from './personas.mjs';
import { apnsPort, runJob } from './stack.mjs';

/**
 * 00G through the app's own worker: phones register over the API, and the real
 * job speaks HTTP/2 to a stand-in for Apple. Nothing in the product queues a
 * notification yet, so the test puts that one row in itself.
 */

const a = PERSONAS.pro_user;
const b = PERSONAS.other_user;
const received: { token: string; body: string }[] = [];
const apple = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    received.push({ token: req.url.split('/').pop()!, body });
    res.writeHead(200);
    res.end();
  });
});
test.beforeAll(() => new Promise<void>((resolve) => void apple.listen(apnsPort, '127.0.0.1', resolve)));
test.afterAll(() => void apple.close());

async function call(request: APIRequestContext, persona: typeof a, procedure: string, json: object) {
  const answer = await request.post(`/api/trpc/${procedure}`, {
    headers: { authorization: `Bearer ${await mintSession(persona)}`, cookie: `${SESSION_COOKIE}=` },
    data: { json },
  });
  expect(answer.status(), await answer.text()).toBe(200);
}

test('00G one notification reaches one phone once, and never the next account on it', async ({ request }) => {
  const showId = randomUUID();
  const name = `Quiet Name ${showId.slice(0, 8)}`;
  await call(request, a, 'shows.create', {
    id: showId, kind: 'comedy', headliner: { name }, venue: { name: `Room ${name}`, city: 'Oakland', country: 'US' },
    date: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), hasTickets: false,
  });
  const shared = { installationId: randomUUID(), token: 'aa'.repeat(32), sandbox: true };
  await call(request, a, 'push.register', shared);
  await call(request, a, 'push.register', { installationId: randomUUID(), token: null, sandbox: true });

  const first = await queuePushFor(a, showId);
  await runJob('push/deliver');
  await runJob('push/deliver');
  // The worker's own every-minute run can be the one that sends it.
  await expect.poll(async () => (await queuedPush(first)).status).toBe('done');
  expect(received.map((r) => r.token)).toEqual([shared.token]);
  expect(JSON.parse(received[0]!.body).url).toBe(`/show/${showId}`);
  expect(received[0]!.body).not.toContain('Quiet Name');

  await call(request, b, 'push.register', shared);
  const second = await queuePushFor(a, showId);
  await runJob('push/deliver');
  await expect.poll(() => queuedPush(second)).toMatchObject({ status: 'skipped', reason: 'no_device' });
  expect(received).toHaveLength(1);
});

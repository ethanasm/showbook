/**
 * A save that commits and then isn't there. It should never happen, so the
 * database is made to lie about the one read that checks for it.
 */
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { db, eq, showPasses, shows, type Database } from '@showbook/db';
import { getLogger } from '@showbook/observability';
import { appRouter } from '../root';
import { createContext } from '../trpc';
import { claimPass } from '../show-pass';
import { cleanupByPrefix, createTestShow, createTestUser, createTestVenue, fakeUuid } from './_test-helpers';

const PREFIX = 'facade57';
const userId = `${PREFIX}-user`;
const venueId = fakeUuid(PREFIX, 'venue');

/** The real database, except that the named read finds nothing. */
const blind = (column: 'id' | 'showId'): Database =>
  new Proxy(db, {
    get(target, key) {
      if (key !== 'select') return Reflect.get(target, key) as unknown;
      return (fields?: Record<string, unknown>) => {
        const names = Object.keys(fields ?? {});
        if (names.length !== 1 || names[0] !== column) return target.select(fields as never);
        return { from: () => ({ where: async () => [] }) };
      };
    },
  });

function logged(): string[] {
  const logger = getLogger() as unknown as Record<symbol, { write: (line: string) => void }>;
  let proto: object | null = logger;
  let stream: symbol | undefined;
  while (proto && !stream) {
    stream = Object.getOwnPropertySymbols(proto).find((s) => s.description === 'pino.stream');
    proto = Object.getPrototypeOf(proto) as object | null;
  }
  const lines: string[] = [];
  mock.method(logger[stream!]!, 'write', (line: string) => void lines.push(line));
  return lines;
}

before(async () => {
  await cleanupByPrefix(PREFIX);
  await createTestUser(userId);
  await createTestVenue({ id: venueId, name: `${PREFIX} Room`, city: 'Oakland' });
});
after(async () => {
  mock.restoreAll();
  await cleanupByPrefix(PREFIX);
});

test('the person is told, and the log says it is urgent', async () => {
  const lines = logged();
  const date = '2031-05-01';
  await assert.rejects(
    appRouter.createCaller({ ...createContext({ session: { user: { id: userId } } }), db: blind('id') }).shows.create({
      id: fakeUuid(PREFIX, 'show'), kind: 'comedy', headliner: { name: `${PREFIX} Act` },
      venue: { name: `${PREFIX} Room`, city: 'Oakland', country: 'US' }, date,
    }),
    /was not saved/,
  );
  const show = { id: fakeUuid(PREFIX, 'pass-show'), userId, venueId, date };
  await createTestShow({ ...show, state: 'watching' });
  await assert.rejects(claimPass(blind('showId'), userId, show.id), /pass was not used/);

  const events = lines.map((line) => JSON.parse(line) as { event?: string; alert?: string });
  for (const event of ['save.lost', 'show_pass.lost']) {
    assert.equal(events.find((line) => line.event === event)?.alert, 'urgent', event);
  }
  await db.delete(showPasses).where(eq(showPasses.userId, userId));
  await db.delete(shows).where(eq(shows.userId, userId));
});

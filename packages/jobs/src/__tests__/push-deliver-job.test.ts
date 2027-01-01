/** Sale reminders share the every-minute push job, and mustn't hold up the rest of it. */
import { before, it, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://x:x@127.0.0.1:1/x';
// Set, if empty, so that load-env-local leaves them alone and this stays offline.
process.env.LANGFUSE_PUBLIC_KEY = '';
process.env.LANGFUSE_SECRET_KEY = '';
process.env.AXIOM_TOKEN = '';

type Handler = (jobs: { id: string; name: string; data: unknown }[]) => Promise<void>;
const handlers = new Map<string, Handler>();
const did: string[] = [];
let queue: string;

before(async () => {
  const api = await import('@showbook/api');
  mock.module('@showbook/api', {
    namedExports: {
      ...api,
      pushConfigured: () => true,
      openApns: () => ({ send: async () => ({ kind: 'accepted' }), close: () => did.push('close') }),
      forgetOldPushes: async () => {},
      queueDueSaleReminders: async () => {
        did.push('reminders');
        throw new Error('no such column');
      },
      deliverDuePushes: async () => void did.push('deliver'),
    },
  });
  const { JOBS, registerAllJobs } = await import('../registry');
  queue = JOBS.PUSH_DELIVER;
  await registerAllJobs({
    createQueue: async () => {},
    updateQueue: async () => {},
    schedule: async () => {},
    unschedule: async () => {},
    work: async (name: string, handler: Handler) => void handlers.set(name, handler),
  } as never);
});

it('sends what is waiting when the reminders fail', async () => {
  await handlers.get(queue)!([{ id: 'job-1', name: queue, data: {} }]);
  assert.deepEqual(did, ['reminders', 'deliver', 'close']);
});

/**
 * Stand-in for the send-only pg-boss client in `job-queue.ts`.
 *
 * `getSender()` reads `globalThis.__showbookSender` before it constructs a
 * real PgBoss, so a router unit test that reaches an enqueue or
 * `releaseIngestDedupe` (the last-follower branch of unfollow) installs this
 * first. Without it the test opens a real pg-boss connection, which stalls
 * the unit-test event loop.
 */

export interface FakeSenderCalls {
  sent: { queue: string; data: unknown; options: unknown }[];
  found: { queue: string; key: string | undefined }[];
  deleted: { queue: string; ids: string[] }[];
}

export function installFakeSender(): FakeSenderCalls {
  const calls: FakeSenderCalls = { sent: [], found: [], deleted: [] };
  (globalThis as unknown as { __showbookSender?: unknown }).__showbookSender = {
    async send(queue: string, data: unknown, options: unknown) {
      calls.sent.push({ queue, data, options });
      return 'fake-job-id';
    },
    async findJobs(queue: string, options: { key?: string }) {
      calls.found.push({ queue, key: options.key });
      return [];
    },
    async deleteJob(queue: string, ids: string[]) {
      calls.deleted.push({ queue, ids });
    },
    async start() {},
  };
  return calls;
}

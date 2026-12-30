/** `/api/gmail/scan`: reads no mail before the user has agreed to a scan. */

import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

let agreed: boolean;
let searches: number;

const unused = () => {
  throw new Error('not expected in this test');
};

mock.module('@/auth', { namedExports: { auth: async () => ({ user: { id: 'u1' } }) } });
mock.module('@/lib/subscription-gate', { namedExports: { subscriptionRefusal: async () => null } });
mock.module('@showbook/api', {
  namedExports: {
    searchMessages: async () => {
      searches += 1;
      return { messages: [], nextPageToken: undefined };
    },
    getMessageBody: unused,
    getAttachment: unused,
    buildBulkScanQueries: () => ['q'],
    extractShowFromEmail: unused,
    extractShowFromPdfText: unused,
    scoreEmailLikelyTicket: unused,
    HEURISTIC_THRESHOLD: 1,
    isRateLimited: () => false,
    GmailError: class extends Error {},
    enforceLLMQuota: async () => {},
    isDailyLimitError: () => false,
    runAsUserId: async (_id: string, fn: () => unknown) => fn(),
    UnknownCostActorError: class extends Error {},
    getUserAccess: async () => ({ approved: true, gmail: true }),
    hasAiConsent: async (_db: unknown, _userId: string, kind: string) => {
      assert.equal(kind, 'gmail');
      return agreed;
    },
  },
});

let POST: (req: Request) => Promise<Response>;
before(async () => {
  POST = (await import('../../app/api/gmail/scan/route')).POST as typeof POST;
});
beforeEach(() => {
  searches = 0;
});

const scan = () =>
  POST(
    new Request('https://showbook.test/api/gmail/scan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessToken: 'tok' }),
    }),
  );

describe('POST /api/gmail/scan', () => {
  it('refuses with 412 before the user has agreed', async () => {
    agreed = false;
    assert.equal((await scan()).status, 412);
    assert.equal(searches, 0);
  });

  it('gets past the check once they have', async () => {
    agreed = true;
    const res = await scan();
    assert.notEqual(res.status, 412);
    await res.text();
  });
});

/** An import that is still running when someone else signs in stops there. */

require('./_setup-rn-mocks.cjs');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const created = [];
let onCreate = () => undefined;

function stub(file, exports) {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
const ticket = (headliner) => ({ headliner, date: '2027-02-01', gmailMessageId: headliner });
const invalidate = async () => undefined;
stub('../../lib/auth.ts', { useAuth: () => ({ token: 'a-token' }) });
stub('../../lib/env.ts', { API_URL: 'http://localhost' });
stub('../../lib/gmail-import/scan.ts', {
  runGmailScan: async () => ({ tickets: ['one', 'two'].map(ticket), truncated: false, dailyLimit: null }),
});
const utils = {
  shows: { list: { invalidate } },
  performers: { list: { invalidate }, count: { invalidate } },
  client: {
    shows: {
      create: {
        mutate: async (input) => {
          created.push(input.headliner.name);
          onCreate();
        },
      },
    },
  },
};
stub('../../lib/trpc.ts', {
  trpc: { useUtils: () => utils, shows: { list: { useQuery: () => ({ data: undefined }) } } },
});

const { setCacheUser } = require('../../lib/cache/db.ts');
const { useGmailImport } = require('../../lib/gmail-import/useGmailImport.ts');

async function importBoth() {
  created.length = 0;
  setCacheUser('ana');
  let hook;
  let summary = null;
  const Screen = () => {
    hook = useGmailImport({ onImported: (s) => (summary = s) });
    return null;
  };
  TestRenderer.act(() => void TestRenderer.create(React.createElement(Screen)));
  await TestRenderer.act(() => hook.runScan('google-token'));
  await TestRenderer.act(() => hook.importSelected());
  return { created: [...created], summary };
}

describe('useGmailImport', () => {
  it('adds every chosen ticket', async () => {
    onCreate = () => undefined;
    assert.deepEqual(await importBoth(), { created: ['one', 'two'], summary: { added: 2, failed: 0 } });
  });

  it('adds nothing more once someone else has signed in', async () => {
    onCreate = () => setCacheUser('ben');
    assert.deepEqual(await importBoth(), { created: ['one'], summary: null });
  });
});

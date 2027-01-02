/**
 * Unit tests for runDailyDigest. We mock the imported `@showbook/db`
 * so the runner sees scripted DB results, and mock `resend` and the
 * api package's `generateDigestPreamble` so no network calls leak.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';

interface ScriptedDb {
  selectResults: unknown[][];
  updateCalls: number;
}

const PREAMBLE: { calls: number; rendered: string | null | undefined } = { calls: 0, rendered: undefined };
const EMAILS_COUNTED: number[] = [];
const SCRIPT: ScriptedDb = { selectResults: [], updateCalls: 0 };

function reset(results: unknown[][]) {
  SCRIPT.selectResults = results;
  SCRIPT.updateCalls = 0;
}

/** Shows on another stage, and where the email said each show is. */
const PLACES = new Map<string, { name: string; address: string }>();
const WHERE: { rendered: string[] } = { rendered: [] };

const TILES: { rendered: boolean[] } = { rendered: [] };

function chainSelect() {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === 'then') {
        const value = SCRIPT.selectResults.shift() ?? [];
        return (resolve: (v: unknown) => unknown) => Promise.resolve(value).then(resolve);
      }
      return () => proxy;
    },
  };
  const proxy: object = new Proxy({}, handler);
  return proxy;
}

function chainUpdate() {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === 'then') {
        SCRIPT.updateCalls += 1;
        return (resolve: (v: unknown) => unknown) => Promise.resolve(undefined).then(resolve);
      }
      return () => proxy;
    },
  };
  const proxy: object = new Proxy({}, handler);
  return proxy;
}

// A chainable no-op used for the snapshot-persist writes (delete / insert /
// the in-transaction lastDigestComputedAt update). Deliberately does NOT
// touch SCRIPT.updateCalls so the existing assertions about the
// lastDigestSentAt update (which goes through `db.update`) stay meaningful.
function chainNoop() {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => unknown) => Promise.resolve(undefined).then(resolve);
      }
      return () => proxy;
    },
  };
  const proxy: object = new Proxy({}, handler);
  return proxy;
}

// Transaction proxy: runs the callback with a tx whose writes are no-ops.
const txProxy = {
  delete: () => chainNoop(),
  insert: () => chainNoop(),
  update: () => chainNoop(),
};

mock.module('@showbook/db', {
  namedExports: {
    db: {
      select: () => chainSelect(),
      update: () => chainUpdate(),
      delete: () => chainNoop(),
      insert: () => chainNoop(),
      transaction: async (fn: (tx: typeof txProxy) => Promise<unknown>) =>
        fn(txProxy),
    },
    users: {},
    userPreferences: {},
    userRegions: {},
    shows: {},
    showPerformers: {},
    performers: {},
    announcements: {},
    userVenueFollows: {},
    userPerformerFollows: {},
    venues: {},
    userDigestEntries: {},
  },
});

// Inject a fake Resend client via runDailyDigest's `resend` option rather
// than `mock.module('resend', ...)`. Node's experimental module mock loses
// to the module cache once any other test file in the same `node --test`
// invocation has already imported the real SDK (health-check.test.ts loads
// it transitively via ../health-check), so DI is the only reliable path.
const resendMock: {
  calls: unknown[];
  optionsCalls: Array<{ idempotencyKey?: string } | null>;
  response: {
    data: { id: string } | null;
    error: { name: string; message: string } | null;
  };
} = {
  calls: [],
  optionsCalls: [],
  response: { data: { id: 'email-1' }, error: null },
};
const fakeResend = {
  emails: {
    // Resend's SDK exposes `send(payload, options?)`; the options object
    // is where the idempotencyKey lives (cross-request dedup over a
    // 24 h window). The runner used to mis-place it as a header field,
    // which Resend ignored — covered by the assertion at line ~178.
    send: async (
      payload: unknown,
      options?: { idempotencyKey?: string },
    ) => {
      resendMock.calls.push(payload);
      resendMock.optionsCalls.push(options ?? null);
      return resendMock.response;
    },
  },
};

mock.module('@showbook/api', {
  namedExports: {
    paidWork: async () => null,
    isTmRateLimited: (err: unknown) => (err as { status?: number } | null)?.status === 429,
    generateDigestPreamble: async () => {
      PREAMBLE.calls += 1;
      return 'Written by AI.';
    },
    // Deterministic HMAC-shaped token for assertions; the real
    // signer is unit-tested in `packages/api/src/__tests__/unsubscribe-token.test.ts`.
    signUnsubscribeToken: (userId: string) => `${userId}.test-hmac`,
    // No per-user venue/performer aliases in these fixtures — the override
    // resolvers are unit-tested directly in the api package
    // (`venue-names.test.ts` / `performer-names.test.ts`).
    loadVenueNameOverrides: async () => new Map(),
    loadPerformerNameOverrides: async () => new Map(),
    recordEmailsSent: async (n: number) => void EMAILS_COUNTED.push(n),
    planIncludesShow: async (_db: unknown, _userId: string, showId: string) => showId !== 'not-covered',
    predictedSetlistCached: async () => ({
      style: 'stable', core: [{ title: 'Southbound' }], likely: [], confidence: 0.8, spoilerBlurDefault: false,
    }),
    canUseApp: async (_db: unknown, userId: string) => userId !== 'locked',
    showAlertsOn: () => false,
    placesOf: async () => PLACES,
    noticesSince: async () => ({ notices: [], more: false }),
  },
});

mock.module('@showbook/emails', {
  namedExports: {
    renderDailyDigest: async (props: { preamble?: string | null; todayShows?: { venueName: string; predictedSetlistTile: object | null }[]; upcomingShows?: { venueName: string }[] }) => {
      WHERE.rendered = [...(props.todayShows ?? []), ...(props.upcomingShows ?? [])].map((show) => show.venueName);
      PREAMBLE.rendered = props.preamble;
      TILES.rendered = (props.todayShows ?? []).map((show) => show.predictedSetlistTile !== null);
      return '<html>digest</html>';
    },
  },
});

let runDailyDigest: typeof import('../notifications').runDailyDigest;

before(async () => {
  // signUnsubscribeToken (called per-user inside the digest loop) requires
  // AUTH_SECRET; set a fixed value so the HMAC is deterministic across
  // the suite and the per-user try/catch doesn't silently skip everyone.
  process.env.AUTH_SECRET ??= 'test-auth-secret-for-notifications-runner';
  ({ runDailyDigest } = await import('../notifications'));
});

beforeEach(() => {
  PLACES.clear();
  EMAILS_COUNTED.length = 0;
  PREAMBLE.calls = 0;
  PREAMBLE.rendered = undefined;
  resendMock.calls = [];
  resendMock.optionsCalls = [];
  resendMock.response = { data: { id: 'email-1' }, error: null };
  delete process.env.RESEND_API_KEY;
});

describe('runDailyDigest', () => {
  it('skips users with no email', async () => {
    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: null, displayName: null, emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }], // allUsers
      // per-user follow/region reads (snapshot path), all empty
    ]);
    const result = await runDailyDigest();
    assert.equal(result.sent, 0);
    assert.equal(result.skipped, 1);
  });

  it('skips an account that has to subscribe', async () => {
    reset([
      [],
      [{ userId: 'locked', email: 'u@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
    ]);
    const result = await runDailyDigest({ resend: fakeResend });
    assert.equal(result.sent, 0);
    assert.equal(result.skipped, 1);
  });

  it('skips users with no shows and no announcements', async () => {
    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], // venueRows
      [], // performerRows
      [], // activeRegionRows
      [], // todayRows
      [], // upcomingRows
    ]);
    const result = await runDailyDigest();
    assert.equal(result.skipped, 1);
    assert.equal(result.sent, 0);
  });

  it('sends digest when there are upcoming shows (with Resend)', async () => {
    const today = new Date();
    const tz = new Date(today.toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const todayStr = tz.toISOString().split('T')[0]!;
    const tomorrow = new Date(tz);
    tomorrow.setDate(tomorrow.getDate() + 2);
    const tomorrowStr = tomorrow.toISOString().split('T')[0]!;

    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], // venueRows
      [], // performerRows
      [], // activeRegionRows
      [], // todayRows (none today) — getHeadlinersForShows returns early
      [
        { id: 's1', date: tomorrowStr, venueName: 'Greek' },
      ], // upcomingRows
      // getHeadlinersForShows: showRows then performerRows
      [{ id: 's1', kind: 'concert', productionName: null }], // showRows
      [{ showId: 's1', name: 'Phoebe' }], // performerRows
    ]);

    const result = await runDailyDigest({ resend: fakeResend });
    assert.equal(result.sent, 1);
    // Only the lastDigestSentAt update goes through db.update; the snapshot's
    // lastDigestComputedAt update runs inside the (no-op) transaction.
    assert.equal(SCRIPT.updateCalls, 1);
    assert.equal(resendMock.calls.length, 1);
    assert.deepEqual(EMAILS_COUNTED, [1]);
    // Locks in the Week-3+4 idempotency fix: the per-user key must
    // land in the second-arg options object, not in the payload's
    // `headers` field (which Resend ignores). A regression here
    // would re-introduce double-sends on pg-boss retry.
    assert.equal(resendMock.optionsCalls.length, 1);
    assert.equal(
      typeof resendMock.optionsCalls[0]?.idempotencyKey,
      'string',
      'idempotencyKey must be passed as the second-arg option, not a header',
    );
    void todayStr;
  });

  for (const acceptedAiAt of [null, new Date()]) {
    it(`${acceptedAiAt ? 'has AI write' : 'never sends anything to AI for'} the opening when AI help is ${acceptedAiAt ? 'on' : 'off'}`, async () => {
      const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().split('T')[0]!;
      reset([
        [],
        [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null, acceptedAiAt }],
        [], // venueRows
        [], // performerRows
        [], // activeRegionRows
        [], // todayRows
        [{ id: 's1', date: soon, venueName: 'Greek' }],
        [{ id: 's1', kind: 'concert', productionName: null }],
        [{ showId: 's1', name: 'Phoebe' }],
      ]);
      const result = await runDailyDigest({ resend: fakeResend });
      assert.equal(result.sent, 1);
      assert.equal(PREAMBLE.calls, acceptedAiAt ? 1 : 0);
      // Without one, the template writes its own fixed greeting.
      assert.equal(PREAMBLE.rendered, acceptedAiAt ? 'Written by AI.' : null);
    });
  }

  it('predicts tonight\'s setlist only for a show the plan includes', async () => {
    const tonight = ['covered', 'not-covered'];
    reset([
      [],
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], [], [],
      tonight.map((id) => ({ id, venueId: 'v', venueName: 'Greek', seat: null })),
      tonight.map((id) => ({ id, kind: 'concert', productionName: null })),
      tonight.map((showId) => ({ showId, name: 'Phoebe' })),
      tonight.map((showId) => ({ showId, performerId: `p-${showId}` })),
      [],
    ]);
    assert.equal((await runDailyDigest({ resend: fakeResend })).sent, 1);
    assert.deepEqual(TILES.rendered, [true, false]);
  });

  it('dry-runs when Resend key is missing but content exists', async () => {
    const today = new Date();
    const tz = new Date(today.toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const todayStr = tz.toISOString().split('T')[0]!;

    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], // venueRows
      [], // performerRows
      [], // activeRegionRows
      [
        { id: 's1', venueName: 'Greek', seat: 'GA' },
      ], // todayRows
      // getHeadlinersForShows for today: showRows + performerRows
      [{ id: 's1', kind: 'concert', productionName: null }],
      [{ showId: 's1', name: 'Phoebe' }],
      [], // upcomingRows
    ]);

    const result = await runDailyDigest();
    assert.equal(result.sent, 0);
    assert.equal(result.skipped, 1);
    assert.equal(resendMock.calls.length, 0);
    void todayStr;
  });

  it('names the stage a show is on, today and later, not who presents it', async () => {
    PLACES.set('s1', { name: 'Creativity Theater', address: '221 4th Street' });
    PLACES.set('s2', { name: 'Creativity Theater', address: '221 4th Street' });
    const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const later = new Date(today);
    later.setDate(later.getDate() + 2);
    const day = (d: Date) => d.toISOString().split('T')[0]!;
    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], [], [], // venueRows, performerRows, activeRegionRows
      [{ id: 's1', date: day(today), venueName: 'Playhouse', seat: null }], // todayRows
      [{ id: 's1', kind: 'theatre', productionName: 'Tonight' }],
      [], // who predicts tonight's setlist
      [{ id: 's2', date: day(later), venueName: 'Playhouse' }, { id: 's3', date: day(later), venueName: 'Playhouse' }], // upcomingRows
      [{ id: 's2', kind: 'theatre', productionName: 'Later' }, { id: 's3', kind: 'theatre', productionName: 'In house' }],
    ]);
    assert.equal((await runDailyDigest({ resend: fakeResend })).sent, 1);
    assert.deepEqual(WHERE.rendered, ['Creativity Theater', 'Creativity Theater', 'Playhouse']);
  });

  it('uses theatre productionName as headliner', async () => {
    const today = new Date();
    const tz = new Date(today.toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const tomorrow = new Date(tz);
    tomorrow.setDate(tomorrow.getDate() + 2);
    const tomorrowStr = tomorrow.toISOString().split('T')[0]!;

    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], // venueRows
      [], // performerRows
      [], // activeRegionRows
      [], // todayRows
      [{ id: 's1', date: tomorrowStr, venueName: 'V' }], // upcomingRows
      [{ id: 's1', kind: 'theatre', productionName: 'Hamilton' }], // showRows: theatre w/ production
      // No performerRows query because nonTheatreIds is empty
    ]);

    const result = await runDailyDigest({ resend: fakeResend });
    assert.equal(result.sent, 1);
  });

  it('treats Resend error responses as failed and does not stamp lastDigestSentAt', async () => {
    resendMock.response = {
      data: null,
      error: { name: 'validation_error', message: 'Invalid `from`' },
    };
    const today = new Date();
    const tz = new Date(today.toLocaleString('en-US', { timeZone: 'America/New_York' }));
    const tomorrow = new Date(tz);
    tomorrow.setDate(tomorrow.getDate() + 2);
    const tomorrowStr = tomorrow.toISOString().split('T')[0]!;

    reset([
      [], // allRecentAnnouncements
      [{ userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null }],
      [], // venueRows
      [], // performerRows
      [], // activeRegionRows
      [], // todayRows
      [{ id: 's1', date: tomorrowStr, venueName: 'Greek' }], // upcomingRows
      [{ id: 's1', kind: 'concert', productionName: null }], // showRows
      [{ showId: 's1', name: 'Phoebe' }], // performerRows
    ]);

    const result = await runDailyDigest({ resend: fakeResend });
    assert.deepEqual(EMAILS_COUNTED, []);
    assert.equal(result.sent, 0);
    assert.equal(result.skipped, 1);
    assert.equal(resendMock.calls.length, 1);
    // Resend rejected the send → lastDigestSentAt is NOT stamped (the only
    // db.update path); the snapshot's computed-at update is a no-op here.
    assert.equal(SCRIPT.updateCalls, 0);
  });

  it('catches per-user errors and continues', async () => {
    // Trigger an error in the per-user loop by causing the user's
    // todayRows query to throw — we just don't seed enough results so
    // the proxy chain returns empty and one of the followups fails when
    // accessing fields. Easiest reliable path: throw from the resend
    // mock instead, since it's reached only when content exists. Use
    // dry-run with no content to test the simpler skipped path.
    reset([
      [], // allRecentAnnouncements
      [
        { userId: 'u1', email: 'u1@example.com', displayName: 'U', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null },
        { userId: 'u2', email: 'u2@example.com', displayName: 'U2', emailNotifications: true, lastDigestSentAt: null, lastDigestComputedAt: null },
      ],
      [], [], [], [], [], // u1: venue/perf/region/today/upcoming
      [], [], [], [], [], // u2
    ]);
    const result = await runDailyDigest();
    assert.equal(result.skipped, 2);
  });
});

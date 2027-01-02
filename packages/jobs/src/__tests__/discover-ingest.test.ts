/**
 * Unit tests for fetchAllEvents pagination logic.
 *
 * Run with:
 *   GROQ_API_KEY=test pnpm --filter @showbook/jobs exec node --import tsx --test src/__tests__/discover-ingest.test.ts
 *
 * GROQ_API_KEY=test is required because @showbook/api initialises the Groq
 * client at import time (throws if the env var is absent). No actual Groq or
 * DB calls are made — fetchAllEvents is exercised via its injected `searchFn`
 * parameter so the tests stay in-process and fast.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchAllEvents,
  determineOnSaleStatus,
  parseOnSaleDate,
  nowISO,
  futureISO,
} from '../discover-ingest';
import type { TMEvent } from '@showbook/api';

function makeEvent(id: string): TMEvent {
  return {
    id,
    name: `Event ${id}`,
    url: null,
    dates: {
      start: { localDate: '2026-08-01', localTime: '20:00:00', dateTime: '2026-08-01T20:00:00Z' },
      status: { code: 'onsale' },
    },
    classifications: [],
    sales: null,
    images: [],
    _embedded: { venues: [], attractions: [] },
  } as unknown as TMEvent;
}

function makeSearchFn(
  totalElements: number,
  _pageSize = 200,
): { fn: typeof import('@showbook/api').searchEvents; calls: number[] } {
  const calls: number[] = [];
  const fn = async (params: { page?: number; size?: number }) => {
    const page = params.page ?? 0;
    const size = params.size ?? 200;
    calls.push(page);
    const offset = page * size;
    const count = Math.min(size, Math.max(0, totalElements - offset));
    const events = Array.from({ length: count }, (_, i) =>
      makeEvent(`e-${page}-${i}`),
    );
    return { events, totalElements, page, size };
  };
  return { fn: fn as unknown as typeof import('@showbook/api').searchEvents, calls };
}

test('fetchAllEvents: single page when totalElements <= 200', async () => {
  const { fn, calls } = makeSearchFn(150);
  const result = await fetchAllEvents({}, 1000, fn);
  assert.equal(calls.length, 1, 'only one page fetched');
  assert.equal(calls[0], 0, 'fetched page 0');
  assert.equal(result.length, 150);
});

test('fetchAllEvents: fetches multiple pages up to totalElements', async () => {
  const { fn, calls } = makeSearchFn(450);
  const result = await fetchAllEvents({}, 1000, fn);
  assert.equal(calls.length, 3, 'three pages fetched (200+200+50)');
  assert.deepEqual(calls, [0, 1, 2]);
  assert.equal(result.length, 450);
});

test('fetchAllEvents: stops at 5 pages (TM cap page*size<=1000)', async () => {
  // 1100 events available but TM only allows 5 pages of 200
  const { fn, calls } = makeSearchFn(1100);
  const result = await fetchAllEvents({}, 1000, fn);
  assert.equal(calls.length, 5, 'exactly 5 pages fetched');
  assert.deepEqual(calls, [0, 1, 2, 3, 4]);
  assert.equal(result.length, 1000, 'capped at maxEvents=1000');
});

test('fetchAllEvents: stops when totalElements exhausted before 5 pages', async () => {
  // 350 events: 2 full pages + 1 partial
  const { fn, calls } = makeSearchFn(350);
  const result = await fetchAllEvents({}, 1000, fn);
  assert.equal(calls.length, 2, 'only 2 pages needed');
  assert.equal(result.length, 350);
});

test('fetchAllEvents: respects maxEvents cap smaller than totalElements', async () => {
  const { fn, calls } = makeSearchFn(800);
  const result = await fetchAllEvents({}, 400, fn);
  assert.equal(result.length, 400, 'capped at maxEvents=400');
  // Should stop after 2 pages (400 events)
  assert.ok(calls.length <= 2, `expected ≤2 pages, got ${calls.length}`);
});

// ---------------------------------------------------------------------------
// determineOnSaleStatus
// ---------------------------------------------------------------------------

function eventWithSales(opts: {
  statusCode?: string;
  saleStart?: string | null;
  saleEnd?: string | null;
  presales?: Array<{ startDateTime?: string; endDateTime?: string }>;
}): TMEvent {
  const hasPublic = !!(opts.saleStart || opts.saleEnd);
  const hasPresales = !!opts.presales && opts.presales.length > 0;
  return {
    id: 'x',
    name: 'x',
    url: null,
    dates: { start: { localDate: '2026-08-01' }, status: opts.statusCode ? { code: opts.statusCode } : undefined },
    classifications: [],
    sales: hasPublic || hasPresales
      ? {
          ...(hasPublic
            ? {
                public: {
                  startDateTime: opts.saleStart ?? undefined,
                  endDateTime: opts.saleEnd ?? undefined,
                },
              }
            : {}),
          ...(hasPresales ? { presales: opts.presales } : {}),
        }
      : null,
    images: [],
    _embedded: { venues: [], attractions: [] },
  } as unknown as TMEvent;
}

test('determineOnSaleStatus: canceled status → cancelled', () => {
  // TM Discovery API uses American spelling; a cancelled show is a distinct
  // outcome from sold_out (the show isn't happening at all).
  assert.equal(
    determineOnSaleStatus(eventWithSales({ statusCode: 'canceled' })),
    'cancelled',
  );
});

test('determineOnSaleStatus: cancelled status → cancelled (defensive)', () => {
  assert.equal(
    determineOnSaleStatus(eventWithSales({ statusCode: 'cancelled' })),
    'cancelled',
  );
});

test('determineOnSaleStatus: offsale + no public sale info → sold_out', () => {
  assert.equal(
    determineOnSaleStatus(eventWithSales({ statusCode: 'offsale' })),
    'sold_out',
  );
});

test('determineOnSaleStatus: offsale + future public start + no presale → announced', () => {
  // Regression: TM emits dates.status.code='offsale' during the presale-only
  // period because the public sale isn't open yet. Without a presale window
  // currently active, classify as announced (not sold_out).
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({ statusCode: 'offsale', saleStart: future }),
    ),
    'announced',
  );
});

test('determineOnSaleStatus: offsale + future public start + active presale → presale', () => {
  // The Shakey Graves bug: status was 'offsale' (public sale on MAY 20),
  // an Artist Presale was currently running, and Discover showed
  // "SOLD OUT — On sale MAY 20". Now it should read presale.
  const past = new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString();
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({
        statusCode: 'offsale',
        saleStart: future,
        presales: [{ startDateTime: past, endDateTime: future }],
      }),
    ),
    'presale',
  );
});

test('determineOnSaleStatus: future public start + active presale (no status code) → presale', () => {
  const past = new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString();
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({
        saleStart: future,
        presales: [{ startDateTime: past, endDateTime: future }],
      }),
    ),
    'presale',
  );
});

test('determineOnSaleStatus: future public start + presale with no start time → presale', () => {
  // TM occasionally omits startDateTime on presale entries — treat as
  // already-started so the row reads presale rather than announced.
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({
        saleStart: future,
        presales: [{ endDateTime: future }],
      }),
    ),
    'presale',
  );
});

test('determineOnSaleStatus: future public start + expired presale → announced', () => {
  const past = new Date(Date.now() - 1000 * 60 * 60 * 24 * 30).toISOString();
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({
        saleStart: future,
        presales: [{ startDateTime: past, endDateTime: past }],
      }),
    ),
    'announced',
  );
});

test('determineOnSaleStatus: future saleStart → announced', () => {
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(eventWithSales({ saleStart: future })),
    'announced',
  );
});

test('determineOnSaleStatus: past saleEnd → sold_out', () => {
  const past = new Date(Date.now() - 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({ saleStart: '2020-01-01T00:00:00Z', saleEnd: past }),
    ),
    'sold_out',
  );
});

test('determineOnSaleStatus: offsale + past public start → sold_out', () => {
  // The genuinely sold-out case: public sale opened and is now off.
  const past = new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString();
  assert.equal(
    determineOnSaleStatus(
      eventWithSales({ statusCode: 'offsale', saleStart: past }),
    ),
    'sold_out',
  );
});

test('determineOnSaleStatus: ongoing window → on_sale', () => {
  const past = new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString();
  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  assert.equal(
    determineOnSaleStatus(eventWithSales({ saleStart: past, saleEnd: future })),
    'on_sale',
  );
});

test('determineOnSaleStatus: no sales info defaults to on_sale', () => {
  assert.equal(determineOnSaleStatus(eventWithSales({})), 'on_sale');
});

// ---------------------------------------------------------------------------
// parseOnSaleDate
// ---------------------------------------------------------------------------

test('parseOnSaleDate: returns null when missing', () => {
  assert.equal(parseOnSaleDate(eventWithSales({})), null);
});

test('parseOnSaleDate: returns null for unparseable date', () => {
  assert.equal(
    parseOnSaleDate(eventWithSales({ saleStart: 'not-a-date' })),
    null,
  );
});

test('parseOnSaleDate: filters TM 1900 placeholder', () => {
  assert.equal(
    parseOnSaleDate(eventWithSales({ saleStart: '1900-01-01T00:00:00Z' })),
    null,
  );
});

test('parseOnSaleDate: drops a date years before the show', () => {
  // The fixture's show is 2026-08-01.
  assert.equal(parseOnSaleDate(eventWithSales({ saleStart: '2009-09-12T14:00:00Z' })), null);
  assert.ok(parseOnSaleDate(eventWithSales({ saleStart: '2024-01-12T14:00:00Z' })));
});

test('parseOnSaleDate: drops a date after the show', () => {
  assert.equal(parseOnSaleDate(eventWithSales({ saleStart: '2026-08-15T10:00:00Z' })), null);
  assert.equal(parseOnSaleDate(eventWithSales({ saleStart: '9999-12-30T08:00:00Z' })), null);
});

test('parseOnSaleDate: returns parsed Date for real date', () => {
  const d = parseOnSaleDate(eventWithSales({ saleStart: '2026-07-15T10:00:00Z' }));
  assert.ok(d instanceof Date);
  assert.equal(d?.getUTCFullYear(), 2026);
  assert.equal(d?.getUTCMonth(), 6); // July
});

// ---------------------------------------------------------------------------
// nowISO / futureISO
// ---------------------------------------------------------------------------

test('nowISO: returns ISO string without milliseconds', () => {
  const s = nowISO();
  assert.match(s, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test('futureISO: returns a date `months` in the future', () => {
  const now = new Date();
  const future = new Date(futureISO(6));
  // 6 months ahead, allow ±1 day for time-of-call drift.
  const diffMs = future.getTime() - now.getTime();
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  assert.ok(diffDays > 170 && diffDays < 200, `expected ~180 days, got ${diffDays}`);
});

test('futureISO: format matches nowISO', () => {
  assert.match(futureISO(1), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

test('fetchAllEvents: stops early when a page returns 0 events', async () => {
  let callCount = 0;
  const fn = async (params: { page?: number }) => {
    callCount++;
    const page = params.page ?? 0;
    // Return events only on page 0; empty on subsequent pages
    const events = page === 0 ? Array.from({ length: 200 }, (_, i) => makeEvent(`e${i}`)) : [];
    return { events, totalElements: 1000, page, size: 200 };
  };
  const result = await fetchAllEvents(
    {},
    1000,
    fn as unknown as typeof import('@showbook/api').searchEvents,
  );
  assert.equal(callCount, 2, 'stops after the empty page');
  assert.equal(result.length, 200);
});

/** The sort menu's date order, over the shared one-feed model. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareAnnouncements,
  DISCOVER_DEFAULT_SORT,
  type Announcement,
} from '@/app/(app)/discover/types';

const TODAY = '2026-12-09';

test('column sort on show date uses the clamped date too', () => {
  const base = {
    venueId: 'v',
    kind: 'concert' as const,
    headliner: 'X',
    headlinerPerformerId: null,
    supportPerformerIds: null,
    support: null,
    productionName: null,
    runStartDate: null,
    runEndDate: null,
    performanceDates: null,
    onSaleDate: null,
    onSaleStatus: 'on_sale' as const,
    source: 'ticketmaster',
    ticketUrl: null,
    venue: { id: 'v', name: 'V', city: 'C' },
  };
  const run: Announcement = { ...base, id: 'run', showDate: '2026-12-01' };
  const today: Announcement = { ...base, id: 'today', showDate: TODAY };
  const later: Announcement = { ...base, id: 'later', showDate: '2026-12-20' };
  const sorted = [later, today, run].sort((a, b) =>
    compareAnnouncements(a, b, DISCOVER_DEFAULT_SORT, TODAY),
  );
  assert.deepEqual(sorted.map((a) => a.id), ['run', 'today', 'later']);
  const desc = [run, today, later].sort((a, b) =>
    compareAnnouncements(a, b, { field: 'showDate', dir: 'desc' }, TODAY),
  );
  assert.equal(desc[0]!.id, 'later');
});

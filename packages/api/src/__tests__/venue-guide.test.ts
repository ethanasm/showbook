import assert from 'node:assert/strict';
import { test } from 'node:test';
import { venueGuide } from '../venue-guide';

test('keeps the street and the rules, without markup', () => {
  assert.deepEqual(
    venueGuide({
      address: { line1: ' 2001  Gayley Rd ' },
      generalInfo: { generalRule: '<p>Clear bags only.</p><p>No  glass.<br/>No umbrellas.</p>', childRule: 'Everyone needs a ticket.' },
    }),
    { address: '2001 Gayley Rd', entryGuide: 'Clear bags only.\nNo glass.\nNo umbrellas.\nChildren: Everyone needs a ticket.' },
  );
  assert.equal(venueGuide({ generalInfo: { generalRule: 'Food &amp; drink&nbsp;stay out. It&#39;s cold.' } }).entryGuide, "Food & drink stay out. It's cold.");
  assert.deepEqual(venueGuide({}), { address: null, entryGuide: null });
  assert.equal(venueGuide({ generalInfo: { generalRule: 'a'.repeat(5_000) } }).entryGuide?.length, 2_000);
});

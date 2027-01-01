import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eventSearchWindow, eventsOnDay } from '../utils/event-day';

describe('event day', () => {
  it('covers an evening show in San Francisco and a morning one in Auckland', () => {
    const { startDateTime, endDateTime } = eventSearchWindow('2027-05-10');
    for (const at of ['2027-05-11T03:00:00Z', '2027-05-09T22:00:00Z']) {
      assert.ok(startDateTime <= at && at <= endDateTime, at);
    }
    assert.equal(eventSearchWindow('2027-01-01').startDateTime, '2026-12-31T10:00:00Z');
  });

  it('keeps the night asked for, not its neighbours in a run', () => {
    const night = (localDate: string) => ({ url: localDate, dates: { start: { localDate } } });
    const run = [night('2027-05-09'), night('2027-05-10'), night('2027-05-11')];
    assert.deepEqual(eventsOnDay(run, '2027-05-10'), [run[1]]);
    assert.deepEqual(eventsOnDay([{}], '2027-05-10'), []);
  });
});

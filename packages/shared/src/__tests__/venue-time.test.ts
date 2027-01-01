import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, instantInZone, isShowOver, isTimeZone, showOverAt } from '../utils/venue-time';

const LA = 'America/Los_Angeles';
const at = (date: string, time: string, zone = LA) => instantInZone(date, time, zone).toISOString();

describe('instantInZone', () => {
  it('reads a venue clock in winter, summer and a half-hour zone', () => {
    assert.equal(at('2027-01-15', '20:00'), '2027-01-16T04:00:00.000Z');
    assert.equal(at('2027-07-15', '20:00:00'), '2027-07-16T03:00:00.000Z');
    assert.equal(at('2027-07-15', '20:00', 'Asia/Kolkata'), '2027-07-15T14:30:00.000Z');
    assert.equal(at('2027-07-15', '12:00', 'Pacific/Kiritimati'), '2027-07-14T22:00:00.000Z');
  });

  it('copes with both clock changes', () => {
    // 14 March 2027: 2 AM becomes 3 AM. 7 November: 2 AM becomes 1 AM again.
    assert.equal(at('2027-03-14', '01:59'), '2027-03-14T09:59:00.000Z');
    assert.equal(at('2027-03-14', '02:30'), '2027-03-14T10:30:00.000Z');
    assert.equal(at('2027-03-14', '03:00'), '2027-03-14T10:00:00.000Z');
    assert.equal(at('2027-11-07', '01:30'), '2027-11-07T08:30:00.000Z');
    assert.equal(at('2027-11-07', '02:00'), '2027-11-07T10:00:00.000Z');
  });
});

describe('when a show is over', () => {
  it('an 11 PM to 1 AM show in Los Angeles is still on at 12:15 AM', () => {
    const span = { lastDay: '2027-06-04', timeZone: LA, endsAt: instantInZone('2027-06-05', '01:00', LA) };
    assert.equal(isShowOver(span, instantInZone('2027-06-05', '00:15', LA)), false);
    assert.equal(isShowOver(span, instantInZone('2027-06-05', '03:59', LA)), false);
    assert.equal(isShowOver(span, instantInZone('2027-06-05', '04:00', LA)), true);
  });

  it('UTC midnight, which is 5 PM in Los Angeles, ends nothing', () => {
    assert.equal(isShowOver({ lastDay: '2027-06-04', timeZone: LA }, new Date('2027-06-05T00:00:00Z')), false);
  });

  it('a later known end holds it open', () => {
    const endsAt = instantInZone('2027-06-05', '06:00', LA);
    assert.equal(showOverAt({ lastDay: '2027-06-04', timeZone: LA, endsAt }), endsAt);
  });

  it('4 AM is by the venue clock on the nights the clocks change', () => {
    assert.equal(showOverAt({ lastDay: '2027-03-13', timeZone: LA }).toISOString(), '2027-03-14T11:00:00.000Z');
    assert.equal(showOverAt({ lastDay: '2027-11-06', timeZone: LA }).toISOString(), '2027-11-07T12:00:00.000Z');
  });

  it('without a zone it waits until the day has ended everywhere', () => {
    for (const timeZone of [null, undefined, '', 'Mars/Olympus']) {
      assert.equal(showOverAt({ lastDay: '2027-06-04', timeZone }).toISOString(), '2027-06-05T16:00:00.000Z');
    }
  });
});

it('addDays crosses months and years, and isTimeZone knows a zone', () => {
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(isTimeZone(LA), true);
  assert.equal(isTimeZone('nope'), false);
});

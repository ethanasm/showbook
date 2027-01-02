import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isOwnProgram } from '@showbook/shared';
import { quietSpan, reminderDueAt } from '../push/quiet-hours';

const LA = { start: '22:00', end: '08:00', timeZone: 'America/Los_Angeles' };
const utc = (at: string) => new Date(`${at}:00Z`);

describe('quiet hours', () => {
  it('run over midnight, and end the minute they say', () => {
    assert.equal(quietSpan(utc('2027-03-02T05:59'), LA), null);
    assert.deepEqual(quietSpan(utc('2027-03-02T06:00'), LA), { from: utc('2027-03-02T06:00'), until: utc('2027-03-02T16:00') });
    assert.deepEqual(quietSpan(utc('2027-03-02T15:59'), LA)?.until, utc('2027-03-02T16:00'));
    assert.equal(quietSpan(utc('2027-03-02T16:00'), LA), null);
  });

  it('can be in the middle of the day, or none at all', () => {
    const day = { ...LA, start: '09:00:00', end: '12:00:00' };
    assert.deepEqual(quietSpan(utc('2027-03-02T18:00'), day), { from: utc('2027-03-02T17:00'), until: utc('2027-03-02T20:00') });
    assert.equal(quietSpan(utc('2027-03-02T21:00'), day), null);
    assert.equal(quietSpan(utc('2027-03-02T12:00'), { ...LA, end: '22:00' }), null);
    assert.equal(quietSpan(utc('2027-03-02T12:00'), { ...LA, timeZone: null }), null);
    assert.equal(quietSpan(utc('2027-03-02T12:00'), { ...LA, timeZone: 'Not/AZone' }), null);
  });

  it('follow the clock over the change to summer time', () => {
    // March 14: 10 PM PST to 8 AM PDT is nine hours.
    assert.deepEqual(quietSpan(utc('2027-03-14T12:00'), LA), { from: utc('2027-03-14T06:00'), until: utc('2027-03-14T15:00') });
  });

  it('move a reminder only as far as it is still of use', () => {
    const asked = utc('2027-03-01T20:00');
    const due = (opens: string, minutesBefore: number, askedAt = asked) =>
      reminderDueAt({ opensAt: utc(opens), minutesBefore, askedAt }, LA);
    assert.deepEqual(due('2027-03-03T18:00', 60), utc('2027-03-03T17:00'), '10 AM');
    assert.deepEqual(due('2027-03-03T16:10', 60), utc('2027-03-03T16:00'), '8:10 AM');
    assert.deepEqual(due('2027-03-03T16:09', 60), utc('2027-03-03T05:55'), '8:09 AM');
    assert.deepEqual(due('2027-03-03T14:00', 1440), utc('2027-03-02T16:00'), 'a day before 6 AM');
    assert.deepEqual(due('2027-03-03T14:00', 15, utc('2027-03-03T07:00')), utc('2027-03-03T13:45'), 'asked at 11 PM');
  });
});

describe('a presale program', () => {
  it('matches whole words of the presale, whatever the case', () => {
    assert.equal(isOwnProgram('Citi® Cardmember Presale', ['citi']), true);
    assert.equal(isOwnProgram('SFJAZZ Member Presale', ['SFJAZZ member']), true);
    assert.equal(isOwnProgram('Cities Fan Club', ['Citi']), false);
    assert.equal(isOwnProgram('Artist Presale', []), false);
    assert.equal(isOwnProgram(null, ['Citi']), false);
    assert.equal(isOwnProgram('Artist Presale', ['!', 'a']), false);
  });
});

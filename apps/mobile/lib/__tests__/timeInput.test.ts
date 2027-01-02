import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseTime } from '../timeInput';

describe('parseTime', () => {
  it('reads the ways people write a start', () => {
    for (const [text, time] of [
      ['7:30 PM', '19:30'], ['7pm', '19:00'], ['7 p.m.', '19:00'], ['12 am', '00:00'], ['12:15pm', '12:15'],
      ['19:30', '19:30'], ['09:05', '09:05'], ['0:30', '00:30'], ['11a', '11:00'],
    ]) assert.equal(parseTime(text!), time, text);
  });

  it('refuses what it would have to guess', () => {
    for (const text of ['', '7', '7:30', '12:30', '25:00', '13pm', '0 am', '7:75 pm', 'doors'])
      assert.equal(parseTime(text), null, text);
  });
});

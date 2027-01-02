import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClockInput } from '../clock-input';

test('reads a start the way a ticket prints it', () => {
  for (const [text, half, want] of [
    ['7', 'PM', '19:00'],
    ['7:30', 'PM', '19:30'],
    ['730', 'PM', '19:30'],
    ['10:30', 'AM', '10:30'],
    ['12:00', 'AM', '00:00'],
    ['12', 'PM', '12:00'],
    ['1:00 am', 'PM', '01:00'],
    ['7:30 p.m.', 'AM', '19:30'],
    ['19:30', 'AM', '19:30'],
    ['00:15', 'PM', '00:15'],
  ] as const) assert.equal(parseClockInput(text, half), want, `${text} ${half}`);
});

test('refuses what is not a time', () => {
  for (const text of ['', 'soon', '25:00', '7:75', '19:30 PM', '0:30 AM']) {
    assert.equal(parseClockInput(text, 'PM'), null, text);
  }
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEvents } from '../merge-events';

const e = (title: string, startDate: string, endDate: string | null = null, url: string | null = null) => ({
  title,
  startDate,
  endDate,
  url,
  sourceQuote: title,
});
const spans = (events: ReturnType<typeof mergeEvents>) =>
  events.map((m) => `${m.startDate}..${m.endDate ?? ''} ${m.url ?? '-'}`);

describe('mergeEvents', () => {
  it('folds the nights of a grid into the poster\'s run, whatever their links', () => {
    const merged = mergeEvents([
      e('Rent', '2027-03-15', null, '/buy/1'),
      e('RENT', '2027-03-10', '2027-04-30', '/rent'),
      e('Rent', '2027-03-16', null, '/buy/2'),
    ]);
    assert.deepEqual(spans(merged), ['2027-03-10..2027-04-30 /rent']);
  });

  it('joins a run that was cut in two', () => {
    const merged = mergeEvents([e('Rent', '2027-03-23', '2027-04-09'), e('Rent', '2027-03-10', '2027-03-24', '/rent')]);
    assert.deepEqual(spans(merged), ['2027-03-10..2027-04-09 /rent']);
  });

  it('makes a run of nights with dark nights between, but not of a weekly show', () => {
    const nights = ['2027-03-05', '2027-03-06', '2027-03-09'].map((d) => e('Rent', d));
    assert.deepEqual(spans(mergeEvents(nights)), ['2027-03-05..2027-03-09 -']);
    assert.equal(mergeEvents([e('Open Mic', '2027-03-01'), e('Open Mic', '2027-03-08')]).length, 2);
  });

  it('keeps two ranges with their own pages apart', () => {
    const merged = mergeEvents([
      e('Lizard Boy', '2027-02-19', '2027-04-03', '/lizard-boy'),
      e('Lizard Boy', '2027-02-25', '2027-04-03', '/perfect-daughter'),
      e('Lizard Boy', '2027-02-26', null, '/perfect-daughter'),
    ]);
    assert.deepEqual(spans(merged), ['2027-02-19..2027-04-03 /lizard-boy', '2027-02-25..2027-04-03 /perfect-daughter']);
  });

  it('lists the same night once', () => {
    assert.deepEqual(spans(mergeEvents([e('Rent', '2027-03-05'), e('Rent', '2027-03-05', null, '/rent')])), ['2027-03-05.. /rent']);
  });
});

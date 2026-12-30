import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyShowDate,
  daysFromToday,
  describeChatFill,
  isShowUnderWay,
  lastShowDay,
  todayInTimeZone,
  destinationName,
  relativeDayLabel,
  resolveYearlessDate,
  saveLabel,
} from '../utils/add-show-timing';

// Late evening, so a UTC-based comparison would already be "tomorrow"
// in zones west of UTC; the helpers must stay on the local calendar day.
const NOW = new Date(2026, 11, 9, 22, 30);

describe('daysFromToday', () => {
  it('counts whole calendar days', () => {
    assert.equal(daysFromToday('2027-02-07', NOW), 60);
    assert.equal(daysFromToday('2026-12-09', NOW), 0);
    assert.equal(daysFromToday('2026-12-06', NOW), -3);
  });

  it('returns null for an empty or malformed date', () => {
    assert.equal(daysFromToday('', NOW), null);
    assert.equal(daysFromToday('Feb 7', NOW), null);
  });
});

describe('classifyShowDate', () => {
  it('classifies the Wolf Parade date as upcoming', () => {
    assert.equal(classifyShowDate('2027-02-07', NOW), 'upcoming');
  });

  it('treats today as upcoming and yesterday as past', () => {
    assert.equal(classifyShowDate('2026-12-09', NOW), 'upcoming');
    assert.equal(classifyShowDate('2026-12-08', NOW), 'past');
  });

  it('returns null with no date', () => {
    assert.equal(classifyShowDate('', NOW), null);
  });
});

describe('relativeDayLabel', () => {
  it('names near days', () => {
    assert.equal(relativeDayLabel('2026-12-09', NOW), 'today');
    assert.equal(relativeDayLabel('2026-12-10', NOW), 'tomorrow');
    assert.equal(relativeDayLabel('2026-12-08', NOW), 'yesterday');
  });

  it('counts days within a year', () => {
    assert.equal(relativeDayLabel('2027-02-07', NOW), 'in 60 days');
    assert.equal(relativeDayLabel('2026-12-06', NOW), '3 days ago');
  });

  it('switches to years past a year', () => {
    assert.equal(relativeDayLabel('2025-12-01', NOW), '1 year ago');
    assert.equal(relativeDayLabel('2022-06-01', NOW), '4 years ago');
    assert.equal(relativeDayLabel('2029-01-01', NOW), 'in 2 years');
  });

  it('is empty with no date', () => {
    assert.equal(relativeDayLabel('', NOW), '');
  });
});

describe('saveLabel', () => {
  it('names the destination', () => {
    assert.equal(saveLabel('2027-02-07', false, NOW), 'Add to Upcoming');
    assert.equal(saveLabel('2024-05-01', false, NOW), 'Add to Logbook');
    assert.equal(destinationName('past'), 'Logbook');
  });

  it('falls back when there is no date yet', () => {
    assert.equal(saveLabel('', false, NOW), 'Add show');
  });

  it('keeps "Save changes" in edit mode', () => {
    assert.equal(saveLabel('2027-02-07', true, NOW), 'Save changes');
  });
});

describe('resolveYearlessDate', () => {
  const TODAY = '2026-12-09';

  it('moves a yearless date the parser put in the past to the next one', () => {
    assert.equal(resolveYearlessDate('2026-02-07', 'Wolf Parade at the Castro Feb 7', TODAY), '2027-02-07');
  });

  it('keeps a yearless date that is already the next one', () => {
    assert.equal(resolveYearlessDate('2027-02-07', 'Wolf Parade at the Castro Feb 7', TODAY), '2027-02-07');
  });

  it('keeps today as this year', () => {
    assert.equal(resolveYearlessDate('2027-12-09', 'Wolf Parade Dec 9th', TODAY), '2026-12-09');
  });

  it('uses the last occurrence when the user says they saw it', () => {
    assert.equal(resolveYearlessDate('2027-03-14', 'Saw Radiohead March 14', TODAY), '2026-03-14');
    assert.equal(resolveYearlessDate('2025-11-20', 'went to Big Thief on 20th of November', TODAY), '2026-11-20');
  });

  it('leaves a date with an explicit year alone', () => {
    assert.equal(resolveYearlessDate('2026-02-07', 'Wolf Parade Feb 7 2026', TODAY), '2026-02-07');
  });

  it('leaves relative dates alone', () => {
    assert.equal(resolveYearlessDate('2026-12-04', 'Wolf Parade last Friday', TODAY), '2026-12-04');
    assert.equal(resolveYearlessDate('2026-12-10', 'Wolf Parade tomorrow', TODAY), '2026-12-10');
  });

  it('leaves Feb 29 alone when the chosen year has none', () => {
    assert.equal(resolveYearlessDate('2024-02-29', 'Wolf Parade Feb 29', TODAY), '2024-02-29');
  });

  it('passes through null and unparseable dates', () => {
    assert.equal(resolveYearlessDate(null, 'Feb 7', TODAY), null);
    assert.equal(resolveYearlessDate('soon', 'Feb 7', TODAY), 'soon');
  });
});

describe('describeChatFill', () => {
  const NOON = new Date(2026, 11, 9, 12);

  it('lists what it filled, where it goes, and what is left', () => {
    assert.equal(
      describeChatFill(
        { headliner: 'Wolf Parade', venue: 'Castro Theatre', date: '2027-02-07', seat: 'GA' },
        NOON,
      ),
      'Filled in the form: Wolf Parade · Castro Theatre · 2027-02-07 · seat GA. ' +
        "That's in 60 days, so it goes to Upcoming. " +
        'Pick the matching venue in the form. Check the rest, then save.',
    );
  });

  it('says a past date goes to the Logbook', () => {
    assert.match(
      describeChatFill({ headliner: 'Wolf Parade', date: '2026-12-06' }, NOON),
      /That's 3 days ago, so it goes to Logbook\./,
    );
  });

  it('asks for a date when none was filled', () => {
    assert.equal(
      describeChatFill({ headliner: 'Wolf Parade' }, NOON),
      "Filled in the form: Wolf Parade. I didn't catch a date, so add that too. Check the rest, then save.",
    );
  });

  it('asks who is playing without a headliner', () => {
    assert.match(describeChatFill({ date: '2027-02-07' }, NOON), /^Who's playing\?/);
  });
});

describe('a show that runs for several days', () => {
  const START = '2026-12-08'; // the day before NOW
  const END = '2026-12-10';

  it('stays upcoming until its last day has passed', () => {
    assert.equal(classifyShowDate(START, NOW, END), 'upcoming');
    assert.equal(classifyShowDate(START, NOW, '2026-12-09'), 'upcoming');
    assert.equal(classifyShowDate('2026-12-06', NOW, '2026-12-08'), 'past');
    assert.equal(relativeDayLabel(START, NOW, END), 'on now');
    assert.equal(saveLabel(START, false, NOW, END), 'Add to Upcoming');
  });

  it('is under way only after its first day', () => {
    assert.equal(isShowUnderWay(START, END, NOW), true);
    assert.equal(isShowUnderWay('2026-12-09', END, NOW), false);
    assert.equal(isShowUnderWay(START, null, NOW), false);
    assert.equal(isShowUnderWay(null, END, NOW), false);
  });

  it('ignores an end date that is unusable or before the start', () => {
    assert.equal(lastShowDay(START, 'soon'), START);
    assert.equal(lastShowDay(START, '2026-12-01'), START);
    assert.equal(lastShowDay(START, END), END);
  });
});

describe('todayInTimeZone', () => {
  // 9 PM on Dec 11 in Los Angeles, already Dec 12 in UTC and Tokyo.
  const now = new Date('2026-12-12T05:00:00Z');

  it('gives the day in the zone asked for', () => {
    assert.equal(todayInTimeZone('America/Los_Angeles', now), '2026-12-11');
    assert.equal(todayInTimeZone('Asia/Tokyo', now), '2026-12-12');
  });

  it('uses the UTC day without a usable zone', () => {
    for (const zone of [null, undefined, '', 'Not/AZone', 'x'.repeat(500)]) {
      assert.equal(todayInTimeZone(zone, now), '2026-12-12');
    }
  });
});

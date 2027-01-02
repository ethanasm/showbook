import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withPlan } from '../utils/show-night';
import { catchUpPlan, changedElsewhere, mergePlan, newerFields, planConflict, planValues, unsavedPlan, type PlanValues } from '../utils/show-plan';

const was: PlanValues = { doors: '19:00', start: '20:00', ends: '22:30', entrance: 'North gate', entryNotes: 'Clear bags only' };
const newer: PlanValues = { ...was, doors: '18:30', entrance: 'South gate' };

describe('mergePlan', () => {
  it('changes only what was edited, clearing included', () => {
    const { values, conflicts } = mergePlan(newer, { ...was, entryNotes: 'Bring photo ID', ends: null }, was);
    assert.deepEqual(values, { ...newer, entryNotes: 'Bring photo ID', ends: null });
    assert.deepEqual(conflicts, []);
  });

  it('names a field both sides changed, unless to the same thing', () => {
    assert.deepEqual(mergePlan(newer, { ...was, entrance: 'East gate' }, was).conflicts, ['entrance']);
    assert.deepEqual(mergePlan(newer, { ...was, entrance: null }, was).conflicts, ['entrance']);
    // A save whose answer got lost, sent again.
    assert.deepEqual(mergePlan(newer, newer, was), { values: newer, conflicts: [] });
  });

  it('takes everything from an app that says nothing about before, and leaves out what is not sent', () => {
    const { start: _start, ...sent } = was;
    assert.deepEqual(mergePlan({ ...newer, start: '21:00' }, sent, undefined), { values: { ...was, start: '21:00' }, conflicts: [] });
  });
});

describe('catchUpPlan', () => {
  it('follows the fields left alone and keeps the typed ones beside the newer value', () => {
    const draft = { ...was, entrance: 'East gate', entryNotes: 'Bring photo ID' };
    const next = catchUpPlan({ draft, was }, newer);
    assert.deepEqual(next, { draft: { ...draft, doors: '18:30' }, was: newer, changed: { entrance: 'South gate' } });
    // Saving again is a choice to keep it.
    assert.deepEqual(mergePlan(newer, next.draft, next.was).conflicts, []);
  });

  it('keeps a typed time when the show has moved, for its new date', () => {
    const next = catchUpPlan({ draft: { ...was, doors: '19:15' }, was }, { ...newer, doors: null, ends: null });
    assert.deepEqual([next.draft.doors, next.draft.ends, next.draft.entrance], ['19:15', null, 'South gate']);
    assert.equal(mergePlan({ ...newer, doors: null, ends: null }, next.draft, next.was).values.doors, '19:15');
  });
});

describe('unsavedPlan', () => {
  it('puts refused changes back, newest last', () => {
    const first = { ...was, entrance: 'East gate', was };
    const second = { ...was, entrance: 'East gate', entryNotes: 'Bring photo ID', was: { ...was, entrance: 'East gate' } };
    assert.deepEqual(unsavedPlan([first, second], newer, '2027-02-20'), {
      draft: { ...newer, entrance: 'East gate', entryNotes: 'Bring photo ID' },
      was: newer,
      changed: { entrance: 'South gate' },
      moved: false,
    });
  });

  it('never takes the phone’s own copy for what the server has', () => {
    // The page still shows "East gate" as saved. The server has "South gate".
    const plan = { ...was, entrance: 'East gate', was };
    const form = unsavedPlan([plan], { ...was, entrance: 'East gate' }, null);
    assert.deepEqual([form.draft.entrance, form.was.entrance], ['East gate', 'North gate']);
    assert.deepEqual(mergePlan(newer, form.draft, form.was).conflicts, ['entrance']);
    assert.equal(mergePlan(was, form.draft, form.was).values.entrance, 'East gate');
  });

  it('compares a second edit of a field with what was there before the first', () => {
    const first = { ...was, entryNotes: null, was };
    const second = { ...was, entryNotes: 'Bring photo ID', was: { ...was, entryNotes: null } };
    const form = unsavedPlan([first, second], newer, null);
    assert.deepEqual([form.draft.entryNotes, form.changed], ['Bring photo ID', {}]);
  });

  it('shows what an older app would put back next to the newer value', () => {
    const form = unsavedPlan([{ ...was, doors: '17:00', forDate: '2027-02-20' }], newer, '2027-03-01');
    assert.deepEqual([form.draft.entrance, form.changed, form.moved], ['North gate', { entrance: 'South gate' }, false]);
    assert.equal(form.draft.doors, newer.doors);

    // For the same date its times are asked about too, and its note is ready to save.
    const late = { ...was, entryNotes: 'Bring photo ID', forDate: '2027-02-20' };
    const same = unsavedPlan([late], newer, '2027-02-20');
    assert.deepEqual([same.draft, same.changed.doors, same.changed.entrance], [{ ...was, entryNotes: 'Bring photo ID' }, '18:30', 'South gate']);
    // Opened on the phone's own copy, which shows it as saved: the server asks.
    const early = unsavedPlan([late], { ...was, entryNotes: 'Bring photo ID' }, '2027-02-20');
    assert.deepEqual(mergePlan(newer, early.draft, early.was).conflicts, ['doors', 'entrance', 'entryNotes']);
  });

  it('asks about times typed for another date', () => {
    const plan = { ...was, doors: '18:00', entryNotes: null, was, forDate: '2027-02-20' };
    const form = unsavedPlan([plan], { ...was, doors: null, ends: null }, '2027-03-01');
    assert.deepEqual([form.moved, form.draft.doors, form.draft.entryNotes], [true, '18:00', null]);
    assert.deepEqual(newerFields(form.changed, form.draft, true), []);
  });
});

it('a phone shows a waiting change over newer values of the rest', () => {
  const clock = {
    zone: 'PT', start: '20:00', doors: '18:30', ends: '22:30', dayStartsAt: '2027-02-20T08:00:00Z',
    doorsAt: null, startsAt: null, endsAt: null, overAt: null,
  };
  const { start: _start, ...plan } = newer;
  const next = withPlan({ date: '2027-02-20', clock, plan: { ...plan, updatedAt: '' } }, { ...was, entryNotes: 'Bring photo ID', was });
  assert.deepEqual(planValues(next), { ...newer, entryNotes: 'Bring photo ID' });
  assert.equal(next.clock?.doorsAt, '2027-02-21T02:30:00.000Z');
});

it('says what the newer value is', () => {
  assert.equal(changedElsewhere('doors', '18:30'), 'Doors changed elsewhere to 6:30 PM.');
  assert.equal(changedElsewhere('entryNotes', 'No bags.'), 'Entry notes changed elsewhere to No bags.');
  assert.equal(changedElsewhere('entrance', null), 'Entrance cleared elsewhere.');
  assert.match(planConflict(['doors', 'entryNotes']), /doors, entry notes\. Open Doors and entry/);
});

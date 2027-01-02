import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withPlan } from '../utils/show-night';
import { catchUpPlan, changedElsewhere, mergePlan, planConflict, planValues, unsavedPlan, type PlanValues } from '../utils/show-plan';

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

  it('leaves the times alone when the show has moved', () => {
    const draft = { ...was, doors: '19:15' };
    const next = catchUpPlan({ draft, was }, { ...newer, doors: null, ends: null }, { moved: true });
    assert.deepEqual([next.draft.doors, next.draft.ends, next.draft.entrance], ['19:15', '22:30', 'South gate']);
    assert.equal(next.was.doors, '19:00');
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
    });
  });

  it('drops times typed for another date, and says nothing changed when nothing did', () => {
    const plan = { ...was, doors: '18:00', entryNotes: null, was, forDate: '2027-02-20' };
    const form = unsavedPlan([plan], was, '2027-03-01');
    assert.deepEqual([form.draft.doors, form.draft.entryNotes, form.changed], ['19:00', null, {}]);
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

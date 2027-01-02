import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALERT_WORDS, alertDraft, alertPlan, alertProblem, alertSave, type AlertFacts } from '../alert-words';

const facts = (over: Partial<AlertFacts> = {}): AlertFacts => ({
  push: true, dailyEmail: false, follows: true, seenArtists: false, presalePrograms: ['Card X', 'Club'],
  quietStart: '22:00', quietEnd: '08:00', tier: 'pro', passShowId: null, show: null, ...over,
});
const show = { id: 'a', title: 'North Coast', muted: true };

describe('alert settings', () => {
  it('save what was read, unchanged', () => {
    const draft = alertDraft(facts({ show }));
    assert.deepEqual([draft.presales, draft.programs, draft.muted], [true, 'Card X, Club', true]);
    assert.equal(alertDraft(facts()).muted, false);
    assert.equal(alertProblem(draft), null);
    assert.deepEqual(alertSave(draft), {
      push: true, dailyEmail: false, follows: true, seenArtists: false, presalePrograms: ['Card X', 'Club'],
      quietStart: '22:00', quietEnd: '08:00',
    });
  });

  it('turning member presales off forgets the programs', () => {
    assert.deepEqual(alertSave({ ...alertDraft(facts()), presales: false }).presalePrograms, []);
  });

  it('say what is missing', () => {
    const draft = alertDraft(facts());
    assert.equal(alertProblem({ ...draft, programs: ' , ' }), ALERT_WORDS.programsMissing);
    assert.equal(alertProblem({ ...draft, programs: 'x'.repeat(61) }), ALERT_WORDS.programsTooMany);
    assert.equal(alertProblem({ ...draft, programs: [...'abcdefghijk'].join() }), ALERT_WORDS.programsTooMany);
    assert.equal(alertProblem({ ...draft, presales: false, programs: '' }), null);
    assert.equal(alertProblem({ ...draft, quietEnd: '' }), ALERT_WORDS.quietMissing);
  });

  it('offer what the plan covers', () => {
    assert.equal(alertPlan(facts()).everything, true);
    const pass = alertPlan(facts({ tier: 'pass', passShowId: 'a', show }));
    assert.deepEqual([pass.everything, pass.text], [false, 'North Coast · Only this performance. Daily email requires Pro.']);
    for (const other of [facts({ tier: 'free' }), facts({ tier: 'pass', passShowId: 'b', show })]) {
      assert.equal(alertPlan(other).text, 'Free Logbook includes browsing in Discover.');
    }
  });
});

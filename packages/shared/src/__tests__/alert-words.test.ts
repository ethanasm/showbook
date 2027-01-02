import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALERT_WORDS, alertDraft, alertPlan, alertProblem, alertSave, alertsLeft, type AlertFacts } from '../alert-words';

const facts = (over: Partial<AlertFacts> = {}): AlertFacts => ({
  push: true, dailyEmail: false, follows: true, seenArtists: false, presalePrograms: ['Card X', 'Club'],
  quietStart: '22:00', quietEnd: '08:00', tier: 'pro', passShowId: null, show: null, ...over,
});
const show = { id: 'a', title: 'North Coast', muted: true };

describe('alert settings', () => {
  it('save only what was changed', () => {
    const draft = alertDraft(facts({ show }));
    assert.deepEqual([draft.presales, draft.programs, draft.muted], [true, 'Card X, Club', true]);
    assert.equal(alertDraft(facts()).muted, false);
    assert.equal(alertProblem(draft), null);
    assert.equal(alertSave({}, draft), null);
    assert.equal(alertSave({ muted: false }, draft), null);
    assert.deepEqual(alertSave({ quietEnd: '09:00', muted: false }, { ...draft, quietEnd: '09:00' }), { quietEnd: '09:00' });
    assert.deepEqual(alertSave({ programs: 'Club' }, { ...draft, programs: 'Club' }), { presalePrograms: ['Club'] });
  });

  it('turning member presales off forgets the programs', () => {
    const changes = { presales: false };
    assert.deepEqual(alertSave(changes, { ...alertDraft(facts()), ...changes }), { presalePrograms: [] });
  });

  it('keep what was changed while a save was running', () => {
    const sent = { follows: false, programs: 'Club' };
    assert.deepEqual(alertsLeft({ follows: false, programs: 'Club, Card X', push: false }, sent), { programs: 'Club, Card X', push: false });
    assert.deepEqual(alertsLeft(sent, sent), {});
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
    assert.match(alertPlan(facts({ tier: 'pass', passShowId: 'b', show })).text!, /^Your pass covers another show/);
    const free = (about: AlertFacts['show']) => alertPlan(facts({ tier: 'free', show: about }));
    assert.deepEqual([free(show).title, free(null).title], ['This performance', 'What to send']);
    assert.equal(free(null).text, 'Free Logbook includes browsing in Discover.');
  });
});

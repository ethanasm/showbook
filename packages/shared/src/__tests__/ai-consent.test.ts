import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_CONSENT, AI_CONSENT_REQUIRED_MESSAGE, aiConsentFooter } from '../ai-consent';

test('the question names both services that get the data', () => {
  assert.match(AI_CONSENT.intro, /Groq/);
  assert.match(AI_CONSENT.langfuse, /Langfuse/);
});

test('the refusal fits an error the app shows whole', () => {
  // friendlyMessage in the app replaces anything longer.
  assert.ok(AI_CONSENT_REQUIRED_MESSAGE.length < 160);
});

test('the footer names the screen the switch is on', () => {
  assert.match(aiConsentFooter('Me'), /in Me\.$/);
});

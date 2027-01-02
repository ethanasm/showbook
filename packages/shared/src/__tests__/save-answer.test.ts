import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSaveUnanswered } from '../utils/save-answer';

test('a dropped line or a gateway page is no answer', () => {
  assert.equal(isSaveUnanswered(new TypeError('Failed to fetch')), true);
  assert.equal(isSaveUnanswered({ message: 'Unable to transform response', data: undefined }), true);
});

test('a refusal from the server is an answer, and so is no error', () => {
  assert.equal(isSaveUnanswered({ data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 } }), false);
  assert.equal(isSaveUnanswered(null), false);
  assert.equal(isSaveUnanswered(undefined), false);
});

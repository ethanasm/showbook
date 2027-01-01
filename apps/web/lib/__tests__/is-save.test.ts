import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSave } from '../is-save';

test('only changes to shows and passes count as saves', () => {
  assert.ok(isSave('mutation', 'shows.create'));
  assert.ok(isSave('mutation', 'pass.claim'));
  assert.ok(!isSave('query', 'shows.list'));
  assert.ok(!isSave('mutation', 'telemetry.logEvent'));
  assert.ok(!isSave('mutation', undefined));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import pino from 'pino';
import { environmentFields, qaMixin } from '../logger';

test('only the live site says production', () => {
  assert.deepEqual(environmentFields({ NODE_ENV: 'production' }), { env: 'production' });
  assert.deepEqual(environmentFields({ NODE_ENV: 'production', APP_STAGE: 'qa' }), { env: 'test', stage: 'qa' });
  for (const NODE_ENV of ['development', 'test'] as const) assert.deepEqual(environmentFields({ NODE_ENV }), { env: 'test' });
});

test('lines about a listed account are marked, wherever its id was given', () => {
  const lines: Record<string, unknown>[] = [];
  const logger = pino({ mixin: qaMixin('qa-1, qa-2') }, { write: (line: string) => void lines.push(JSON.parse(line)) });
  logger.info({ userId: 'qa-1' });
  logger.child({ userId: 'qa-2' }).error({ err: new Error('x') });
  logger.info({ userId: 'someone' });
  logger.info('no one');
  assert.deepEqual(lines.map((line) => line.qa), [true, true, undefined, undefined]);
  assert.equal(qaMixin(undefined), undefined);
});

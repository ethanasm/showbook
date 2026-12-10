/**
 * UNBATCHED_TRPC_PROCEDURES (in @showbook/shared) is a list of path
 * strings. A renamed procedure would silently drop back into the batch, so
 * pin every entry to a real query on the app router.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { UNBATCHED_TRPC_PROCEDURES } from '@showbook/shared';
import { appRouter } from '../root';

describe('UNBATCHED_TRPC_PROCEDURES', () => {
  it('names existing query procedures on appRouter', () => {
    const procedures = appRouter._def.procedures as unknown as Record<string, { _def: { type: string } } | undefined>;
    for (const path of UNBATCHED_TRPC_PROCEDURES) {
      const proc = procedures[path];
      assert.ok(proc, `${path} is not a procedure on appRouter`);
      assert.equal(proc._def.type, 'query', `${path} should be a query`);
    }
  });
});

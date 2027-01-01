import { expect, test } from '@playwright/test';
import { loseDatabase, runJob } from './stack.mjs';

/**
 * Each queue's worker asks the database for work every two seconds. One failed
 * question once ended that worker for good, with the website still up.
 */
test('the job workers outlive a database outage', async () => {
  await loseDatabase(5_000);
  for (const job of ['shows/nightly', 'push/deliver']) expect((await runJob(job)).state, job).toBe('completed');
});

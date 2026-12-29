import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

// The prod image can't load Playwright, and the nightly ingest imports this
// package even when no venue is scraped. A top-level value import breaks it.
test('playwright is only imported as a type or lazily', () => {
  const src = path.join(__dirname, '..');
  for (const file of readdirSync(src).filter((f) => f.endsWith('.ts'))) {
    const offending = readFileSync(path.join(src, file), 'utf8')
      .split('\n')
      .filter((line) => /^(import|export)\s+(?!type\b).*['"]playwright/.test(line));
    assert.deepEqual(offending, [], file);
  }
});

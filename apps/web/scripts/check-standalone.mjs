/**
 * Fails the build when `.next/standalone` (what the prod image ships) lacks a
 * file the server opens by path at runtime. Next only traces imports, so such
 * a file goes missing silently and first shows up as a prod error.
 */
import { existsSync, globSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.join(here, '../../..');
const standalone = path.join(here, '../.next/standalone');

// Keep in step with `outputFileTracingIncludes` in next.config.ts.
const REQUIRED = [
  'node_modules/.pnpm/mcp-budget-governor@*/node_modules/mcp-budget-governor/sql/mcpbg.sql',
];

const problems = [];
let checked = 0;
for (const pattern of REQUIRED) {
  // Every installed version, so a second one can't hide behind the first.
  const files = globSync(pattern, { cwd: workspace });
  if (files.length === 0) problems.push(`${pattern} (not installed; update this list)`);
  for (const file of files) {
    checked += 1;
    if (!existsSync(path.join(standalone, file))) problems.push(file);
  }
}
if (problems.length > 0) {
  console.error('check-standalone: the prod image would be missing these runtime files:');
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('Add them to outputFileTracingIncludes in apps/web/next.config.ts.');
  process.exit(1);
}
console.log(`check-standalone: ${checked} runtime file(s) present`);

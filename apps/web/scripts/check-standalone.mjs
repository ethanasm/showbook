/**
 * Fails the build when `.next/standalone` (what the prod image ships) lacks a
 * file the server opens by path at runtime. Next only traces imports, so such
 * a file goes missing silently and first shows up as a prod error.
 */
import { existsSync, globSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const standalone = path.join(path.dirname(fileURLToPath(import.meta.url)), '../.next/standalone');

// Keep in step with `outputFileTracingIncludes` in next.config.ts.
const REQUIRED = [
  'node_modules/.pnpm/mcp-budget-governor@*/node_modules/mcp-budget-governor/sql/mcpbg.sql',
];

if (!existsSync(standalone)) {
  console.error(`check-standalone: ${standalone} does not exist; did \`next build\` run?`);
  process.exit(1);
}
const missing = REQUIRED.filter((pattern) => globSync(pattern, { cwd: standalone }).length === 0);
if (missing.length > 0) {
  console.error('check-standalone: the prod image would be missing these runtime files:');
  for (const pattern of missing) console.error(`  ${pattern}`);
  console.error('Add them to outputFileTracingIncludes in apps/web/next.config.ts.');
  process.exit(1);
}
console.log(`check-standalone: ${REQUIRED.length} runtime file(s) present`);

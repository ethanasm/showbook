#!/usr/bin/env node
// Prints the verify-integration matrix from .github/workflows/ci.yml, one
// entry per line. Lets CI check the hand-written matrix against the source
// of truth without a YAML dependency:
//
//   node scripts/ci-integration-matrix.mjs projects   # @showbook/api ...
//   node scripts/ci-integration-matrix.mjs names      # api jobs-mcp-web
//
// The verify-static job compares `projects` with
// `nx show projects --with-target test:integration:coverage`, and the
// Verify + Coverage job uses `names` to require one coverage tarball per
// matrix entry.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const field = process.argv[2];
if (field !== 'projects' && field !== 'names') {
  console.error('Usage: ci-integration-matrix.mjs <projects|names>');
  process.exit(2);
}

const workflow = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
const job = workflow.split(/^ {2}verify-integration:\n/m)[1]?.split(/^ {2}\S/m)[0];
if (!job) {
  console.error('ci-integration-matrix: no verify-integration job in ci.yml');
  process.exit(1);
}

const entries = [...job.matchAll(/- \{ name: ([\w-]+), project: "?([^"}\s]+)"? \}/g)].map(
  ([, name, project]) => ({ name, project }),
);
if (entries.length === 0) {
  console.error('ci-integration-matrix: verify-integration has no `- { name, project }` entries');
  process.exit(1);
}

for (const entry of entries) {
  // An entry can hold several comma-separated projects.
  console.log(field === 'projects' ? entry.project.split(',').join('\n') : entry.name);
}

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type {
  Reporter,
  FullConfig,
  Suite,
  TestCase,
  TestResult,
  FullResult,
  TestError,
} from '@playwright/test/reporter';

interface FailureInfo {
  title: string;
  location?: string;
  message: string;
  stdout: string;
  stderr: string;
}

const STATUS_TAG: Record<string, string> = {
  passed: 'PASS',
  failed: 'FAIL',
  timedOut: 'TIME',
  skipped: 'SKIP',
  interrupted: 'INTR',
};

function chunksToString(chunks: ReadonlyArray<string | Buffer> | undefined) {
  if (!chunks || chunks.length === 0) return '';
  return chunks
    .map((c) => (typeof c === 'string' ? c : c.toString('utf8')))
    .join('');
}

function indent(text: string, prefix = '    ') {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

class ProgressReporter implements Reporter {
  private total = 0;
  private completed = 0;
  private failed = 0;
  private skipped = 0;
  private startedAt = 0;
  private failures: FailureInfo[] = [];
  private rootDir = '';
  private workers = 1;
  // Per "<project>|<file>": each test's final-attempt duration and status.
  // Feeds scripts/e2e-timings-refresh.mjs, which turns CI runs into the
  // shard planner's cost estimates (apps/web/tests/shard-timings.json).
  // Final attempt only, so a flaky file's retries don't inflate its cost.
  private fileTimings = new Map<string, Map<string, { durationMs: number; skipped: boolean }>>();

  printsToStdio() {
    return true;
  }

  onBegin(config: FullConfig, suite: Suite) {
    this.rootDir = config.rootDir;
    this.workers = config.workers;
    this.total = suite.allTests().length;
    this.startedAt = Date.now();
    process.stdout.write(`Running ${this.total} tests\n`);
  }

  onTestEnd(test: TestCase, result: TestResult) {
    this.completed += 1;
    const status = result.status;
    const fileKey = `${test.parent.project()?.name ?? ''}|${path.relative(this.rootDir, test.location.file)}`;
    const ft = this.fileTimings.get(fileKey) ?? new Map();
    ft.set(test.id, { durationMs: result.duration, skipped: status === 'skipped' });
    this.fileTimings.set(fileKey, ft);
    // Periodic flush: a shard killed by the job timeout never reaches
    // onEnd, and those slow shards are the ones the estimates need most.
    if (this.completed % 25 === 0) this.writeTimings();
    if (status === 'failed' || status === 'timedOut') {
      this.failed += 1;
      const titlePath = test.titlePath().filter(Boolean);
      const title = titlePath.join(' › ');
      const message = result.error?.message ?? result.error?.value ?? 'unknown error';
      const location = test.location
        ? `${test.location.file}:${test.location.line}`
        : undefined;
      this.failures.push({
        title,
        location,
        message,
        stdout: chunksToString(result.stdout),
        stderr: chunksToString(result.stderr),
      });
    } else if (status === 'skipped') {
      this.skipped += 1;
    }
    const tag = STATUS_TAG[status] ?? status.toUpperCase();
    process.stdout.write(
      `[${tag}] Executing ${this.completed} of ${this.total} tests (${this.failed} failed)\n`,
    );
  }

  private writeTimings() {
    try {
      const outDir = path.resolve(__dirname, '..', '..', 'test-results');
      mkdirSync(outDir, { recursive: true });
      const files = Object.fromEntries(
        [...this.fileTimings].map(([k, tests]) => {
          const all = [...tests.values()];
          return [
            k,
            {
              tests: all.length,
              durationMs: Math.round(all.reduce((sum, t) => sum + t.durationMs, 0)),
              skipped: all.filter((t) => t.skipped).length,
            },
          ];
        }),
      );
      writeFileSync(
        path.join(outDir, 'shard-timings.json'),
        JSON.stringify({ workers: this.workers, wallMs: Date.now() - this.startedAt, files }, null, 2),
      );
    } catch {
      // Best-effort; only feeds the shard planner's estimates.
    }
  }

  onError(error: TestError) {
    const msg = error.message ?? error.value ?? 'unknown error';
    process.stdout.write(`[ERR ] ${msg}\n`);
  }

  onEnd(result: FullResult) {
    const elapsedMs = Date.now() - this.startedAt;
    const elapsed = (elapsedMs / 1000).toFixed(1);

    if (this.failures.length > 0) {
      process.stdout.write(`\n${this.failures.length} failure(s):\n`);
      for (const f of this.failures) {
        process.stdout.write(`\n  ✗ ${f.title}\n`);
        if (f.location) process.stdout.write(`    at ${f.location}\n`);
        process.stdout.write(`${indent(f.message.trimEnd())}\n`);
        if (f.stdout.trim()) {
          process.stdout.write(`    --- stdout ---\n${indent(f.stdout.trimEnd())}\n`);
        }
        if (f.stderr.trim()) {
          process.stdout.write(`    --- stderr ---\n${indent(f.stderr.trimEnd())}\n`);
        }
      }
    }

    const passed = this.completed - this.failed - this.skipped;
    process.stdout.write(
      `\nDone: ${this.completed}/${this.total} in ${elapsed}s — ` +
        `${passed} passed, ${this.failed} failed, ${this.skipped} skipped ` +
        `(${result.status})\n`,
    );

    this.writeTimings();
    const outDir = path.resolve(__dirname, '..', '..', 'test-results');

    // Dump a structured failure summary so CI can post it as a PR comment
    // (see .github/workflows/ci.yml — the webhook delivery for PR comments
    // includes the body, so this is how E2E failures reach the
    // PR-watching session without a manual paste).
    if (this.failures.length > 0) {
      try {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(
          path.join(outDir, 'failures.json'),
          JSON.stringify({ failures: this.failures }, null, 2),
        );
      } catch {
        // Best-effort; the human-readable summary above is the source of truth.
      }
    }
  }
}

export default ProgressReporter;

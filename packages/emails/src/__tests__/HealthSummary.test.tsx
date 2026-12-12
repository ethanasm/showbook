import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderHealthSummary } from '../render';
import type { HealthSummaryProps } from '../HealthSummary';

const APP = 'https://showbook.example';
const RUN_AT = new Date('2026-05-03T11:00:00Z');

const baseProps: HealthSummaryProps = {
  status: 'ok',
  runAt: RUN_AT,
  appUrl: APP,
  checks: [
    { name: 'database', status: 'ok', summary: 'Postgres reachable' },
    { name: 'pgboss_queue', status: 'ok', summary: 'Queue healthy' },
  ],
};

describe('renderHealthSummary', () => {
  it('renders OK summary with passing checks', async () => {
    const html = await renderHealthSummary(baseProps);
    assert.match(html, /<html[^>]*>/i);
    assert.match(html, /Showbook/);
    // Passing checks collapse into one quiet line under the verdict.
    assert.match(html, /Everything is healthy\./);
    assert.match(html, /Also fine:<\/span> database and job queue\./);
  });

  it('shows failing section when checks fail', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        {
          name: 'database',
          status: 'fail',
          summary: 'Postgres unreachable: ECONNREFUSED',
          detail: { error: 'ECONNREFUSED' },
        },
        { name: 'pgboss_queue', status: 'ok', summary: 'Queue healthy' },
      ],
    });
    assert.match(html, /Failing/);
    assert.match(html, /unreachable/);
    assert.match(html, /Also fine/);
  });

  it('shows unknown section when Axiom checks were skipped', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'unknown',
      checks: [
        { name: 'failed_jobs', status: 'unknown', summary: 'Axiom query token unset — skipped' },
        { name: 'database', status: 'ok', summary: 'Postgres reachable' },
      ],
    });
    assert.match(html, /wasn(?:'|&#x27;)t checked/);
    assert.match(html, /AXIOM_QUERY_TOKEN/);
  });

  it('renders detail JSON inline when small enough', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      checks: [
        {
          name: 'failed_jobs',
          status: 'fail',
          summary: '2 job failures in last 24h',
          detail: { failures: [{ job: 'shows/nightly', jobId: 'a' }] },
        },
      ],
      status: 'fail',
    });
    assert.match(html, /shows\/nightly/);
  });

  it('renders LLM preamble paragraphs when provided', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      preamble:
        'shows/nightly failed twice overnight; check job.failed events.\n\nQueue is healthy otherwise.',
    });
    assert.match(html, /shows\/nightly failed twice/);
    assert.match(html, /Queue is healthy otherwise/);
  });

  it('falls back to count line when preamble is null', async () => {
    const html = await renderHealthSummary({ ...baseProps, preamble: null });
    assert.match(html, /2 fine/);
  });

  it('renders the CI Health section with per-job detail', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        { name: 'database', status: 'ok', summary: 'Postgres reachable' },
        {
          name: 'ci_health',
          status: 'fail',
          summary: '1/2 CI workflows failing on main: Deploy',
          detail: {
            ci: {
              repo: 'ethanasm/showbook',
              branch: 'main',
              runs: [
                {
                  workflowName: 'CI',
                  runNumber: 42,
                  status: 'completed',
                  conclusion: 'success',
                  branch: 'main',
                  commitSha: 'abc1234',
                  title: 'fix things',
                  url: 'https://github.com/o/r/actions/runs/101',
                  jobs: [
                    { name: 'build', status: 'completed', conclusion: 'success', url: null },
                    { name: 'e2e', status: 'completed', conclusion: 'success', url: null },
                  ],
                },
                {
                  workflowName: 'Deploy',
                  runNumber: 7,
                  status: 'completed',
                  conclusion: 'failure',
                  branch: 'main',
                  commitSha: 'def5678',
                  title: 'deploy prod',
                  url: 'https://github.com/o/r/actions/runs/200',
                  jobs: [
                    { name: 'deploy', status: 'completed', conclusion: 'failure', url: null },
                  ],
                },
              ],
            },
          },
        },
      ],
    });
    assert.match(html, /CI on main/);
    // The failing workflow renders with its jobs; the passing one collapses
    // into the "also fine" line without its job list.
    assert.match(html, /Deploy #7/);
    assert.match(html, />\s*deploy\s*</);
    assert.match(html, /the CI workflow/);
    assert.doesNotMatch(html, />\s*build\s*</);
    // Hero headline counts CI as a failure even though it's rendered in
    // its own section rather than the generic Failing bucket.
    assert.match(html, /1 failing/);
  });

  it('renders the CI section even when the detail payload is missing', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'warn',
      checks: [
        {
          name: 'ci_health',
          status: 'warn',
          summary: 'GitHub API query failed: github http 500',
        },
      ],
    });
    assert.match(html, /GITHUB_HEALTH_TOKEN/);
    assert.match(html, /github http 500/);
  });

  // Datebook light palette: each status badge pairs a fill with a label
  // colour that clears 4.5:1. Pinned so a palette edit can't silently drop
  // a badge under the contrast floor.
  it('renders one status treatment per problem and counts that add up', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        { name: 'database', status: 'fail', summary: 'down' },
        { name: 'error_volume', status: 'warn', summary: 'high' },
        { name: 'failed_jobs', status: 'unknown', summary: 'skipped' },
        { name: 'pgboss_queue', status: 'ok', summary: 'fine' },
      ],
    });
    assert.match(html, /color:#A61F2A[^>]*>Failing</); // fail
    assert.match(html, /color:#8A6A00[^>]*>Needs a look</); // warn
    assert.match(html, /Postgres is down\./); // verdict leads
    assert.match(html, /1 not checked/);
    assert.match(html, /1 fine/);
  });

  it('declares a light-only colour scheme with no dark-palette leftovers', async () => {
    const html = await renderHealthSummary(baseProps);
    assert.match(html, /<meta name="color-scheme" content="light only"/);
    assert.doesNotMatch(html, /#0C0C0C|rgba\(245,245,243/);
  });

  it('puts the database first and explains the refused connection in plain words', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        { name: 'error_volume', status: 'fail', summary: '90 error logs in last 24h' },
        {
          name: 'database',
          status: 'fail',
          summary: 'Postgres unreachable: connect ECONNREFUSED 127.0.0.1:5434',
        },
      ],
    });
    assert.match(html, /Postgres is down and error logs are over the limit\./);
    assert.match(html, /127\.0\.0\.1:5434 refused the connection/);
    assert.match(html, /pnpm prod:up/);
    assert.ok(html.indexOf('Postgres unreachable') < html.indexOf('90 error logs'));
  });

  it('never prints raw detail JSON', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        {
          name: 'failed_jobs',
          status: 'fail',
          summary: '3 job failures in last 24h',
          detail: {
            failures: [
              { job: 'shows/nightly', jobId: 'a' },
              { job: 'shows/nightly', jobId: 'b' },
              { job: 'backfill/venue-photos', jobId: 'c' },
            ],
          },
        },
      ],
    });
    assert.match(html, /Most failures: shows\/nightly \(2\), backfill\/venue-photos \(1\)/);
    assert.doesNotMatch(html, /jobId/);
  });

  it('words a warn-only run as nothing down', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'warn',
      checks: [
        { name: 'stalled_scrapes', status: 'warn', summary: '2 scrape runs stuck > 1h' },
        { name: 'database', status: 'ok', summary: 'Postgres reachable' },
      ],
    });
    assert.match(html, /Nothing is down, but venue scrapes needs a look\./);
    assert.match(html, /1 needs a look/);
  });

  it('words an unknown-only run and says how to turn the check on', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'unknown',
      checks: [
        { name: 'ci_health', status: 'unknown', summary: 'GitHub token unset — skipped' },
        { name: 'database', status: 'ok', summary: 'Postgres reachable' },
      ],
    });
    assert.match(html, /Nothing is failing, but 1 check couldn/);
    assert.match(html, /set GITHUB_HEALTH_TOKEN to run it/);
  });

  it('treats a cancelled workflow as a note, not a failure', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'warn',
      checks: [
        {
          name: 'ci_health',
          status: 'warn',
          summary: '1/1 CI workflow need attention on main: Deploy',
          detail: {
            ci: {
              repo: 'o/r',
              branch: 'main',
              runs: [
                {
                  workflowName: 'Deploy',
                  runNumber: 9,
                  status: 'completed',
                  conclusion: 'cancelled',
                  branch: 'main',
                  commitSha: 'abc1234',
                  title: null,
                  url: 'https://github.com/o/r/actions/runs/9',
                  jobs: [],
                },
              ],
            },
          },
        },
      ],
    });
    assert.match(html, /Deploy #9<\/a>(?:\s|<!-- -->)*was cancelled/);
    assert.doesNotMatch(html, />Failing</);
  });
});

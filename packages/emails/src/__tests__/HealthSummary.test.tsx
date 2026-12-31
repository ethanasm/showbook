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

describe('renderHealthSummary spend section', () => {
  it('is left out when no spend is passed', async () => {
    const html = await renderHealthSummary(baseProps);
    assert.ok(!html.includes('Paid API spend'));
  });

  it('shows the total, the top users and who hit the cap', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      spend: {
        day: '2026-05-02',
        totalUsd: 3.456,
        systemUsd: 0.2,
        capUsd: 2,
        topUsers: [
          { label: 'alice@example.com', spentUsd: 2 },
          { label: 'bob@example.com', spentUsd: 1.256 },
        ],
        capReached: ['alice@example.com'],
      },
    });
    const text = html.replace(/<!-- -->/g, '');
    assert.ok(text.includes('Paid API spend, 2026-05-02 (UTC)'));
    assert.ok(text.includes('$3.46 in total'));
    assert.ok(text.includes('$0.20 of it from background jobs'));
    assert.ok(text.includes('The cap is $2.00 per user per day'));
    assert.ok(text.includes('$2.00'));
    assert.ok(text.includes('alice@example.com'));
    assert.ok(text.includes('$1.26'));
    assert.ok(text.includes('bob@example.com'));
    assert.ok(/Hit the cap:<\/span>\s*alice@example\.com\./.test(text));
  });

  it('says so when nobody spent and nobody hit the cap', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      spend: { day: '2026-05-02', totalUsd: 0, systemUsd: 0, capUsd: 2, topUsers: [], capReached: [] },
    });
    const text = html.replace(/<!-- -->/g, '');
    assert.ok(text.includes('$0.00 in total'));
    assert.ok(text.includes('No user spent anything.'));
    assert.ok(/Hit the cap:<\/span>\s*nobody\./.test(text));
  });
});

describe('renderHealthSummary', () => {
  it('shows how many accounts have a test purchase when that is fine too', async () => {
    const test = { name: 'test_purchases', status: 'ok' as const, summary: '1 account with a running test purchase' };
    const html = await renderHealthSummary({ ...baseProps, checks: [...baseProps.checks, test] });
    assert.match(html, /Also fine:<\/span> database, job queue and 1 account with a running test purchase\./);
  });

  it('explains test purchases above the usual number, but not when they could not be counted', async () => {
    const tile = (summary: string) =>
      renderHealthSummary({ ...baseProps, checks: [{ name: 'test_purchases', status: 'warn', summary }] });
    const many = await tile('3 accounts with a running test purchase');
    assert.match(many, /3 accounts with a running test purchase/);
    assert.match(many, /Normal while testing/);
    assert.ok(!(await tile('Could not query user_subscriptions: no table')).includes('Normal while testing'));
  });

  it('renders OK summary with passing checks', async () => {
    const html = await renderHealthSummary(baseProps);
    assert.match(html, /<html[^>]*>/i);
    assert.match(html, /Showbook/);
    // Passing checks collapse into one quiet line under the verdict.
    assert.match(html, /Everything is healthy\./);
    assert.match(html, /Also fine:<\/span> database and job queue\./);
  });

  it('shows a failing check as a tile and collapses the passing one', async () => {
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
    assert.match(html, />Failing</);
    assert.match(html, /Postgres unreachable/);
    assert.match(html, /Also fine:<\/span> job queue\./);
  });

  it('explains a skipped Axiom check and how to turn it on', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'unknown',
      checks: [
        { name: 'failed_jobs', status: 'unknown', summary: 'Axiom query token unset — skipped' },
        { name: 'database', status: 'ok', summary: 'Postgres reachable' },
      ],
    });
    assert.match(html, /wasn(?:'|&#x27;)t checked: set AXIOM_QUERY_TOKEN to run it\./);
  });

  it('names the failing job from the detail payload', async () => {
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

  it('shows the counts line when there is no preamble', async () => {
    const html = await renderHealthSummary({ ...baseProps, preamble: null });
    assert.match(html, /2 fine/);
  });

  it('renders a failing CI run with its jobs and collapses passing workflows', async () => {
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
    // The counts include CI alongside the other checks.
    assert.match(html, /1 failing/);
    assert.match(html, /1 fine/);
  });

  it('explains a GitHub query failure when CI has no detail', async () => {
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
    assert.match(html, /Couldn(?:'|&#x27;)t query GitHub/);
    assert.match(html, /github http 500/);
    assert.match(html, /GITHUB_HEALTH_REPO/);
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
    assert.match(html, /docker start showbook-prod-db/);
    assert.doesNotMatch(html, /prod:up/);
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
              { job: 'shows/nightly', jobId: 'a', msg: 'setlist.fm 429' },
              { job: 'shows/nightly', jobId: 'b', msg: 'older message' },
              { job: 'backfill/venue-photos', jobId: 'c' },
            ],
          },
        },
      ],
    });
    // Newest message per job, then the count.
    assert.match(html, /shows\/nightly \(2\): setlist\.fm 429; backfill\/venue-photos \(1\)/);
    assert.doesNotMatch(html, /older message/);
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
    assert.match(html, /Nothing is down, but 1 check needs a look: venue scrapes\./);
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

  for (const [shape, detail, claim, verdict] of [
    [
      'failures',
      { failed: 8, active_stuck: 0, active_total: 1, retry: 0, topQueues: [{ name: 'shows/nightly', failed: 6 }] },
      /8 jobs failed in the last 24 hours/,
      /Jobs are failing in the queue\./,
    ],
    [
      'stuck only',
      { failed: 0, active_stuck: 2, active_total: 2, retry: 0, topQueues: [] },
      /2 active jobs are stuck/,
      /Jobs are stuck in the queue\./,
    ],
    [
      'retries only',
      { failed: 0, active_stuck: 0, active_total: 0, retry: 7 },
      /7 jobs are waiting to retry/,
      null,
    ],
  ] as const) {
    it(`describes a job-queue problem with ${shape}`, async () => {
      const status = verdict ? 'fail' : 'warn';
      const html = await renderHealthSummary({
        ...baseProps,
        status,
        checks: [{ name: 'pgboss_queue', status, summary: 'raw summary', detail }],
      });
      assert.match(html, claim);
      if (verdict) assert.match(html, verdict);
      assert.doesNotMatch(html, /0 jobs failed/);
    });
  }

  it('sums error-log rows that share an event', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'warn',
      checks: [
        {
          name: 'error_volume',
          status: 'warn',
          summary: '30 error logs in last 24h (top: a.retry)',
          detail: {
            total: 30,
            top: [
              { event: 'a.retry', component: 'api', cnt: 12 },
              { event: 'a.retry', component: 'jobs', cnt: 10 },
              { event: 'b.failed', component: 'jobs', cnt: 8 },
            ],
          },
        },
      ],
    });
    assert.match(html, /Most common: a\.retry \(22\), b\.failed \(8\)/);
  });

  it('names every failing external API with its proper name', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        {
          name: 'external_apis',
          status: 'fail',
          summary: '4/4 external APIs failing',
          detail: {
            perApi: {
              ticketmaster: { ok: false, error: 'x'.repeat(200) },
              setlistfm: { ok: false, error: 'HTTP 503' },
              groq: { ok: false, error: 'HTTP 401' },
              resend: { ok: false, error: 'fetch failed' },
            },
          },
        },
      ],
    });
    assert.match(html, /setlist\.fm: HTTP 503/);
    assert.match(html, /Resend: fetch failed/);
  });

  it('explains an Axiom query failure as a check that did not run', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'warn',
      checks: [{ name: 'error_volume', status: 'warn', summary: 'Axiom query failed: HTTP 502' }],
    });
    assert.match(html, /Couldn(?:'|&#x27;)t query Axiom/);
    assert.match(html, /HTTP 502/);
    assert.match(html, /Axiom is reachable/);
  });

  it('renders a check missing from the copy table from its name', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [{ name: 'disk_space', status: 'fail', summary: 'Disk 97% full' }],
    });
    assert.match(html, /Disk space is failing\./);
    assert.match(html, /Disk 97% full/);
  });

  it('caps the verdict at two clauses when more than three checks fail', async () => {
    const names = ['database', 'pgboss_queue', 'missed_schedules', 'failed_jobs'];
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: names.map((name) => ({ name, status: 'fail' as const, summary: 'broken' })),
    });
    assert.match(html, /Postgres is down, jobs are failing in the queue and 2 more checks are failing\./);
    assert.match(html, /4 failing/);
  });

  it('says so when no checks ran', async () => {
    const html = await renderHealthSummary({ ...baseProps, status: 'unknown', checks: [] });
    assert.match(html, /No checks reported this run\./);
  });

  it('orders tiles by severity, then root cause first', async () => {
    const html = await renderHealthSummary({
      ...baseProps,
      status: 'fail',
      checks: [
        { name: 'error_volume', status: 'warn', summary: 'WARN-ROW' },
        { name: 'ci_health', status: 'fail', summary: 'CI-ROW' },
        { name: 'database', status: 'fail', summary: 'DB-ROW' },
      ],
    });
    const db = html.indexOf('DB-ROW');
    const ci = html.indexOf('CI-ROW');
    const warn = html.indexOf('WARN-ROW');
    assert.ok(db > 0 && db < ci && ci < warn);
  });
});

import * as React from 'react';
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';

export type HealthCheckStatus = 'ok' | 'warn' | 'fail' | 'unknown';

export interface HealthCheckSummaryRow {
  name: string;
  status: HealthCheckStatus;
  summary: string;
  detail?: Record<string, unknown>;
}

/**
 * Yesterday's paid-API spend (Google Places, Groq) for the operator. Not a
 * check: it has no pass or fail, it is the daily cost readout.
 */
export interface HealthSpendSummary {
  /** The UTC day the figures cover, `YYYY-MM-DD`. */
  day: string;
  /** Every user's spend plus background jobs'. */
  totalUsd: number;
  /** The part of the total spent by background jobs. */
  systemUsd: number;
  /** The per-user daily cap. */
  capUsd: number;
  /** Highest spenders first; the caller sends at most five. */
  topUsers: ReadonlyArray<{ label: string; spentUsd: number }>;
  /** Everyone whose spend meter refused a call that day. */
  capReached: ReadonlyArray<string>;
}

export interface HealthSummaryProps {
  status: HealthCheckStatus;
  checks: ReadonlyArray<HealthCheckSummaryRow>;
  runAt: Date;
  appUrl: string;
  /** Optional 1–2 paragraph LLM-generated triage opener. Falls back to
   *  the deterministic count line when null. Paragraphs separated by a
   *  blank line, max 90 words (enforced upstream). */
  preamble?: string | null;
  /** Yesterday's spend. Omitted or null leaves the section out. */
  spend?: HealthSpendSummary | null;
}

function usd(amount: number): string {
  return '$' + amount.toFixed(2);
}

// Datebook light tokens (docs/specs/design-system.md). Email has no dark
// theme. Every text colour clears 4.5:1 on both bg and surface; the worst
// case is accentStrong on surface at 4.7:1. `faint` is only used for the
// "not checked" dot, which always sits beside words that say the same.
// The roles are swapped on purpose: the canvas is `surface` and the card is
// `bg`, so the white card reads as the page inside a grey mail client.
const C = {
  bg: '#FFFFFF',
  surface: '#F6F7F9',
  ink: '#14151A',
  muted: '#5E6370',
  faint: '#9299A6',
  accent: '#FFD166',
  accentText: '#1A1408',
  accentStrong: '#8A6A00',
  positive: '#17694A',
  danger: '#A61F2A',
} as const;

// Datebook radii: rows and tiles, cards, buttons.
const R = {
  md: '18px',
  lg: '24px',
  pill: '999px',
} as const;

// Figtree is the app's one family; no mail client ships it, so it heads a
// system sans stack. Monospace is for commit SHAs only.
const FONT_STACK =
  "'Figtree', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

// One status treatment everywhere: a coloured dot and a sentence-case word.
const STATUS: Record<HealthCheckStatus, { word: string; color: string; dot: string }> = {
  fail: { word: 'Failing', color: C.danger, dot: C.danger },
  warn: { word: 'Needs a look', color: C.accentStrong, dot: C.accentStrong },
  unknown: { word: 'Not checked', color: C.muted, dot: C.faint },
  ok: { word: 'Fine', color: C.positive, dot: C.positive },
};

const SEVERITY: Record<HealthCheckStatus, number> = { fail: 0, warn: 1, unknown: 2, ok: 3 };

// Within a severity, root causes first: a database outage explains most
// other failures, so it leads.
const PRIORITY = [
  'database',
  'cost_meter',
  'critical_events',
  'backup',
  'pgboss_queue',
  'missed_schedules',
  'failed_jobs',
  'external_apis',
  'data_freshness',
  'ci_health',
  'stalled_scrapes',
  'test_purchases',
  'error_volume',
];

const AXIOM_CHECKS = new Set(['failed_jobs', 'error_volume', 'critical_events', 'backup']);

const API_NAMES: Record<string, string> = {
  ticketmaster: 'Ticketmaster',
  setlistfm: 'setlist.fm',
  groq: 'Groq',
  resend: 'Resend',
};

interface CheckCopy {
  /** Sentence-case name shown on the tile. */
  label: string;
  /** Clause for the verdict when this check fails. */
  down: string;
  /** What to do next when this check fails or warns. */
  fix: string;
}

// Copy for the checks in packages/jobs/src/health-check/checks.ts. A check
// not listed here still renders, from its name and summary.
const COPY: Record<string, CheckCopy> = {
  database: {
    label: 'Database',
    down: 'Postgres is down',
    fix: 'Check that the showbook-prod-db container is running: docker start showbook-prod-db.',
  },
  cost_meter: {
    label: 'Cost meter',
    down: 'the cost meter is down',
    fix: 'Look up budget.schema_init_failed and spend.meter_unavailable in Axiom.',
  },
  backup: {
    label: 'Database backup',
    down: "the database wasn't backed up",
    fix: "Read the backup script's log on the server and run it again by hand.",
  },
  critical_events: {
    label: 'Critical events',
    down: 'critical events were logged',
    fix: 'Look up the events in Axiom. A limit.warning line names the provider limit and how much is used.',
  },
  pgboss_queue: {
    label: 'Job queue',
    down: 'jobs are failing in the queue',
    fix: "Look up the top queue's failures in Axiom.",
  },
  missed_schedules: {
    label: 'Scheduled jobs',
    down: "scheduled jobs didn't run",
    fix: "The schedule didn't fire. Check the job's row in pgboss.schedule, and Axiom for pgboss.stopped around its window.",
  },
  failed_jobs: {
    label: 'Job runs',
    down: 'jobs failed in the last day',
    fix: "Look up each job's error in Axiom.",
  },
  external_apis: {
    label: 'External APIs',
    down: 'external APIs are failing',
    fix: "Check the provider's status page and that its API key is still valid.",
  },
  data_freshness: {
    label: 'New announcements',
    down: 'no new announcements are arriving',
    fix: 'Check that the discover ingest job is running and Ticketmaster is reachable.',
  },
  ci_health: {
    label: 'CI',
    down: 'CI is failing',
    fix: 'Open the failing run for its logs.',
  },
  stalled_scrapes: {
    label: 'Venue scrapes',
    down: 'venue scrapes are stuck',
    fix: 'Check the scraper logs in Axiom for the stuck runs.',
  },
  test_purchases: {
    label: 'Test purchases',
    down: 'too many accounts have a test purchase',
    fix: "Normal while testing or during App Review. Otherwise look up who they are: the sandbox rows for app_store in user_subscriptions.",
  },
  error_volume: {
    label: 'Error logs',
    down: 'error logs are over the limit',
    fix: 'Look up the most common events in Axiom.',
  },
};

function copyFor(name: string): CheckCopy {
  const known = COPY[name];
  if (known) return known;
  const label = capitalise(name.replace(/_/g, ' '));
  return { label, down: `${label.toLowerCase()} is failing`, fix: '' };
}

// ── Text helpers ───────────────────────────────────────────────────────

function capitalise(s: string): string {
  return s.length > 0 ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** "a", "a and b", "a, b and c". */
function joinAnd(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Lower-case a label for mid-sentence use, keeping a leading acronym. */
function inSentence(label: string): string {
  return /^[A-Z]{2}/.test(label) ? label : label[0]!.toLowerCase() + label.slice(1);
}

/** Plain words for the socket errors Node puts in check summaries. Anything
 *  else passes through as the raw message. */
function humanise(err: string): string {
  const refused = /(?:connect )?ECONNREFUSED (\S+)/.exec(err);
  if (refused) return `${refused[1]} refused the connection`;
  const notFound = /(?:getaddrinfo )?ENOTFOUND (\S+)/.exec(err);
  if (notFound) return `${notFound[1]} could not be found`;
  if (/ETIMEDOUT/.test(err)) return 'The connection timed out';
  if (/ECONNRESET/.test(err)) return 'The connection was reset';
  return err;
}

function clip(s: string, max = 160): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

function formatRunAt(d: Date): string {
  return d.toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function splitPreamble(text: string): string[] {
  return text
    .split(/\n{2,}|\r\n\r\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .slice(0, 2);
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function asRecords(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : [];
}

/** "a (3), b (1)" from name/count pairs, biggest first, at most three. */
function topCounts(pairs: ReadonlyArray<[string, number]>): string {
  return [...pairs]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, n]) => `${name} (${n})`)
    .join(', ');
}

// ── What, evidence, next step ──────────────────────────────────────────

interface Problem {
  what: string;
  evidence: string | null;
  fix: string | null;
}

/** Split "Postgres unreachable: connect ECONNREFUSED …" into the claim and
 *  its evidence. Only splits on a colon that comes before any bracket, so
 *  "42 error logs (top: x)" stays whole. */
function splitSummary(summary: string): { what: string; rest: string | null } {
  const clean = summary.replace(/ · /g, ', ');
  const colon = clean.indexOf(': ');
  const paren = clean.indexOf('(');
  if (colon > 0 && (paren < 0 || colon < paren)) {
    return { what: clean.slice(0, colon), rest: clean.slice(colon + 2) };
  }
  return { what: clean, rest: null };
}

function describeProblem(row: HealthCheckSummaryRow): Problem {
  const { what, rest } = splitSummary(row.summary);
  const d = row.detail ?? {};

  // The check could not run its own query, so the per-check advice does
  // not apply: say what broke instead.
  if (/^Axiom query failed/.test(row.summary)) {
    return {
      what: "Couldn't query Axiom, so this check didn't run",
      evidence: rest,
      fix: 'Check that Axiom is reachable and AXIOM_QUERY_TOKEN is still valid.',
    };
  }
  if (/^GitHub API query failed/.test(row.summary)) {
    return {
      what: "Couldn't query GitHub, so this check didn't run",
      evidence: rest,
      fix: 'Check that GitHub is reachable, the token (GITHUB_HEALTH_TOKEN or GITHUB_TOKEN) is valid, and GITHUB_HEALTH_REPO is right.',
    };
  }
  if (row.name === 'ci_health' && /^No CI runs found/.test(row.summary)) {
    return {
      what,
      evidence: null,
      fix: 'Check that GITHUB_HEALTH_BRANCH names a branch whose workflows still run.',
    };
  }
  if (/^Could not (query|inspect)/.test(row.summary)) {
    return { what, evidence: rest, fix: null };
  }

  let claim = what;
  let evidence = rest ? humanise(rest) : null;
  if (row.name === 'pgboss_queue' && typeof d.failed === 'number') {
    const n = (v: unknown) => (typeof v === 'number' ? v : 0);
    const failed = d.failed;
    const stuck = n(d.active_stuck);
    const retry = n(d.retry);
    const bits = [
      stuck > 0 ? `${plural(stuck, 'active job is', 'active jobs are')} stuck` : null,
      failed > 0 ? `${plural(failed, 'job', 'jobs')} failed in the last 24 hours` : null,
      failed === 0 && stuck === 0 && retry > 0
        ? `${plural(retry, 'job is', 'jobs are')} waiting to retry`
        : null,
    ].filter((b): b is string => b !== null);
    if (bits.length > 0) claim = joinAnd(bits);
    const top = asRecords(d.topQueues).map(
      (q): [string, number] => [asString(q.name) ?? 'unknown', Number(q.failed) || 0],
    );
    evidence = top.length > 0 ? `Most failures: ${topCounts(top)}` : null;
  } else if (row.name === 'failed_jobs') {
    // Count per job and keep the latest message (rows arrive newest first).
    const byJob = new Map<string, { n: number; msg: string | null }>();
    for (const f of asRecords(d.failures)) {
      const job = asString(f.job) ?? 'unknown job';
      const prev = byJob.get(job);
      byJob.set(job, { n: (prev?.n ?? 0) + 1, msg: prev?.msg ?? asString(f.msg) });
    }
    if (byJob.size > 0) {
      evidence = [...byJob]
        .sort((a, b) => b[1].n - a[1].n)
        .slice(0, 3)
        .map(([job, v]) => `${job} (${v.n})${v.msg ? `: ${clip(v.msg, 80)}` : ''}`)
        .join('; ');
    }
  } else if (row.name === 'error_volume' && typeof d.total === 'number') {
    claim = `${plural(d.total, 'error log', 'error logs')} in the last 24 hours`;
    // The Axiom query groups by event and component, so one event can
    // arrive as several rows: sum them.
    const byEvent = new Map<string, number>();
    for (const r of asRecords(d.top)) {
      const event = asString(r.event) ?? '(no event)';
      byEvent.set(event, (byEvent.get(event) ?? 0) + (Number(r.cnt) || 0));
    }
    evidence = byEvent.size > 0 ? `Most common: ${topCounts([...byEvent])}` : null;
  } else if (row.name === 'missed_schedules' && Array.isArray(d.missing)) {
    const missing = d.missing.filter((m): m is string => typeof m === 'string');
    if (missing.length > 0) evidence = `Didn't run: ${missing.join(', ')}`;
  } else if (row.name === 'external_apis' && d.perApi && typeof d.perApi === 'object') {
    const failing = Object.entries(d.perApi as Record<string, { ok?: boolean; error?: string }>)
      .filter(([, v]) => v && v.ok === false)
      .map(([name, v]) => `${API_NAMES[name] ?? name}: ${clip(v.error ?? 'no response', 60)}`);
    if (failing.length > 0) evidence = failing.join('; ');
  }

  const fix = copyFor(row.name).fix;
  return {
    what: capitalise(claim),
    evidence: evidence ? clip(evidence, 320) : null,
    fix: fix || null,
  };
}

function unknownReason(row: HealthCheckSummaryRow): string {
  if (AXIOM_CHECKS.has(row.name)) return 'set AXIOM_QUERY_TOKEN to run it';
  if (row.name === 'ci_health') return 'set GITHUB_HEALTH_TOKEN to run it';
  return splitSummary(row.summary).what.toLowerCase();
}

// ── CI (GitHub Actions) ────────────────────────────────────────────────
// The `ci_health` check ships a per-workflow / per-job payload in
// `detail.ci` (see packages/jobs/src/health-check/github.ts). These types
// are a defensive local copy of the producer shape; `extractCiData`
// validates so a malformed payload can never throw inside the email.

interface CiJobView {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
}

interface CiRunView {
  workflowName: string;
  runNumber: number | null;
  status: string;
  conclusion: string | null;
  branch: string | null;
  commitSha: string | null;
  title: string | null;
  url: string | null;
  jobs: CiJobView[];
}

interface CiView {
  repo: string;
  branch: string;
  runs: CiRunView[];
}

function extractCiData(detail: Record<string, unknown> | undefined): CiView | null {
  const ci = detail?.ci;
  if (!ci || typeof ci !== 'object') return null;
  const obj = ci as Record<string, unknown>;
  if (!Array.isArray(obj.runs)) return null;
  const runs: CiRunView[] = obj.runs.map((r) => {
    const run = (r ?? {}) as Record<string, unknown>;
    const jobsRaw = Array.isArray(run.jobs) ? run.jobs : [];
    return {
      workflowName: asString(run.workflowName) ?? '(unnamed workflow)',
      runNumber: typeof run.runNumber === 'number' ? run.runNumber : null,
      status: asString(run.status) ?? 'unknown',
      conclusion: asString(run.conclusion),
      branch: asString(run.branch),
      commitSha: asString(run.commitSha),
      title: asString(run.title),
      url: asString(run.url),
      jobs: jobsRaw.map((j) => {
        const job = (j ?? {}) as Record<string, unknown>;
        return {
          name: asString(job.name) ?? '(unnamed)',
          status: asString(job.status) ?? 'unknown',
          conclusion: asString(job.conclusion),
          url: asString(job.url),
        };
      }),
    };
  });
  return {
    repo: asString(obj.repo) ?? '',
    branch: asString(obj.branch) ?? '',
    runs,
  };
}

type CiOutcome = 'failed' | 'cancelled' | 'running' | 'passed' | 'skipped';

// Mirrors classifyRun in packages/jobs/src/health-check/checks.ts.
function ciOutcome(status: string, conclusion: string | null): CiOutcome {
  if (status !== 'completed' || conclusion === null) return 'running';
  if (['failure', 'timed_out', 'startup_failure'].includes(conclusion)) return 'failed';
  if (['cancelled', 'action_required', 'stale'].includes(conclusion)) return 'cancelled';
  if (conclusion === 'success') return 'passed';
  return 'skipped';
}

function runName(run: CiRunView): string {
  return run.runNumber != null ? `${run.workflowName} #${run.runNumber}` : run.workflowName;
}

function MaybeLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  return href ? (
    <Link href={href} style={styles.link}>
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

const JOB_GROUPS: ReadonlyArray<[CiOutcome, string]> = [
  ['failed', 'Failed'],
  ['cancelled', 'Cancelled'],
  ['running', 'Still running'],
  ['passed', 'Passed'],
  ['skipped', 'Skipped'],
];

/** "Failed: coverage. Still running: e2e. Passed: verify." Passed jobs
 *  collapse to a count past four, since they are not the point. */
function JobLine({ jobs }: { jobs: CiJobView[] }) {
  const parts = JOB_GROUPS.flatMap(([outcome, word]) => {
    const group = jobs.filter((j) => ciOutcome(j.status, j.conclusion) === outcome);
    if (group.length === 0) return [];
    if (outcome === 'passed' && group.length > 4) {
      return [<span key={outcome}>{`Passed: ${group.length} jobs. `}</span>];
    }
    return [
      <span key={outcome}>
        {`${word}: `}
        {group.map((j, i) => (
          <React.Fragment key={`${outcome}-${i}`}>
            {i > 0 ? ', ' : ''}
            <MaybeLink href={j.url}>{j.name}</MaybeLink>
          </React.Fragment>
        ))}
        {'. '}
      </span>,
    ];
  });
  if (parts.length === 0) return null;
  return <Text style={styles.evidence}>{parts}</Text>;
}

const CANCEL_WORDS: Record<string, string> = {
  cancelled: 'was cancelled',
  action_required: 'is waiting for approval',
  stale: 'went stale',
};

function CiBody({ ci }: { ci: CiView }) {
  const failed = ci.runs.filter((r) => ciOutcome(r.status, r.conclusion) === 'failed');
  const notes = ci.runs.filter((r) => {
    const o = ciOutcome(r.status, r.conclusion);
    return o === 'cancelled' || o === 'running';
  });
  return (
    <>
      {failed.map((run, i) => (
        <React.Fragment key={`ci-fail-${i}`}>
          <Text style={i === 0 ? styles.what : styles.whatNext}>
            <MaybeLink href={run.url}>{runName(run)}</MaybeLink> failed.
          </Text>
          <JobLine jobs={run.jobs} />
          {run.commitSha || run.title ? (
            <Text style={styles.evidence}>
              {run.commitSha ? <span style={styles.sha}>{run.commitSha}</span> : null}
              {run.commitSha && run.title ? ' ' : ''}
              {run.title ?? ''}
            </Text>
          ) : null}
        </React.Fragment>
      ))}
      {notes.map((run, i) => {
        const o = ciOutcome(run.status, run.conclusion);
        const verb =
          o === 'running'
            ? 'is still running'
            : (CANCEL_WORDS[run.conclusion ?? ''] ?? 'was cancelled');
        const lead = failed.length === 0 && i === 0;
        return (
          <Text key={`ci-note-${i}`} style={lead ? styles.what : styles.note}>
            <MaybeLink href={run.url}>{runName(run)}</MaybeLink> {verb}.
          </Text>
        );
      })}
    </>
  );
}

// ── Layout pieces ──────────────────────────────────────────────────────

function Dot({ status }: { status: HealthCheckStatus }) {
  return (
    <span aria-hidden="true" style={{ ...styles.dot, color: STATUS[status].dot }}>
      ●
    </span>
  );
}

function Tile({ row }: { row: HealthCheckSummaryRow }) {
  const copy = copyFor(row.name);
  const ci = row.name === 'ci_health' ? extractCiData(row.detail) : null;
  const label = ci && ci.branch ? `${copy.label} on ${ci.branch}` : copy.label;
  const s = STATUS[row.status];
  const p = ci && ci.runs.length > 0 ? null : describeProblem(row);
  return (
    <table
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={styles.tileTable}
    >
      <tbody>
        <tr>
          <td style={styles.tile}>
            <table role="presentation" width="100%" cellPadding={0} cellSpacing={0}>
              <tbody>
                <tr>
                  <td style={styles.tileLabel}>
                    <Dot status={row.status} />
                    {label}
                  </td>
                  <td align="right" style={{ ...styles.tileStatus, color: s.color }}>
                    {s.word}
                  </td>
                </tr>
              </tbody>
            </table>
            {p ? (
              <>
                <Text style={styles.what}>{p.what}</Text>
                {p.evidence ? <Text style={styles.evidence}>{p.evidence}</Text> : null}
                {p.fix ? <Text style={styles.fix}>{p.fix}</Text> : null}
              </>
            ) : (
              <>
                {ci ? <CiBody ci={ci} /> : null}
                <Text style={styles.fix}>
                  {row.status === 'fail'
                    ? copy.fix
                    : "Re-run any workflow that shouldn't have stopped."}
                </Text>
              </>
            )}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function sortRows(rows: ReadonlyArray<HealthCheckSummaryRow>): HealthCheckSummaryRow[] {
  const rank = (name: string) => {
    const i = PRIORITY.indexOf(name);
    return i < 0 ? PRIORITY.length : i;
  };
  return [...rows].sort(
    (a, b) => SEVERITY[a.status] - SEVERITY[b.status] || rank(a.name) - rank(b.name),
  );
}

function verdictFor(
  rows: ReadonlyArray<HealthCheckSummaryRow>,
  fallback: HealthCheckStatus,
): string {
  if (rows.length === 0) {
    return fallback === 'ok' ? 'Everything is healthy.' : 'No checks reported this run.';
  }
  const failing = rows.filter((r) => r.status === 'fail');
  const warning = rows.filter((r) => r.status === 'warn');
  const unknown = rows.filter((r) => r.status === 'unknown');
  if (failing.length > 0) {
    const clauses = failing.map((r) => {
      if (r.name === 'ci_health') {
        const branch = extractCiData(r.detail)?.branch;
        return branch ? `CI is failing on ${branch}` : 'CI is failing';
      }
      if (r.name === 'pgboss_queue' && Number(r.detail?.active_stuck) > 0) {
        return 'jobs are stuck in the queue';
      }
      return copyFor(r.name).down;
    });
    const shown =
      clauses.length <= 3
        ? clauses
        : [...clauses.slice(0, 2), `${clauses.length - 2} more checks are failing`];
    return `${capitalise(joinAnd(shown))}.`;
  }
  if (warning.length > 0) {
    const labels = warning.map((r) => inSentence(copyFor(r.name).label));
    const lead = warning.length === 1 ? '1 check needs' : `${warning.length} checks need`;
    return `Nothing is down, but ${lead} a look: ${joinAnd(labels)}.`;
  }
  if (unknown.length > 0) {
    return `Nothing is failing, but ${plural(unknown.length, 'check', 'checks')} couldn't run.`;
  }
  return 'Everything is healthy.';
}

const COUNT_WORDS: ReadonlyArray<[HealthCheckStatus, string, string]> = [
  ['fail', 'failing', 'failing'],
  ['warn', 'needs a look', 'need a look'],
  ['unknown', 'not checked', 'not checked'],
  ['ok', 'fine', 'fine'],
];

/** Counts that always add up to the number of checks. */
function countParts(rows: ReadonlyArray<HealthCheckSummaryRow>) {
  return COUNT_WORDS.map(([status, one, many]) => {
    const n = rows.filter((r) => r.status === status).length;
    return { status, n, text: `${n} ${n === 1 ? one : many}` };
  }).filter((p) => p.n > 0);
}

// ── Email ──────────────────────────────────────────────────────────────

export function HealthSummary({
  status,
  checks,
  runAt,
  appUrl,
  preamble,
  spend,
}: HealthSummaryProps) {
  const rows = sortRows(checks);
  const problems = rows.filter((r) => r.status === 'fail' || r.status === 'warn');
  const unknown = rows.filter((r) => r.status === 'unknown');
  const fine = rows.filter((r) => r.status === 'ok');

  // Workflows that passed inside a failing CI check still belong in the
  // "also fine" line, so a reader sees what did pass.
  const ciRow = rows.find((r) => r.name === 'ci_health' && r.status !== 'ok');
  const ciPassed = ciRow
    ? (extractCiData(ciRow.detail)?.runs ?? [])
        .filter((r) => ciOutcome(r.status, r.conclusion) === 'passed')
        .map((r) => r.workflowName)
    : [];
  // The number of test purchases is the point of that check, so it shows every day.
  const fineItems = fine.map((r) =>
    r.name === 'test_purchases' ? r.summary : inSentence(copyFor(r.name).label),
  );
  if (ciPassed.length > 0) {
    fineItems.push(`the ${joinAnd(ciPassed)} workflow${ciPassed.length === 1 ? '' : 's'}`);
  }

  const verdict = verdictFor(rows, status);
  const counts = countParts(rows);
  const previewText =
    counts.length > 0 ? `${verdict} ${counts.map((c) => c.text).join(', ')}.` : verdict;

  return (
    <Html>
      <Head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
      </Head>
      <Preview>{previewText}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.hero}>
            <Text style={styles.masthead}>
              <span style={styles.wordmark}>Showbook health check</span>
              <br />
              {formatRunAt(runAt)}
            </Text>
            <Heading as="h1" style={styles.verdict}>
              {verdict}
            </Heading>
            {counts.length > 0 ? (
              <Text style={styles.counts}>
                {counts.map((c) => (
                  <span key={c.status} style={styles.countItem}>
                    <Dot status={c.status} />
                    {c.text}
                  </span>
                ))}
              </Text>
            ) : null}
            {preamble
              ? splitPreamble(preamble).map((para, i) => (
                  <Text key={`preamble-${i}`} style={styles.preamble}>
                    {para}
                  </Text>
                ))
              : null}
          </Section>

          {problems.length > 0 ? (
            <Section style={styles.problems}>
              {problems.map((row) => (
                <Tile key={row.name} row={row} />
              ))}
            </Section>
          ) : null}

          {unknown.length > 0 || fineItems.length > 0 ? (
            <Section style={styles.quietWrap}>
              {unknown.map((row) => (
                <Text key={row.name} style={styles.quiet}>
                  <Dot status="unknown" />
                  <span style={styles.quietLabel}>{copyFor(row.name).label}</span>
                  {` wasn't checked: ${unknownReason(row)}.`}
                </Text>
              ))}
              {fineItems.length > 0 ? (
                <Text style={styles.quiet}>
                  <Dot status="ok" />
                  <span style={styles.quietLabel}>Also fine:</span>
                  {` ${joinAnd(fineItems)}.`}
                </Text>
              ) : null}
            </Section>
          ) : null}

          {spend ? (
            <Section style={styles.spendWrap}>
              <Text style={styles.spendHead}>
                Paid API spend, {spend.day} (UTC)
              </Text>
              <Text style={styles.quiet}>
                <span style={styles.quietLabel}>{usd(spend.totalUsd)} in total</span>
                {', ' + usd(spend.systemUsd) + ' of it from background jobs. The cap is ' + usd(spend.capUsd) + ' per user per day.'}
              </Text>
              {spend.topUsers.length > 0 ? (
                <Text style={styles.quiet}>
                  <span style={styles.quietLabel}>Top users:</span>
                  {spend.topUsers.map((u) => (
                    <span key={u.label}>
                      <br />
                      <span style={styles.spendAmount}>{usd(u.spentUsd)}</span>
                      {' ' + u.label}
                    </span>
                  ))}
                </Text>
              ) : (
                <Text style={styles.quiet}>No user spent anything.</Text>
              )}
              <Text style={styles.quiet}>
                <span style={styles.quietLabel}>Hit the cap:</span>
                {spend.capReached.length > 0
                  ? ' ' + joinAnd([...spend.capReached]) + '.'
                  : ' nobody.'}
              </Text>
            </Section>
          ) : null}

          <Section style={styles.footer}>
            <Button href={`${appUrl}/admin`} style={styles.cta}>
              Open admin
            </Button>
            <Text style={styles.footnote}>
              You get this because your address is in ADMIN_EMAILS.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const styles = {
  body: {
    backgroundColor: C.surface,
    fontFamily: FONT_STACK,
    color: C.ink,
    margin: 0,
    padding: '32px 12px',
  },
  container: {
    backgroundColor: C.bg,
    maxWidth: '600px',
    margin: '0 auto',
    borderRadius: R.lg,
  },
  hero: {
    padding: '32px 28px 8px',
  },
  masthead: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: 0,
  },
  wordmark: {
    color: C.ink,
    fontWeight: 600,
  },
  verdict: {
    fontSize: '28px',
    lineHeight: '34px',
    fontWeight: 700,
    letterSpacing: '-0.01em',
    color: C.ink,
    margin: '24px 0 0',
  },
  counts: {
    fontSize: '14px',
    lineHeight: '22px',
    color: C.muted,
    margin: '12px 0 0',
  },
  // Each count stays on one line and wraps as a unit on narrow screens.
  countItem: {
    display: 'inline-block',
    whiteSpace: 'nowrap' as const,
    marginRight: '16px',
  },
  preamble: {
    fontSize: '16px',
    lineHeight: '24px',
    color: C.ink,
    margin: '16px 0 0',
  },
  dot: {
    fontSize: '11px',
    lineHeight: '1',
    marginRight: '6px',
    verticalAlign: '1px',
  },
  problems: {
    padding: '16px 28px 0',
  },
  tileTable: {
    borderCollapse: 'separate' as const,
    marginBottom: '12px',
  },
  tile: {
    backgroundColor: C.surface,
    borderRadius: R.md,
    padding: '16px 20px 18px',
  },
  tileLabel: {
    fontSize: '16px',
    lineHeight: '22px',
    fontWeight: 600,
    color: C.ink,
  },
  tileStatus: {
    fontSize: '14px',
    lineHeight: '22px',
    fontWeight: 600,
    whiteSpace: 'nowrap' as const,
    paddingLeft: '12px',
  },
  what: {
    fontSize: '16px',
    lineHeight: '22px',
    color: C.ink,
    margin: '8px 0 0',
  },
  whatNext: {
    fontSize: '16px',
    lineHeight: '22px',
    color: C.ink,
    margin: '14px 0 0',
  },
  evidence: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '4px 0 0',
    overflowWrap: 'anywhere' as const,
    wordBreak: 'break-word' as const,
  },
  note: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '12px 0 0',
  },
  fix: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.ink,
    margin: '10px 0 0',
  },
  sha: {
    fontFamily: MONO_STACK,
    fontSize: '13px',
  },
  link: {
    color: C.ink,
    textDecoration: 'underline',
  },
  quietWrap: {
    padding: '8px 28px 0',
  },
  quiet: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '0 0 10px',
  },
  quietLabel: {
    color: C.ink,
    fontWeight: 600,
  },
  spendWrap: {
    padding: '14px 28px 0',
  },
  spendHead: {
    fontSize: '14px',
    lineHeight: '20px',
    fontWeight: 600,
    color: C.ink,
    margin: '0 0 6px',
  },
  spendAmount: {
    fontFamily: MONO_STACK,
    fontSize: '13px',
    color: C.ink,
  },
  footer: {
    padding: '16px 28px 32px',
  },
  cta: {
    padding: '12px 22px',
    fontSize: '14px',
    fontWeight: 600,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: R.pill,
    textDecoration: 'none',
  },
  footnote: {
    fontSize: '12px',
    lineHeight: '18px',
    color: C.muted,
    margin: '16px 0 0',
  },
} as const;

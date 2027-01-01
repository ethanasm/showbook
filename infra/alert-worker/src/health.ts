/**
 * Daily health emails for the sites that can't send their own: Tiny Transit
 * and Pinpoints have no server to run a nightly check on. Showbook and
 * Vacation Price Tracker send theirs.
 *
 * Statuses follow Showbook's health email. "Not checked" is never counted as
 * fine: it is always listed, and it alone doesn't raise the status.
 */

export type Status = 'ok' | 'warn' | 'fail' | 'unknown';
export interface Check {
  name: string;
  status: Status;
  summary: string;
}
export interface HealthEnv {
  /** Lets the check read the last day of logs. Secret, optional. */
  AXIOM_QUERY_TOKEN?: string;
  AXIOM_ORG: string;
  /** Lets the Worker log each result to Axiom. Can only add lines. Secret, optional. */
  AXIOM_TOKEN?: string;
}
export interface Report {
  app: string;
  /** Short name for logs and for the run's key. */
  id: string;
  checks: Check[];
}

const TIMEOUT_MS = 15_000;
const RETRY_AFTER_MS = 5_000;
const DAY_MS = 86_400_000;
const INGEST_URL = 'https://api.axiom.co/v1/datasets/apps-prod/ingest';
const AXIOM_URL = 'https://us-east-1.aws.edge.axiom.co/v1/query/_apl?format=tabular';

const get = (url: string) =>
  fetch(url, { headers: { 'user-agent': 'site-health-check' }, signal: AbortSignal.timeout(TIMEOUT_MS) });

/** Two tries, so one lost connection doesn't report a site as down. */
async function getTwice(url: string, waitMs: number): Promise<Response> {
  try {
    const response = await get(url);
    if (response.status < 500) return response;
  } catch {
    // Tried again below.
  }
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  return get(url);
}

async function checkSite(url: string, waitMs: number): Promise<Check> {
  const name = 'Website';
  try {
    const { status } = await getTwice(url, waitMs);
    return status === 200
      ? { name, status: 'ok', summary: 'Opens' }
      : { name, status: 'fail', summary: `Answered ${status} instead of the page` };
  } catch {
    return { name, status: 'fail', summary: "Didn't answer in two tries" };
  }
}

const FEEDS: Record<string, string> = {
  muniPositions: 'Muni vehicles',
  muniTrips: 'Muni predictions',
  bart: 'BART',
};

async function checkFeeds(url: string, waitMs: number): Promise<Check> {
  const name = 'Live feeds';
  try {
    const response = await getTwice(url, waitMs);
    const body = (await response.json()) as { status: string; feeds: Record<string, { status: string }> };
    const named = (status: string) =>
      Object.entries(body.feeds)
        .filter(([, feed]) => feed.status === status)
        .map(([feed]) => FEEDS[feed] ?? feed)
        .join(', ');
    const failing = named('failing');
    if (!['ok', 'degraded', 'down'].includes(body.status)) throw new Error('not a health answer');
    if (body.status === 'down') return { name, status: 'fail', summary: 'No feed works' };
    if (failing) {
      return { name, status: 'warn', summary: `Failing for 15 minutes or more: ${failing}` };
    }
    const idle = named('idle');
    return { name, status: 'ok', summary: idle ? `None failing. Not in use right now: ${idle}` : 'All working' };
  } catch {
    return { name, status: 'fail', summary: "The app's own health check didn't answer" };
  }
}

/** A little over a day, so that yesterday's `leaveLogLine` is always in it. */
const LOGS_MS = DAY_MS + 3_600_000;

/**
 * One request that Tiny Transit logs and answers to everyone, so that a day without visitors
 * still has a line and no lines means logging is broken. The answer doesn't matter here.
 */
async function leaveLogLine(url: string): Promise<void> {
  await get(url).then((response) => response.body?.cancel()).catch(() => {});
}

/** The same event Showbook and Vacation Price Tracker log, so one Axiom monitor notices when any of the four is missing. */
const SUMMARY_EVENT = 'health.check.summary';

/** Two tries, because one lost line sets off that monitor. True when Axiom took it. */
export async function logSummary(report: Report, env: HealthEnv, waitMs = RETRY_AFTER_MS): Promise<boolean> {
  if (!env.AXIOM_TOKEN) return false;
  const counts = { ok: 0, warn: 0, fail: 0, unknown: 0 };
  for (const { status } of report.checks) counts[status]++;
  const row = {
    _time: new Date().toISOString(),
    app: report.id,
    service: 'alert-worker',
    env: 'production',
    level: 'info',
    event: SUMMARY_EVENT,
    msg: SUMMARY_EVENT,
    status: rollup(report.checks),
    fields: counts,
  };
  for (const last of [false, true]) {
    try {
      const response = await fetch(INGEST_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.AXIOM_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify([row]),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (response.ok) return true;
    } catch {
      // Tried again below.
    }
    if (!last) await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  return false;
}

/**
 * One row of numbers for the last day of Tiny Transit's logs. BART is left
 * out of the feeds: the app logs its failed reads but not its good ones.
 */
const TRANSIT_APL = `['apps-prod']
| where app == "tiny-transit" and event != "${SUMMARY_EVENT}"
| summarize lines = count(), errors = countif(level == "error"), feed_ok = countif(event == "feed_ok"),
  feed_errors = countif(event == "feed_error" and tostring(['fields']['feed']) != "bart"), requests = countif(event == "http.request"),
  failed = countif(event == "http.request" and toint(status) >= 500)`;

async function checkLogs(env: HealthEnv, now: number): Promise<Check> {
  const name = 'Logs, last day';
  if (!env.AXIOM_QUERY_TOKEN) return { name, status: 'unknown', summary: 'AXIOM_QUERY_TOKEN is not set' };
  try {
    const response = await fetch(AXIOM_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.AXIOM_QUERY_TOKEN}`,
        'x-axiom-org-id': env.AXIOM_ORG,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        apl: TRANSIT_APL,
        startTime: new Date(now - LOGS_MS).toISOString(),
        endTime: new Date(now).toISOString(),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { name, status: 'unknown', summary: `Axiom answered ${response.status}` };
    const table = ((await response.json()) as {
      tables: Array<{ fields: Array<{ name: string }>; columns: unknown[][] }>;
    }).tables[0]!;
    const value = (field: string) => {
      const found = Number(table.columns[table.fields.findIndex((column) => column.name === field)]?.[0]);
      if (Number.isNaN(found)) throw new Error(`no ${field}`);
      return found;
    };
    const [lines, errors, feedOk, feedErrors, requests, failed] = [
      'lines', 'errors', 'feed_ok', 'feed_errors', 'requests', 'failed',
    ].map(value) as [number, number, number, number, number, number];
    if (lines === 0) return { name, status: 'warn', summary: 'No log lines at all, so logging may be broken' };
    const summary = `${requests} API requests, ${failed} failed; ${feedOk + feedErrors} reads of 511, ${feedErrors} failed; ${errors} errors`;
    // A few failed reads a day are normal for the agencies' feeds.
    const bad = errors > 25 || (failed >= 20 && failed > requests / 100) || (feedErrors >= 10 && feedErrors > (feedOk + feedErrors) / 5);
    return { name, status: bad ? 'warn' : 'ok', summary };
  } catch {
    return { name, status: 'unknown', summary: "Axiom's answer couldn't be read" };
  }
}

/**
 * The latest run of a workflow on main, read from its public badge. GitHub's
 * API would need a token: without one it limits all of Cloudflare together.
 */
async function checkWorkflow(repo: string, file: string, name: string): Promise<Check> {
  try {
    const response = await get(`https://github.com/ethanasm/${repo}/actions/workflows/${file}/badge.svg?branch=main`);
    const state = / - (passing|failing)\s*<\/title>/.exec(await response.text())?.[1];
    if (response.ok && state === 'passing') return { name, status: 'ok', summary: 'Last run passed' };
    if (response.ok && state === 'failing') return { name, status: 'warn', summary: `Last run failed (${file})` };
    return { name, status: 'unknown', summary: `GitHub answered ${response.status} without a result` };
  } catch {
    return { name, status: 'unknown', summary: "GitHub didn't answer" };
  }
}

/** Oldest each kind of data gets when its weekly refresh works, plus two days. */
const DATA_DAYS: Array<[kind: string, name: string, days: number]> = [
  ['hotels', 'Hotel data', 9],
  // Dated by the last day of the flights in it, and refreshed on Tuesdays.
  ['flights', 'Flight data', 11],
  ['trains', 'Train data', 9],
];

async function checkData(url: string, now: number, waitMs: number): Promise<Check[]> {
  let index: Record<string, { built?: string } | undefined>;
  try {
    const response = await getTwice(url, waitMs);
    if (!response.ok) throw new Error(String(response.status));
    index = (await response.json()) as typeof index;
  } catch {
    return [{ name: 'Data', status: 'fail', summary: "The site's data list didn't load" }];
  }
  return DATA_DAYS.map(([kind, name, days]): Check => {
    const built = index[kind]?.built;
    const age = Math.floor((now - Date.parse(built ?? '')) / DAY_MS);
    if (Number.isNaN(age)) return { name, status: 'fail', summary: 'Missing from the site' };
    return { name, status: age > days ? 'warn' : 'ok', summary: `From ${built}, ${age} ${age === 1 ? 'day' : 'days'} old` };
  });
}

export async function checkTinyTransit(env: HealthEnv, now: number, waitMs = RETRY_AFTER_MS): Promise<Report> {
  const site = 'https://tiny-transit.ethanasm.me';
  const line = leaveLogLine(`${site}/api/static`);
  const checks = await Promise.all([
    checkSite(`${site}/`, waitMs),
    checkFeeds(`${site}/api/health`, waitMs),
    checkLogs(env, now),
    checkWorkflow('tiny-transit', 'ci.yml', 'Tests on main'),
    checkWorkflow('tiny-transit', 'deploy.yml', 'Deploy'),
  ]);
  await line;
  return { app: 'Tiny Transit', id: 'tiny-transit', checks };
}

export async function checkPinpoints(now: number, waitMs = RETRY_AFTER_MS): Promise<Report> {
  const site = 'https://pinpoints.ethanasm.me';
  const checks = await Promise.all([
    checkSite(`${site}/`, waitMs),
    checkData(`${site}/data/app.json`, now, waitMs),
    checkWorkflow('pinpoints', 'ci.yml', 'Tests on main'),
    checkWorkflow('pinpoints', 'deploy.yml', 'Deploy to GitHub Pages'),
    // What visitors get. GitHub Pages is behind it, for when its route in Cloudflare is taken away.
    checkWorkflow('pinpoints', 'deploy-worker.yml', 'Deploy to Cloudflare'),
    checkWorkflow('pinpoints', 'data.yml', 'Hotel refresh'),
    checkWorkflow('pinpoints', 'flights.yml', 'Flight refresh'),
    checkWorkflow('pinpoints', 'trains.yml', 'Train refresh'),
  ]);
  return { app: 'Pinpoints', id: 'pinpoints', checks: checks.flat() };
}

export function rollup(checks: Check[]): Status {
  for (const status of ['fail', 'warn'] as const) {
    if (checks.some((check) => check.status === status)) return status;
  }
  return checks.every((check) => check.status === 'unknown') ? 'unknown' : 'ok';
}

const WORD: Record<Status, string> = { fail: 'Failing', warn: 'Needs a look', unknown: 'Not checked', ok: 'Fine' };
const ORDER: Status[] = ['fail', 'warn', 'unknown', 'ok'];

export function render({ app, checks }: Report): { subject: string; text: string } {
  const status = rollup(checks);
  const count = checks.filter((check) => check.status === status).length;
  const plural = count === 1 ? '' : 's';
  const headline = {
    fail: `FAIL — ${count} failing check${plural}`,
    warn: `WARN — ${count} warning${plural}`,
    unknown: 'UNKNOWN — nothing could be checked',
    ok: 'OK',
  }[status];
  const lines = [...checks]
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
    .map((check) => `${WORD[check.status]}: ${check.name}. ${check.summary}`);
  return { subject: `[${app} health] ${headline}`, text: lines.join('\n') };
}

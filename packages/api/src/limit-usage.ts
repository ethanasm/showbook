/**
 * How much of each provider's account limit has been used, for the shared
 * "Apps overview" dashboard and its near-limit alert.
 *
 * This only reports. It never refuses a call: the limits that do are in
 * `spend.ts` and `budget.ts`, which read the caps of four entries below. Every function here swallows its own errors,
 * because a missed usage line must not fail the call it describes.
 *
 * Two events, with the same fields in Showbook and Vacation Price Tracker
 * (change both together):
 *
 * - `limit.usage` (info): on the first use in a period, at each new 10%
 *   step, and once a day from the health check. `final: true` marks the total
 *   of a period that has closed.
 * - `limit.warning` (warn): once per limit per period, at 80%.
 *
 * The daily line covers the limits counted here, not `groq_requests`, which has
 * no total of ours to close.
 *
 * `scope` says how to combine the two apps' lines. `account` is the
 * provider's own count for the whole account, so take the max. `app` is only
 * this app's count, so add the apps up. The 80% warning on an `app` limit sees
 * this app's share only: two apps at 45% each warn from neither.
 */

import { budgetBackend, budgetLog as log, ensureReady, readPositiveNumber } from './budget';

export const LIMIT_WARNING_PCT = 80;

type LimitWindow = 'day' | 'month';

interface CountedLimit {
  window: LimitWindow;
  env: string;
  fallback: number;
  /** Counter units per reported unit. Dollars are counted in millionths. */
  unitsPer: number;
}

/**
 * Limits this app counts itself, because the provider does not report usage.
 * The defaults are the published limits read on 2026-12-29, except Groq's
 * monthly spend, which has no published limit: the operator sets it in the
 * Groq console. Set the variable when the account's real limit differs.
 */
export const COUNTED_LIMITS = {
  ticketmaster_requests: {
    window: 'day',
    // Everything on the key: users' calls and the nightly jobs'. spend.ts reads
    // this entry too, for the part of it that users share.
    env: 'SHOWBOOK_TM_DAILY_QUOTA',
    fallback: 5000,
    unitsPer: 1,
  },
  setlistfm_requests: {
    window: 'day',
    // spend.ts reads this entry too, for the quota it enforces.
    env: 'SHOWBOOK_SETLISTFM_DAILY_QUOTA',
    fallback: 1440,
    unitsPer: 1,
  },
  resend_emails_day: {
    window: 'day',
    env: 'RESEND_DAILY_EMAIL_LIMIT',
    fallback: 100,
    unitsPer: 1,
  },
  resend_emails_month: {
    window: 'month',
    env: 'RESEND_MONTHLY_EMAIL_LIMIT',
    fallback: 3000,
    unitsPer: 1,
  },
  groq_spend_usd: {
    window: 'month',
    env: 'GROQ_MONTHLY_USD_LIMIT',
    fallback: 50,
    unitsPer: 1_000_000,
  },
  groq_spend_usd_day: {
    window: 'day',
    // Our own limit, not Groq's: spend.ts reads this entry and enforces it.
    env: 'GROQ_DAILY_USD_LIMIT',
    fallback: 1,
    unitsPer: 1_000_000,
  },
  places_spend_usd_day: {
    window: 'day',
    // Our own limit too, on Google Places. Counted at list price.
    env: 'GOOGLE_PLACES_DAILY_USD_LIMIT',
    fallback: 3,
    unitsPer: 1_000_000,
  },
} as const satisfies Record<string, CountedLimit>;

export type CountedLimitName = keyof typeof COUNTED_LIMITS;

const DAY_SECONDS = 86_400;
/** Counters outlive their period by this much, so the closing total is readable. */
const GRACE_SECONDS = 2 * DAY_SECONDS;

const STORE_TIMEOUT_MS = 2_000;

/**
 * Bound a counter call. A database that accepts connections and never answers
 * holds a query for the driver's 30 s connect timeout, and a missed usage line
 * is not worth that wait on a paid call.
 */
async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`counter store took over ${STORE_TIMEOUT_MS} ms`)),
      STORE_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** `2026-12-29` or `2026-12`, in UTC. */
function periodOf(window: LimitWindow, at: Date): string {
  return at.toISOString().slice(0, window === 'day' ? 10 : 7);
}

function counterTtlSeconds(window: LimitWindow, at: Date): number {
  const end =
    window === 'day'
      ? Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1)
      : Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1);
  return Math.ceil((end - at.getTime()) / 1000) + GRACE_SECONDS;
}

function usageKey(name: CountedLimitName, period: string): string {
  return `limit_usage:${name}:${period}`;
}

function percent(used: number, cap: number): number {
  return Math.round((used / cap) * 1000) / 10;
}

function step(used: number, cap: number): number {
  return Math.floor((used / cap) * 10);
}

interface UsageLine {
  limit: string;
  used: number;
  cap: number;
  window: LimitWindow;
  period: string;
  scope: 'account' | 'app';
  model?: string;
  final?: boolean;
}

function logUsage(line: UsageLine): void {
  log.info(
    { event: 'limit.usage', ...line, pct: percent(line.used, line.cap) },
    'Provider limit usage',
  );
}

function logWarning(line: UsageLine): void {
  log.warn(
    {
      event: 'limit.warning',
      ...line,
      pct: percent(line.used, line.cap),
      threshold: LIMIT_WARNING_PCT,
    },
    'Provider limit nearly used up',
  );
}

function logFailure(err: unknown, limit: string): void {
  log.warn({ err, event: 'limit.usage_failed', limit }, 'Recording provider limit usage failed');
}

/**
 * Run the counting, but let the caller go after `STORE_TIMEOUT_MS`. The work
 * itself carries on: a slow add still lands, and only the call that made it
 * can see that it crossed a step or the 80% line, so it has to finish and log.
 */
async function countWithin(limit: string, work: () => Promise<void>): Promise<void> {
  const done = work().catch((err: unknown) => logFailure(err, limit));
  await withTimeout(done).catch((err: unknown) => logFailure(err, limit));
}

function countedLine(
  name: CountedLimitName,
  units: number,
  period: string,
): UsageLine {
  const spec = COUNTED_LIMITS[name];
  return {
    limit: name,
    used: units / spec.unitsPer,
    cap: readPositiveNumber(spec.env, spec.fallback),
    window: spec.window,
    period,
    scope: 'app',
  };
}

/**
 * Count `amount` against one of the limits above. Dollars go in as dollars.
 * The counter's total comes back from one atomic add, so exactly one caller
 * sees each step and the 80% crossing, across restarts too.
 */
export async function recordLimitUse(
  name: CountedLimitName,
  amount = 1,
  now: Date = new Date(),
): Promise<void> {
  const spec = COUNTED_LIMITS[name];
  const units = Math.round(amount * spec.unitsPer);
  if (units <= 0) return;
  await countWithin(name, async () => {
    if (!(await ensureReady())) return;
    const period = periodOf(spec.window, now);
    const { total } = await budgetBackend().accumulate(
      usageKey(name, period),
      units,
      Number.MAX_SAFE_INTEGER,
      counterTtlSeconds(spec.window, now),
    );
    const line = countedLine(name, total, period);
    const before = (total - units) / spec.unitsPer;
    if (total === units || step(line.used, line.cap) > step(before, line.cap)) logUsage(line);
    const threshold = (line.cap * LIMIT_WARNING_PCT) / 100;
    if (before < threshold && line.used >= threshold) logWarning(line);
  });
}

/** What finished Groq calls have cost today, in USD millionths. Throws if the store is down. */
export async function groqSettledTodayMicros(now: Date = new Date()): Promise<number> {
  return withTimeout(budgetBackend().peek(usageKey('groq_spend_usd_day', periodOf('day', now))));
}

/** Count emails Resend accepted. It counts each recipient as one email. */
export async function recordEmailsSent(recipients: number): Promise<void> {
  await recordLimitUse('resend_emails_day', recipients);
  await recordLimitUse('resend_emails_month', recipients);
}

/**
 * The daily report, run by the morning health check: every counted limit as it
 * stood at the end of the previous UTC day. A month still open is reported
 * without `final`.
 */
export async function logDailyLimitUsage(now: Date = new Date()): Promise<void> {
  const yesterday = new Date(now.getTime() - DAY_SECONDS * 1000);
  for (const name of Object.keys(COUNTED_LIMITS) as CountedLimitName[]) {
    const { window } = COUNTED_LIMITS[name];
    const period = periodOf(window, yesterday);
    try {
      if (!(await withTimeout(ensureReady()))) return;
      const units = await withTimeout(budgetBackend().peek(usageKey(name, period)));
      logUsage({ ...countedLine(name, units, period), final: period !== periodOf(window, now) });
    } catch (err) {
      logFailure(err, name);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────
// Groq requests per day, as Groq reports them
// ─────────────────────────────────────────────────────────────────────

/** Highest step logged per model today. In-process: a restart logs it again. */
const groqSteps = new Map<string, { period: string; step: number }>();

export function _resetGroqStepsForTests(): void {
  groqSteps.clear();
}

/**
 * Read Groq's requests-per-day headers off a response. They cover the whole
 * organization, so they include the other app's calls, and they carry the
 * account's real limit. Groq counts each model separately.
 *
 * Groq's allowance appears to refill through the day rather than reset at
 * midnight, so `used` is the level at that moment and the highest line of the
 * day is the day's peak.
 */
export async function noteGroqRequestUsage(
  model: string,
  headers: Headers,
  now: Date = new Date(),
): Promise<void> {
  const cap = Number(headers.get('x-ratelimit-limit-requests') ?? NaN);
  const remaining = Number(headers.get('x-ratelimit-remaining-requests') ?? NaN);
  if (!(cap > 0) || !(remaining >= 0)) return;

  const period = periodOf('day', now);
  const line: UsageLine = {
    limit: 'groq_requests',
    model,
    used: Math.max(0, cap - remaining),
    cap,
    window: 'day',
    period,
    scope: 'account',
  };
  const current = step(line.used, cap);
  const last = groqSteps.get(model);
  if (last && last.period === period && current <= last.step) return;
  groqSteps.set(model, { period, step: current });
  logUsage(line);

  if (line.used < (cap * LIMIT_WARNING_PCT) / 100) return;
  await countWithin('groq_requests', async () => {
    if (!(await ensureReady())) return;
    const first = await budgetBackend().consume(
      `limit_warned:groq_requests:${model}:${period}`,
      1,
      1,
      counterTtlSeconds('day', now),
    );
    if (first.allowed) logWarning(line);
  });
}

/** The SDK serializes our params as written, and every call names `model` first. */
const LEADING_MODEL = /^\{"model":"([^"]+)"/;

/**
 * `fetch` for the Groq clients. The SDK's parsed completion drops the response
 * headers, so this is where they can be read, on refusals (429) as well as
 * completions. Requests without a model, such as the health ping, are passed
 * through.
 */
export async function groqFetch(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Response> {
  const response = await fetch(input, init);
  const model =
    typeof init?.body === 'string' ? LEADING_MODEL.exec(init.body.slice(0, 200))?.[1] : undefined;
  if (model) void noteGroqRequestUsage(model, response.headers);
  return response;
}

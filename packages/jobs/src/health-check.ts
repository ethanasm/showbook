import { Resend } from 'resend';
import {
  searchAttractions,
  searchArtist,
  pingGroq,
  parseAdminEmails,
  generateHealthSummaryPreamble,
  countersUsable,
  pushConfigured,
  showAlertsOn,
  webBilling,
  stripeIsSandbox,
  logDailyLimitUsage,
  recordEmailsSent,
} from '@showbook/api';
import { renderHealthSummary, type HealthSpendSummary } from '@showbook/emails';
import { child } from '@showbook/observability';
import { isSourceOn, LISTING_SOURCES, readsListings } from '@showbook/scrapers';
import {
  checkFailedJobs,
  checkMissedSchedules,
  checkErrorVolume,
  checkCriticalEvents,
  checkJobBudgets,
  checkBackup,
  checkDatabaseConnectivity,
  checkCostMeter,
  checkPgBossQueue,
  checkDataFreshness,
  checkStalledScrapes,
  checkVenueListings,
  checkTestPurchases,
  checkExternalApis,
  checkCiHealth,
  type CheckResult,
  type CheckStatus,
  type ExternalPingFns,
} from './health-check/checks';
import { loadSpendSummary } from './health-check/spend';

const log = child({ component: 'health-check' });

export interface HealthCheckSummary {
  status: CheckStatus;
  checks: CheckResult[];
  okCount: number;
  warnCount: number;
  failCount: number;
  unknownCount: number;
  /** True when the rendered email was successfully delivered. False
   *  when delivery was skipped (no recipient/key configured) or the
   *  Resend call threw — Axiom logs are the source of truth either way. */
  emailSent: boolean;
  /** Yesterday's paid-API spend as shown in the email; null when it could
   *  not be read. */
  spend: HealthSpendSummary | null;
}

/**
 * Default external-API ping wiring. Exposed as the orchestrator's
 * default; tests inject their own `ExternalPingFns` to avoid network
 * calls. The real pings hit the cheapest read endpoint each provider
 * offers so this stays well under any reasonable rate limit.
 */
export function defaultExternalPings(resend: ResendLike | null): ExternalPingFns {
  return {
    ticketmaster: async () => {
      // Cheap keyword lookup; the function returns [] when the API key
      // is missing, so guard explicitly so an unset key is reported
      // rather than silently passing.
      if (!process.env.TICKETMASTER_API_KEY) {
        throw new Error('TICKETMASTER_API_KEY unset');
      }
      const results = await searchAttractions('madison square garden');
      return { hits: results.length };
    },
    setlistfm: async () => {
      if (!process.env.SETLISTFM_API_KEY) {
        throw new Error('SETLISTFM_API_KEY unset');
      }
      const results = await searchArtist('radiohead');
      return { hits: results.length };
    },
    groq: async () => {
      if (!process.env.GROQ_API_KEY) {
        throw new Error('GROQ_API_KEY unset');
      }
      return pingGroq();
    },
    resend: async () => {
      if (!resend) throw new Error('RESEND_API_KEY unset');
      const res = await resend.domains.list();
      // A send-only API key (the recommended least-privilege configuration)
      // can authenticate but cannot list domains. Treat that specific
      // response as a successful reachability probe — the credential is
      // valid for the operation we actually depend on (sending email).
      if (res.error) {
        if (/restricted to only send emails/i.test(res.error.message)) {
          return { sendOnlyKey: true };
        }
        throw new Error(res.error.message);
      }
      const data = res.data as unknown;
      const count = Array.isArray(data)
        ? data.length
        : data && typeof data === 'object' && 'data' in data && Array.isArray((data as { data: unknown[] }).data)
          ? (data as { data: unknown[] }).data.length
          : 0;
      return { domains: count };
    },
  };
}

function rollupStatus(checks: readonly CheckResult[]): CheckStatus {
  if (checks.some((c) => c.status === 'fail')) return 'fail';
  if (checks.some((c) => c.status === 'warn')) return 'warn';
  if (checks.every((c) => c.status === 'unknown')) return 'unknown';
  return 'ok';
}

/** The event name goes last, so a check's own detail can't replace it. */
export function checkLogFields(check: CheckResult): Record<string, unknown> {
  return {
    ...check.detail,
    event: `health.check.${check.name}.${check.status}`,
    summary: check.summary,
  };
}

function logCheckOutcome(check: CheckResult): void {
  const payload = checkLogFields(check);
  if (check.status === 'fail') log.error(payload, check.summary);
  else if (check.status === 'warn') log.warn(payload, check.summary);
  else log.info(payload, check.summary);
}

/** Minimal subset of the Resend SDK we use for the health summary
 *  email and the resend ping. Defined as an interface so tests can
 *  inject a fake without mocking the SDK module. The optional second
 *  arg mirrors `Resend.emails.send`'s `IdempotentRequest` shape so the
 *  orchestrator can pass an idempotency key without dragging the full
 *  SDK type into this module. */
export interface ResendLike {
  emails: {
    send(
      payload: {
        from: string;
        to: string | string[];
        cc?: string[];
        subject: string;
        html: string;
      },
      options?: { idempotencyKey?: string },
    ): Promise<{ data?: unknown; error?: { name?: string; message: string } | null }>;
  };
  domains: {
    list(): Promise<{ data?: unknown; error?: { message: string } | null }>;
  };
}

/**
 * Calendar date `d` falls on in America/New_York, formatted YYYY-MM-DD.
 * Used to derive a per-day idempotency key for the Resend send so a
 * pg-boss retry of a failed handler within the same ET day collapses
 * to a single delivery at the Resend layer.
 */
function etDateString(d: Date): string {
  const local = new Date(
    d.toLocaleString('en-US', { timeZone: 'America/New_York' }),
  );
  return local.toISOString().split('T')[0]!;
}

function getResend(): ResendLike | null {
  const key = process.env.RESEND_API_KEY;
  return key ? (new Resend(key) as unknown as ResendLike) : null;
}

/**
 * Recipients for the morning summary. Reuses the existing
 * `ADMIN_EMAILS` allowlist (the same list that gates the in-app Admin
 * tab + tRPC `adminProcedure`) so operators don't have to maintain a
 * second env var. Empty/unset → no recipients → email is skipped.
 */
function getRecipients(): string[] {
  return parseAdminEmails(process.env.ADMIN_EMAILS);
}

/**
 * Who gets a copy, from `HEALTH_EMAIL_CC`: the address that starts a Claude
 * run when the summary found something (docs/specs/operations/axiom-alerts.md).
 */
function getCopies(): string[] {
  return parseAdminEmails(process.env.HEALTH_EMAIL_CC);
}

/** `HEALTH_EMAIL_FROM` gives the summary its own sender; other mail keeps `EMAIL_FROM`. */
function getFromAddress(): string {
  return process.env.HEALTH_EMAIL_FROM || process.env.EMAIL_FROM || 'Showbook <digest@example.com>';
}

function getAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? 'https://showbook.local';
}

export interface RunHealthCheckOptions {
  /** Override external-api pings for tests. */
  pings?: ExternalPingFns;
  /** Override "now" so day-of-week-sensitive checks (discover ingest)
   *  are deterministic in tests. */
  now?: Date;
  /** Override the Resend client for tests. When unset the orchestrator
   *  constructs one from `RESEND_API_KEY`; when null is supplied, email
   *  sending is skipped explicitly. */
  resend?: ResendLike | null;
  /** Override the LLM preamble generator for tests. Defaults to the
   *  Groq-backed `generateHealthSummaryPreamble`. Returns null on any
   *  error so the email still ships with the deterministic check list. */
  generatePreamble?: typeof generateHealthSummaryPreamble;
  /** Override the spend section's loader for tests. Defaults to
   *  `loadSpendSummary` (yesterday's counters, UTC day). */
  loadSpend?: (now: Date) => Promise<HealthSpendSummary | null>;
  /** Override the spend-counter probe for tests. */
  costMeterReady?: () => Promise<boolean>;
}

/**
 * Run every health check, log structured outcomes, and email a summary
 * to every address in `ADMIN_EMAILS`. Never throws — issues are
 * reported through the returned summary and through Axiom.
 */
export async function runHealthCheck(
  opts: RunHealthCheckOptions = {},
): Promise<HealthCheckSummary> {
  log.info({ event: 'health.check.start' }, 'Health check starting');

  const resend = opts.resend !== undefined ? opts.resend : getResend();
  const pings = opts.pings ?? defaultExternalPings(resend);
  const now = opts.now ?? new Date();

  // Run independent checks in parallel. Each check captures its own
  // errors and returns a CheckResult so a single hang in (say) Axiom
  // doesn't block the DB checks.
  const checks = await Promise.all([
    checkDatabaseConnectivity(),
    checkCostMeter(opts.costMeterReady ?? countersUsable),
    checkPgBossQueue(),
    checkDataFreshness(),
    checkStalledScrapes(),
    checkFailedJobs(),
    checkMissedSchedules(now, webBilling() !== null, pushConfigured(), showAlertsOn()),
    checkErrorVolume(),
    checkCriticalEvents(),
    checkJobBudgets(),
    checkBackup(),
    checkExternalApis(pings),
    checkCiHealth(),
    ...(readsListings() ? [checkVenueListings(LISTING_SOURCES.filter((source) => isSourceOn(source)), now)] : []),
    // Elsewhere every purchase is a test one, or there are none.
    ...(webBilling() && !stripeIsSandbox() ? [checkTestPurchases()] : []),
  ]);

  for (const c of checks) logCheckOutcome(c);

  // Yesterday's paid-API spend. A readout, not a check: it never changes
  // the status, and a failure to read it only drops the section.
  const spend = await (opts.loadSpend ?? loadSpendSummary)(now).catch(() => null);

  const okCount = checks.filter((c) => c.status === 'ok').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const unknownCount = checks.filter((c) => c.status === 'unknown').length;
  const status = rollupStatus(checks);

  const recipients = getRecipients();
  const copies = getCopies();
  let emailSent = false;

  if (!resend || recipients.length === 0) {
    log.warn(
      {
        event: 'health.check.email.skipped',
        hasResend: Boolean(resend),
        recipientCount: recipients.length,
      },
      'Health summary email skipped (RESEND_API_KEY or ADMIN_EMAILS unset)',
    );
  } else {
    try {
      // Generate the LLM preamble before render. Catches its own errors
      // and returns null, so a Groq blip never blocks the email.
      const preambleFn = opts.generatePreamble ?? generateHealthSummaryPreamble;
      let preamble: string | null = null;
      try {
        preamble = await preambleFn({ status, checks });
      } catch (err) {
        log.warn(
          { err, event: 'health.check.preamble.failed' },
          'Preamble generation failed; falling back to deterministic email',
        );
      }

      const html = await renderHealthSummary({
        status,
        checks,
        runAt: now,
        appUrl: getAppUrl(),
        preamble,
        spend,
      });
      const subject = formatSubject(status, failCount, warnCount);
      // Belt-and-braces against a pg-boss retry of a failed handler
      // within the same ET day: Resend collapses re-sends with the
      // same key inside its 24h retention window. Concurrent
      // duplicates are prevented by the timekeeper fix (no second
      // boss instance running its own cron monitor), not by this key.
      const idempotencyKey = `health-summary-${etDateString(now)}`;
      const sendResult = await resend.emails.send(
        {
          from: getFromAddress(),
          to: recipients,
          ...(copies.length > 0 && { cc: copies }),
          subject,
          html,
        },
        { idempotencyKey },
      );
      if (sendResult.error) {
        throw new Error(sendResult.error.message);
      }
      emailSent = true;
      await recordEmailsSent(recipients.length + copies.length);
    } catch (err) {
      log.error(
        { err, event: 'health.check.email.failed' },
        'Failed to send health summary email',
      );
    }
  }

  // Yesterday's use of each provider limit, for the shared dashboard. After
  // the email, so a hung database can't hold that up.
  await logDailyLimitUsage(now);

  log.info(
    {
      event: 'health.check.summary',
      status,
      okCount,
      warnCount,
      failCount,
      unknownCount,
      emailSent,
    },
    `Health check complete (${status})`,
  );

  return { status, checks, okCount, warnCount, failCount, unknownCount, emailSent, spend };
}

function formatSubject(
  status: CheckStatus,
  failCount: number,
  warnCount: number,
): string {
  const base = '[Showbook health]';
  if (status === 'fail') return `${base} FAIL — ${failCount} failing check${failCount === 1 ? '' : 's'}`;
  if (status === 'warn') return `${base} WARN — ${warnCount} warning${warnCount === 1 ? '' : 's'}`;
  if (status === 'unknown') return `${base} UNKNOWN — Axiom unreachable`;
  return `${base} OK`;
}

export const _testing = { rollupStatus, formatSubject, etDateString };

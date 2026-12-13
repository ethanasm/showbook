/**
 * Yesterday's paid-API spend for the morning health email: the total, the
 * five highest-spending users and everyone who hit the per-user cap.
 *
 * "Yesterday" is the UTC day before the run, because the spend meter's day
 * is the UTC day. The job runs at 07:00 ET, which is 11:00 or 12:00 UTC, so
 * that day closed 11 to 12 hours earlier.
 */

import { inArray } from 'drizzle-orm';
import { dailySpendReport, pruneOldSpendCounters } from '@showbook/api';
import { db, users } from '@showbook/db';
import type { HealthSpendSummary } from '@showbook/emails';
import { child } from '@showbook/observability';

const log = child({ component: 'jobs.health-check.spend' });

/** How many users the email lists by spend. */
export const TOP_SPENDERS = 5;

export function previousUtcDay(now: Date): Date {
  const day = new Date(now.getTime());
  day.setUTCDate(day.getUTCDate() - 1);
  return day;
}

export interface SpendSummaryDeps {
  report?: typeof dailySpendReport;
  prune?: typeof pruneOldSpendCounters;
  /** Resolve user ids to a label for the email (the account's email). */
  labels?: (userIds: string[]) => Promise<Map<string, string>>;
}

async function emailLabels(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds));
  return new Map(rows.map((r) => [r.id, r.email ?? r.name ?? r.id]));
}

/**
 * Build the spend section. Never throws: on any failure it logs
 * `health.check.spend.failed` and returns null, which leaves the section
 * out of the email.
 */
export async function loadSpendSummary(
  now: Date,
  deps: SpendSummaryDeps = {},
): Promise<HealthSpendSummary | null> {
  try {
    const report = await (deps.report ?? dailySpendReport)(previousUtcDay(now));
    const top = report.users.filter((u) => u.spentUsd > 0).slice(0, TOP_SPENDERS);
    const capped = report.users.filter((u) => u.capReached);
    const ids = [...new Set([...top, ...capped].map((u) => u.userId))];
    const labels = await (deps.labels ?? emailLabels)(ids);
    // A deleted account still has counters: fall back to a neutral label.
    const label = (userId: string) => labels.get(userId) ?? 'deleted account';

    const summary: HealthSpendSummary = {
      day: report.day,
      totalUsd: report.totalUsd,
      systemUsd: report.systemUsd,
      capUsd: report.budgetUsd,
      topUsers: top.map((u) => ({ label: label(u.userId), spentUsd: u.spentUsd })),
      capReached: capped.map((u) => label(u.userId)),
    };

    // The report is the only reader of closed days' counters, so this job
    // is also where they get cleaned up.
    const pruned = await (deps.prune ?? pruneOldSpendCounters)();

    log.info(
      {
        event: 'health.check.spend',
        day: report.day,
        totalUsd: report.totalUsd,
        systemUsd: report.systemUsd,
        spenders: report.users.filter((u) => u.spentUsd > 0).length,
        capReached: capped.length,
        pruned,
      },
      'Spend summary built',
    );
    return summary;
  } catch (err) {
    log.warn({ err, event: 'health.check.spend.failed' }, 'Spend summary failed');
    return null;
  }
}

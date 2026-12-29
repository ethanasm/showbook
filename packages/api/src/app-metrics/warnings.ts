import { metricsLog, round } from './reading';

export type WarningKind = 'container_memory' | 'db_connections';

/**
 * `system.warning`, once per kind per UTC day. Its `limit` is the percentage
 * that triggers it, as in Vacation Price Tracker. The machine's own memory and
 * disk are watched by the hosting provider's alerts, so they have no kind here.
 */
export class SystemWarnings {
  private readonly warnedOn = new Map<WarningKind, string>();
  private readonly streaks = new Map<WarningKind, number>();

  /** `samplesInARow`: how many samples over the line it takes. */
  check(
    kind: WarningKind,
    reading: { used: number; limit: number; overPct: number; samplesInARow?: number },
    now: Date = new Date(),
  ): void {
    const { used, limit, overPct, samplesInARow = 1 } = reading;
    const usedPct = (used / limit) * 100;
    const streak = usedPct > overPct ? (this.streaks.get(kind) ?? 0) + 1 : 0;
    this.streaks.set(kind, streak);
    if (streak < samplesInARow) return;
    const day = now.toISOString().slice(0, 10);
    if (this.warnedOn.get(kind) === day) return;
    this.warnedOn.set(kind, day);
    metricsLog.warn(
      { event: 'system.warning', kind, used_pct: round(usedPct), limit: overPct },
      'A system limit is nearly used up',
    );
  }
}

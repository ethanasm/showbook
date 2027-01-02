/** The Shows tab's Stats: what was seen, by whom and where, and what it all cost. */

import { type Attendance, countsAsSeen } from '@showbook/shared';
import type { Kind } from './theme';

export interface StatsRow {
  kind: Kind;
  attendance?: Attendance | null;
  ticketStatus?: string | null;
  pricePaid: string | null;
  venue: { id: string; name: string; city: string | null };
  performers: { id: string; name: string; role: string }[];
}

export function priceCents(row: Pick<StatsRow, 'pricePaid'>): number {
  if (!row.pricePaid) return 0;
  const n = Number(row.pricePaid);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export interface Stats {
  total: number;
  spent: number;
  venueCount: number;
  artistCount: number;
  byKind: { kind: Kind; count: number }[];
  topPerformers: { id: string; name: string; count: number; kind: Kind }[];
  topVenues: { id: string; name: string; city: string | null; count: number }[];
}

export function buildStats(rows: StatsRow[]): Stats {
  let spent = 0;
  let total = 0;
  const venueCounts = new Map<string, { id: string; name: string; city: string | null; count: number }>();
  const performerCounts = new Map<string, { id: string; name: string; count: number; kind: Kind }>();
  const kindCounts = new Map<Kind, number>();

  for (const r of rows) {
    spent += priceCents(r);
    // What a missed or sold show cost is still spent, and it isn't one they saw.
    if (!countsAsSeen(r)) continue;
    total += 1;
    const v = venueCounts.get(r.venue.id);
    if (v) v.count += 1;
    else venueCounts.set(r.venue.id, { id: r.venue.id, name: r.venue.name, city: r.venue.city, count: 1 });

    kindCounts.set(r.kind, (kindCounts.get(r.kind) ?? 0) + 1);

    for (const p of r.performers) {
      if (p.role !== 'headliner') continue;
      const cur = performerCounts.get(p.id);
      if (cur) cur.count += 1;
      else performerCounts.set(p.id, { id: p.id, name: p.name, count: 1, kind: r.kind });
    }
  }

  const byKind: { kind: Kind; count: number }[] = [...kindCounts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);

  return {
    total,
    spent: Math.round(spent / 100),
    venueCount: venueCounts.size,
    artistCount: performerCounts.size,
    byKind,
    topPerformers: [...performerCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    topVenues: [...venueCounts.values()].sort((a, b) => b.count - a.count).slice(0, 5),
  };
}

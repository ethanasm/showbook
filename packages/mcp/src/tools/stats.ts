import { z } from 'zod';
import { countsAsSeen } from '@showbook/shared';
import { defineTool } from '../tool';
import type { ShowLikeRow } from '../shape';

interface Bucket {
  key: string;
  count: number;
}

function topN<T extends Bucket>(counts: Map<string, T>, n: number): T[] {
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, n);
}

/**
 * Aggregations over the user's shows. There is no stats procedure: the web
 * and mobile clients compute these from `shows.list` too, so this tool does
 * the same server-side rather than inventing a second definition of "count".
 */
export function computeStats(rows: ShowLikeRow[], top: number) {
  const byYear = new Map<string, number>();
  const byKind = new Map<string, number>();
  const artists = new Map<string, Bucket & { id: string; name: string }>();
  const venues = new Map<string, Bucket & { id: string; name: string; city: string | null }>();
  const cities = new Map<string, Bucket & { city: string }>();
  let spend = 0;
  let pricedShows = 0;
  let first: string | null = null;
  let last: string | null = null;

  for (const row of rows) {
    const year = row.date?.slice(0, 4) ?? 'undated';
    byYear.set(year, (byYear.get(year) ?? 0) + 1);
    byKind.set(row.kind, (byKind.get(row.kind) ?? 0) + 1);
    if (row.date) {
      if (!first || row.date < first) first = row.date;
      if (!last || row.date > last) last = row.date;
    }
    if (row.pricePaid !== null && row.pricePaid !== '') {
      const price = Number.parseFloat(row.pricePaid);
      if (Number.isFinite(price)) {
        spend += price;
        pricedShows += 1;
      }
    }
    // Count each artist once per show; theatre cast is a different question
    // ("who have I seen on stage"), matching performers.list's exclusion.
    const seen = new Set<string>();
    for (const sp of row.showPerformers) {
      if (sp.role === 'cast' || seen.has(sp.performer.id)) continue;
      seen.add(sp.performer.id);
      const a = artists.get(sp.performer.id) ?? {
        key: sp.performer.name,
        id: sp.performer.id,
        name: sp.performer.name,
        count: 0,
      };
      a.count += 1;
      artists.set(sp.performer.id, a);
    }
    if (row.venue) {
      const v = venues.get(row.venue.id) ?? {
        key: row.venue.name,
        id: row.venue.id,
        name: row.venue.name,
        city: row.venue.city,
        count: 0,
      };
      v.count += 1;
      venues.set(row.venue.id, v);
      if (row.venue.city) {
        const c = cities.get(row.venue.city) ?? {
          key: row.venue.city,
          city: row.venue.city,
          count: 0,
        };
        c.count += 1;
        cities.set(row.venue.city, c);
      }
    }
  }

  const strip = <T extends Bucket>({ key: _key, ...rest }: T) => rest;
  return {
    totalShows: rows.length,
    firstShow: first,
    lastShow: last,
    byYear: [...byYear.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([year, count]) => ({ year, count })),
    byKind: [...byKind.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([kind, count]) => ({ kind, count })),
    topArtists: topN(artists, top).map(strip),
    topVenues: topN(venues, top).map(strip),
    topCities: topN(cities, top).map(strip),
    spend: {
      total: Math.round(spend * 100) / 100,
      showsWithPrice: pricedShows,
      showsWithoutPrice: rows.length - pricedShows,
    },
  };
}

export const showStatsTool = defineTool({
  name: 'show_stats',
  title: 'Show stats',
  description:
    'Counts and rankings over the user\'s shows: total, first and last show, shows ' +
    'per year and per kind, top artists, venues and cities, and total spend ' +
    '(sum of recorded prices, missed and sold shows included; showsWithoutPrice says how many have none). ' +
    'Defaults to attended shows (state "past"); pass state "all" to include upcoming. ' +
    'Use this for every "how many" or "most" question.',
  input: z.object({
    year: z.number().int().min(1900).max(2100).optional(),
    kind: z.enum(['concert', 'theatre', 'comedy', 'festival']).optional(),
    state: z.enum(['past', 'ticketed', 'watching', 'all']).default('past'),
    top: z.number().int().min(1).max(50).default(10),
  }),
  write: false,
  async run({ year, kind, state, top }, { caller }) {
    const rows = (await caller.shows.list({
      year,
      kind,
      state: state === 'all' ? undefined : state,
    })) as ShowLikeRow[];
    // A past show they missed, sold or had cancelled isn't one they saw, but it was paid for.
    const counted = rows.filter((row) => row.state !== 'past' || countsAsSeen(row));
    return {
      filter: { year: year ?? null, kind: kind ?? null, state },
      ...computeStats(counted, top),
      spend: computeStats(rows, top).spend,
    };
  },
});

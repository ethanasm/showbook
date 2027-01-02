import { z } from 'zod';
import { defineTool } from '../tool';
import { compactShow, performerNames, venueSummary, type ShowLikeRow } from '../shape';

const KIND = z.enum(['concert', 'theatre', 'comedy', 'festival']);
const STATE = z.enum(['past', 'ticketed', 'watching']);
const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const profileTool = defineTool({
  name: 'profile',
  title: 'Who am I',
  description:
    "The signed-in user's Showbook at a glance: today's date (UTC), home regions, " +
    'show counts (logbook = attended, upcoming = ticketed or watching), and how many ' +
    'artists and venues are in their history. Call this first to resolve "this year", ' +
    '"last summer" and "near me".',
  input: z.object({}),
  write: false,
  async run(_args, { caller, now }) {
    const [prefs, counts, artistCount, venueCount] = await Promise.all([
      caller.preferences.get(),
      caller.shows.countsByMode(),
      caller.performers.count(),
      caller.venues.count(),
    ]);
    return {
      today: now().toISOString().slice(0, 10),
      regions: prefs.regions.map((r) => ({
        city: r.cityName,
        radiusMiles: r.radiusMiles,
        active: r.active,
      })),
      shows: { logbook: counts.logbook, upcoming: counts.upcoming },
      artistCount,
      venueCount,
    };
  },
});

export const searchTool = defineTool({
  name: 'search',
  title: 'Search my Showbook',
  description:
    "Search the user's own shows, artists and venues. Every word must match; a show " +
    'matches across its performers, title, tour, venue, city and year. Lists the first ' +
    'eight of each kind and the real totals. Returns ids to pass ' +
    'to get_show, get_artist or get_venue. Only searches what the user has logged; ' +
    'use find_events for shows they have not added.',
  input: z.object({ query: z.string().min(1).max(100) }),
  write: false,
  async run({ query }, { caller }) {
    return caller.search.global({ query });
  },
});

export const listShowsTool = defineTool({
  name: 'list_shows',
  title: 'List shows',
  description:
    "List the user's shows with filters. state: past = attended (the logbook), " +
    'ticketed = upcoming with tickets, watching = upcoming without tickets. ' +
    'text matches headliner, support, cast, production, tour, venue, stage and the ' +
    "user's own notes (use it for questions like \"the rainy show with Sam\"). " +
    'playsAt, when present, is the building the show is really in; venue is then only its presenter. ' +
    'Results are newest first unless order is "asc". Use show_stats for counts ' +
    'and rankings instead of counting rows yourself.',
  input: z.object({
    state: STATE.optional(),
    kind: KIND.optional(),
    year: z.number().int().min(1900).max(2100).optional(),
    dateFrom: ISO_DATE.optional().describe('Inclusive, YYYY-MM-DD'),
    dateTo: ISO_DATE.optional().describe('Inclusive, YYYY-MM-DD'),
    artistId: z.string().uuid().optional(),
    venueId: z.string().uuid().optional(),
    city: z.string().min(1).max(100).optional().describe('Venue city, case-insensitive'),
    text: z.string().min(1).max(100).optional(),
    order: z.enum(['desc', 'asc']).default('desc'),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  write: false,
  async run(args, { caller }) {
    const rows = (await caller.shows.list({
      state: args.state,
      kind: args.kind,
      year: args.year,
    })) as ShowLikeRow[];
    const city = args.city?.toLowerCase();
    const text = args.text?.toLowerCase();
    const filtered = rows.filter((row) => {
      if (args.dateFrom && (!row.date || row.date < args.dateFrom)) return false;
      if (args.dateTo && (!row.date || row.date > args.dateTo)) return false;
      if (args.artistId && !row.showPerformers.some((sp) => sp.performer.id === args.artistId)) {
        return false;
      }
      if (args.venueId && row.venue?.id !== args.venueId) return false;
      if (city && !row.venue?.city?.toLowerCase().includes(city)) return false;
      if (text) {
        const haystack = [
          row.productionName,
          row.tourName,
          row.notes,
          row.venue?.name,
          row.place?.name,
          ...performerNames(row),
        ]
          .filter(Boolean)
          .join('\n')
          .toLowerCase();
        if (!haystack.includes(text)) return false;
      }
      return true;
    });
    if (args.order === 'asc') filtered.reverse();
    const page = filtered.slice(0, args.limit);
    return {
      total: filtered.length,
      returned: page.length,
      shows: page.map((row) => compactShow(row)),
    };
  },
});

export const getShowTool = defineTool({
  name: 'get_show',
  title: 'Show details',
  description:
    'Everything about one of the user\'s shows: lineup, venue, seat, price, full notes, ' +
    'where it really plays when that is another building than the venue\'s (playsAt), ' +
    'and the setlist when one is recorded (setlists is keyed by performer id).',
  input: z.object({ showId: z.string().uuid() }),
  write: false,
  async run({ showId }, { caller }) {
    const show = (await caller.shows.detail({ showId })) as ShowLikeRow & {
      ticketUrl?: string | null;
    };
    return {
      ...compactShow(show, { fullNotes: true }),
      ticketUrl: show.ticketUrl ?? null,
      setlists: show.setlists ?? null,
      legacySetlist: show.setlist && show.setlist.length > 0 ? show.setlist : null,
    };
  },
});

export const getArtistTool = defineTool({
  name: 'get_artist',
  title: 'Artist history',
  description:
    "One artist and the user's history with them: whether they follow the artist, " +
    'how many shows, first and last seen, and every show (newest first).',
  input: z.object({ artistId: z.string().uuid() }),
  write: false,
  async run({ artistId }, { caller }) {
    const [artist, shows] = await Promise.all([
      caller.performers.detail({ performerId: artistId }),
      caller.performers.userShows({ performerId: artistId }),
    ]);
    return {
      artist: {
        id: artist.id,
        name: artist.name,
        isFollowed: artist.isFollowed,
        showCount: artist.showCount,
        firstSeen: artist.firstSeen,
        lastSeen: artist.lastSeen,
        nextShow: artist.nextShow,
      },
      shows: (shows as ShowLikeRow[]).map((row) => compactShow(row)),
    };
  },
});

export const getVenueTool = defineTool({
  name: 'get_venue',
  title: 'Venue history',
  description:
    "One venue and the user's history there: location, whether they follow it, " +
    'how many of their shows were there, how many upcoming announcements it has, ' +
    'and every show (newest first).',
  input: z.object({ venueId: z.string().uuid() }),
  write: false,
  async run({ venueId }, { caller }) {
    const [venue, shows] = await Promise.all([
      caller.venues.detail({ venueId }),
      caller.venues.userShows({ venueId }),
    ]);
    const summary = venueSummary(venue);
    return {
      venue: {
        ...summary,
        isFollowed: venue.isFollowed,
        userShowCount: venue.userShowCount,
        upcomingAnnouncements: venue.upcomingCount,
      },
      shows: (shows as ShowLikeRow[]).map((row) => compactShow({ ...row, venue: summary })),
    };
  },
});

export const listArtistsTool = defineTool({
  name: 'list_artists',
  title: 'List artists',
  description:
    "Artists in the user's history (theatre cast excluded) plus artists they follow, " +
    'ranked by number of shows. pastShows counts attended shows, futureShows upcoming ones.',
  input: z.object({
    followedOnly: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(50),
  }),
  write: false,
  async run({ followedOnly, limit }, { caller }) {
    const rows = await caller.performers.list();
    const picked = rows
      .filter((r) => !followedOnly || r.isFollowed)
      .sort((a, b) => Number(b.showCount) - Number(a.showCount) || a.name.localeCompare(b.name));
    return {
      total: picked.length,
      artists: picked.slice(0, limit).map((r) => ({
        id: r.id,
        name: r.name,
        isFollowed: r.isFollowed,
        showCount: Number(r.showCount),
        pastShows: r.pastShowsCount,
        futureShows: r.futureShowsCount,
        firstSeen: r.firstSeen,
        lastSeen: r.lastSeen,
        nextShow: r.nextShow,
      })),
    };
  },
});

export const listVenuesTool = defineTool({
  name: 'list_venues',
  title: 'List venues',
  description:
    'Venues where the user has shows, ranked by number of shows, with whether they follow each.',
  input: z.object({
    followedOnly: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(50),
  }),
  write: false,
  async run({ followedOnly, limit }, { caller }) {
    const rows = await caller.venues.list();
    const picked = rows
      .filter((r) => !followedOnly || r.isFollowed)
      .map((r) => ({
        ...venueSummary(r)!,
        isFollowed: r.isFollowed,
        pastShows: r.pastShowsCount,
        futureShows: r.futureShowsCount,
      }))
      .sort(
        (a, b) =>
          b.pastShows + b.futureShows - (a.pastShows + a.futureShows) ||
          a.name.localeCompare(b.name),
      );
    return { total: picked.length, venues: picked.slice(0, limit) };
  },
});

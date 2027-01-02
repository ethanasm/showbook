import { z } from 'zod';
import { defineTool } from '../tool';
import { venueSummary } from '../shape';

export const songsHeardMostTool = defineTool({
  name: 'songs_heard_most',
  title: 'Songs heard most',
  description:
    'Songs the user has heard live most often, from the setlists of their attended ' +
    'shows. Pass artistId to scope to one artist. Only covers shows with a recorded setlist.',
  input: z.object({
    artistId: z.string().uuid().optional(),
    limit: z.number().int().min(1).max(200).default(25),
  }),
  write: false,
  async run({ artistId, limit }, { caller }) {
    const rows = await caller.setlistIntel.songsHeardMost({ scope: artistId ?? 'all', limit });
    return {
      songs: rows.map((r) => ({
        title: r.title,
        artist: r.performerName,
        artistId: r.performerId,
        timesHeard: r.timesHeard,
        firstHeard: r.firstHeard,
        lastHeard: r.lastHeard,
      })),
    };
  },
});

export const predictedSetlistTool = defineTool({
  name: 'predicted_setlist',
  title: 'Predicted setlist',
  description:
    "Showbook's predicted setlist for one of the user's upcoming shows, built from the " +
    "artist's recent setlist.fm history. The result's shape depends on the artist's " +
    'style (fixed, rotating, theatrical, improvised); a "cold" result means there is ' +
    'not enough history yet, or with reason "needs_pro" that predictions need Showbook Pro. Not available for theatre productions.',
  input: z.object({ showId: z.string().uuid() }),
  write: false,
  async run({ showId }, { caller }) {
    return caller.setlistIntel.predictedSetlist({ showId });
  },
});

interface AnnouncementItem {
  id: string;
  kind: string;
  headliner: string;
  headlinerPerformerId: string | null;
  support: string[] | null;
  productionName: string | null;
  showDate: string;
  runEndDate: string | null;
  onSaleStatus: string;
  onSaleDate: Date | string | null;
  ticketUrl: string | null;
  venue: Parameters<typeof venueSummary>[0];
  regionCityName?: string;
}

function compactAnnouncement(a: AnnouncementItem) {
  return {
    announcementId: a.id,
    kind: a.kind,
    title: a.productionName ?? a.headliner,
    headliner: a.headliner,
    headlinerId: a.headlinerPerformerId,
    support: a.support ?? [],
    date: a.showDate,
    runEndDate: a.runEndDate,
    venue: venueSummary(a.venue),
    onSaleStatus: a.onSaleStatus,
    onSaleDate:
      a.onSaleDate instanceof Date ? a.onSaleDate.toISOString() : (a.onSaleDate ?? null),
    ticketUrl: a.ticketUrl,
    ...(a.regionCityName ? { nearRegion: a.regionCityName } : {}),
  };
}

export const discoverTool = defineTool({
  name: 'discover',
  title: 'Discover upcoming shows',
  description:
    'Upcoming announced shows Showbook has found for the user, soonest first. ' +
    'feed "followed_venues": at venues they follow; "followed_artists": by artists ' +
    'they follow; "near_me": anywhere inside their active home regions. Pass the ' +
    'returned cursor back to page (followed feeds only). To add one to the user\'s ' +
    'list, call add_show with its details.',
  input: z.object({
    feed: z.enum(['followed_venues', 'followed_artists', 'near_me']),
    limit: z.number().int().min(1).max(100).default(20),
    cursor: z.string().max(500).optional(),
  }),
  write: false,
  async run({ feed, limit, cursor }, { caller }) {
    if (feed === 'near_me') {
      const res = await caller.discover.nearbyFeed({ perRegionLimit: limit });
      if (!res.hasRegions) {
        return { items: [], note: 'The user has no active home regions. They can add one on Discover.' };
      }
      return {
        items: (res.items as AnnouncementItem[]).slice(0, limit).map(compactAnnouncement),
      };
    }
    const res =
      feed === 'followed_venues'
        ? await caller.discover.followedFeed({ limit, cursor })
        : await caller.discover.followedArtistsFeed({ limit, cursor });
    return {
      items: (res.items as AnnouncementItem[]).map(compactAnnouncement),
      nextCursor: res.nextCursor ?? null,
    };
  },
});

export const findEventsTool = defineTool({
  name: 'find_events',
  title: 'Find events on Ticketmaster',
  description:
    'Search Ticketmaster for upcoming events by artist, show or venue name. Use it to ' +
    "find a show the user wants to add; it does not search the user's own history " +
    '(use search for that). Results carry the venue and performer details add_show needs.',
  input: z.object({ query: z.string().min(2).max(100) }),
  write: false,
  async run({ query }, { caller }) {
    return { events: await caller.search.futureShows({ query }) };
  },
});

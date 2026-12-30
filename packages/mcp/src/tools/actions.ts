import { z } from 'zod';
import { defineTool } from '../tool';
import { compactShow, type ShowLikeRow } from '../shape';

const ISO_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const addShowTool = defineTool({
  name: 'add_show',
  title: 'Add a show',
  description:
    "Add a show to the user's Showbook. A past date lands in the logbook; a future " +
    'date lands in Upcoming, as ticketed when hasTickets is true (or a seat or price is ' +
    'given) and as watching otherwise. For concerts and comedy, headliner is the act; ' +
    'for theatre and festivals it is the production or festival name. Pass the ' +
    'Ticketmaster ids from find_events when you have them so the venue and artist ' +
    'match existing records. Check list_shows first to avoid adding a duplicate, and ' +
    'confirm the details with the user before calling.',
  input: z.object({
    kind: z.enum(['concert', 'theatre', 'comedy', 'festival']),
    headliner: z.string().min(1).max(200),
    headlinerTmAttractionId: z.string().max(64).optional(),
    support: z
      .array(
        z.object({
          name: z.string().min(1).max(200),
          tmAttractionId: z.string().max(64).optional(),
        }),
      )
      .max(30)
      .default([]),
    venue: z.object({
      name: z.string().min(1).max(200),
      city: z.string().min(1).max(100),
      stateRegion: z.string().max(100).optional(),
      country: z.string().max(100).optional(),
      tmVenueId: z.string().max(64).optional(),
    }),
    date: ISO_DATE,
    endDate: ISO_DATE.optional().describe('Last day of a festival. Other kinds are one night; leave it out'),
    hasTickets: z.boolean().optional(),
    seat: z.string().max(100).optional(),
    pricePaid: z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, 'Decimal amount, e.g. "79.50"')
      .optional(),
    ticketCount: z.number().int().min(1).max(20).optional(),
    tourName: z.string().max(200).optional(),
    notes: z.string().max(5000).optional(),
  }),
  write: true,
  async run(args, { caller }) {
    // `hasTickets` is read by shows.create once ethanasm/showbook#791 lands;
    // until then zod strips the unknown key and the seat/price rule decides.
    const payload = {
      kind: args.kind,
      headliner: { name: args.headliner, tmAttractionId: args.headlinerTmAttractionId },
      venue: args.venue,
      date: args.date,
      endDate: args.endDate,
      seat: args.seat,
      pricePaid: args.pricePaid,
      ticketCount: args.ticketCount ?? 1,
      tourName: args.tourName,
      notes: args.notes,
      hasTickets: args.hasTickets,
      performers: args.support.map((p, i) => ({
        name: p.name,
        tmAttractionId: p.tmAttractionId,
        role: 'support' as const,
        sortOrder: i + 1,
      })),
      sourceRefs: { mcp: true },
    };
    const created = (await caller.shows.create(payload)) as ShowLikeRow | undefined;
    if (!created) {
      return { added: false, reason: 'The show was saved but could not be reloaded.' };
    }
    return { added: true, show: compactShow(created) };
  },
});

export const followArtistTool = defineTool({
  name: 'follow_artist',
  title: 'Follow an artist',
  description:
    'Follow an artist so Showbook watches for their upcoming shows (they appear in ' +
    'discover feed "followed_artists"). Takes an artist id from search, list_artists ' +
    'or get_show.',
  input: z.object({ artistId: z.string().uuid() }),
  write: true,
  idempotent: true,
  async run({ artistId }, { caller }) {
    await caller.performers.follow({ performerId: artistId });
    return { following: true, artistId };
  },
});

export const unfollowArtistTool = defineTool({
  name: 'unfollow_artist',
  title: 'Unfollow an artist',
  description: 'Stop following an artist. Their shows already in the user\'s history are kept.',
  input: z.object({ artistId: z.string().uuid() }),
  write: true,
  destructive: true,
  idempotent: true,
  async run({ artistId }, { caller }) {
    await caller.performers.unfollow({ performerId: artistId });
    return { following: false, artistId };
  },
});

export const followVenueTool = defineTool({
  name: 'follow_venue',
  title: 'Follow a venue',
  description:
    'Follow a venue so Showbook watches its calendar (announcements appear in discover ' +
    'feed "followed_venues"). Takes a venue id from search, list_venues or get_show.',
  input: z.object({ venueId: z.string().uuid() }),
  write: true,
  idempotent: true,
  async run({ venueId }, { caller }) {
    await caller.venues.follow({ venueId });
    return { following: true, venueId };
  },
});

export const unfollowVenueTool = defineTool({
  name: 'unfollow_venue',
  title: 'Unfollow a venue',
  description: 'Stop following a venue. Shows already in the user\'s history are kept.',
  input: z.object({ venueId: z.string().uuid() }),
  write: true,
  destructive: true,
  idempotent: true,
  async run({ venueId }, { caller }) {
    await caller.venues.unfollow({ venueId });
    return { following: false, venueId };
  },
});

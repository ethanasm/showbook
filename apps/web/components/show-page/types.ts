import type { KeptNews, ShowClock, StagePlace, VenueInfo } from "@showbook/shared";

/** What the show page knows about the evening, from `shows.detail`. */
export interface ShowEvening {
  id: string;
  date: string | null;
  clock: ShowClock | null;
  plan: {
    doors: string | null;
    ends: string | null;
    entrance: string | null;
    entryNotes: string | null;
    updatedAt: string;
  } | null;
  listing: { source: string; checkedAt: string; room?: string | null } | null;
  /** The stage, when it has an address of its own. */
  place?: StagePlace | null;
  venueInfo: VenueInfo;
  news: KeptNews[];
  /** Venue emails can be forwarded here. */
  takesVenueEmail?: boolean;
  venue: {
    id: string;
    name: string;
    city: string | null;
    stateRegion?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    googlePlaceId?: string | null;
    outdoorSource?: string | null;
  };
}

import type { RateLimitOptions } from './rate-limit';

/**
 * Per-user, per-minute limits on the follow and unfollow mutations (venues
 * and artists each get their own bucket; see the routers for the keys).
 *
 * A follow inserts a row and queues a Ticketmaster ingest, so it is the one
 * that needs a ceiling: 30 a minute is far above anything a person does by
 * hand (every client follows one target per tap) and far below what a script
 * would send. Bulk follows do not come through here. The Spotify import
 * follows up to 500 artists inside one `spotifyImport.importSelected` call,
 * which has its own 3-a-minute limit on the mutation.
 *
 * An unfollow touches only our database, and clearing out a long follow list
 * from Preferences is a legitimate burst, so it gets twice the room.
 */
export const FOLLOW_RATE_LIMIT: RateLimitOptions = { max: 30, windowMs: 60_000 };
export const UNFOLLOW_RATE_LIMIT: RateLimitOptions = { max: 60, windowMs: 60_000 };

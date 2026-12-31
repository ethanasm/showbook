/**
 * The paid half of `/api/venue-photo/[venueId]`: charge for a Google Places
 * photo, fetch it, and retry once when Google has rotated the photo's name.
 *
 * One charge covers the request. The retry is only made when Google itself
 * refused the name, which it does not bill for. Once Google has answered with
 * its redirect the photo may have been billed, so a failure after that (the
 * image host, the content type, a refused redirect) is not retried.
 */

import { DEMO_USER_ID, isDemoUserId } from '@showbook/shared';
import type { FetchUpstreamResult } from './image-proxy';

/**
 * The public demo gets no Google venue photos: anyone can open it, and each
 * load is paid. Its venues show initials, the look of any venue without a
 * photo. Decided here, for web and app alike, so installed apps follow too.
 */
export function demoSkipsVenuePhoto(
  userId: string,
  venue: { photoUrl: string | null; googlePlaceId: string | null },
): boolean {
  const usesGoogle = venue.photoUrl
    ? !venue.photoUrl.startsWith('http')
    : Boolean(venue.googlePlaceId);
  return isDemoUserId(userId) && usesGoogle;
}

/**
 * Client-side proxy URL for a venue photo, or `null` when initials should
 * render directly without requesting `/api/venue-photo/[venueId]`.
 * Mirrors `demoSkipsVenuePhoto` so the public demo doesn't fire 404 image
 * requests for Google-Places-backed venues.
 */
export function venuePhotoSrc(
  venue: { id: string; photoUrl: string | null; googlePlaceId: string | null },
  isDemo: boolean,
): string | null {
  if (!venue.photoUrl && !venue.googlePlaceId) return null;
  if (isDemo && demoSkipsVenuePhoto(DEMO_USER_ID, venue)) return null;
  return `/api/venue-photo/${venue.id}`;
}

export interface VenuePhotoDeps {
  /** Charge one photo to the requesting user. Throws `DailyLimitError` past a limit. */
  charge: () => Promise<void>;
  fetchUpstream: (url: string) => Promise<FetchUpstreamResult>;
  /** Google's current name for the place's photo. Free. */
  lookupPhotoName: (googlePlaceId: string) => Promise<string | null>;
  mediaUrl: (photoName: string) => string | null;
  onRefresh: (upstreamStatus: number) => void;
  onRefreshFailed: (err: unknown) => void;
}

export async function fetchVenuePhoto(
  photo: { url: string; photoName: string; googlePlaceId: string | null },
  deps: VenuePhotoDeps,
): Promise<FetchUpstreamResult & { photoName: string }> {
  // Stored absolute URLs (Ticketmaster) are free.
  const isGoogle = !photo.photoName.startsWith('http');
  if (isGoogle) await deps.charge();

  const first = { ...(await deps.fetchUpstream(photo.url)), photoName: photo.photoName };
  if (first.ok || !isGoogle || !photo.googlePlaceId || first.redirected) return first;

  deps.onRefresh(first.upstream.status);
  try {
    const name = await deps.lookupPhotoName(photo.googlePlaceId);
    const url = name && name !== photo.photoName ? deps.mediaUrl(name) : null;
    if (!name || !url) return first;
    return { ...(await deps.fetchUpstream(url)), photoName: name };
  } catch (err) {
    deps.onRefreshFailed(err);
    return first;
  }
}

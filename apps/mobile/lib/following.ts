/**
 * Rows and copy for the Following screen. In lib/ so it sits inside the
 * mobile coverage gate; `app/following.tsx` is layout only.
 */

import type { FacetKey } from '@showbook/shared';
import { regionDetail } from './me-settings';

export interface FollowingRow {
  id: string;
  name: string;
  detail: string | null;
  /** A region that is saved but feeds nothing. */
  paused: boolean;
}

export const FOLLOWING_COPY: Record<
  FacetKey,
  { add: string; remove: string; empty: string; emptyDetail: string; failed: string }
> = {
  artists: {
    add: 'Follow an artist',
    remove: 'Unfollow',
    empty: 'No artists yet',
    emptyDetail: 'Follow one to hear about their new shows.',
    failed: "Couldn't load your artists",
  },
  venues: {
    add: 'Follow a venue',
    remove: 'Unfollow',
    empty: 'No venues yet',
    emptyDetail: 'Follow one to see everything it announces.',
    failed: "Couldn't load your venues",
  },
  regions: {
    add: 'Add a region',
    remove: 'Remove',
    empty: 'No regions yet',
    emptyDetail: 'Add one to see shows nearby.',
    failed: "Couldn't load your regions",
  },
};

/** The rows of one tab, by name; undefined until that list has loaded. */
export function followingRows(
  tab: FacetKey,
  lists: {
    artists?: readonly { id: string; name: string }[];
    venues?: readonly { id: string; name: string; city?: string | null }[];
    regions?: readonly { id: string; cityName: string; radiusMiles: number; active: boolean }[];
  },
): FollowingRow[] | undefined {
  const rows: Record<FacetKey, FollowingRow[] | undefined> = {
    artists: lists.artists?.map((a) => ({ id: a.id, name: a.name, detail: null, paused: false })),
    venues: lists.venues?.map((v) => ({
      id: v.id,
      name: v.name,
      detail: v.city && v.city !== 'Unknown' ? v.city : null,
      paused: false,
    })),
    regions: lists.regions?.map((r) => ({
      id: r.id,
      name: r.cityName,
      detail: regionDetail(r),
      paused: !r.active,
    })),
  };
  return rows[tab]?.sort((a, b) => a.name.localeCompare(b.name));
}

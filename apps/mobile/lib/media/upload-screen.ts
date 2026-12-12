/**
 * What the upload screen does when a batch ends, kept out of the component
 * so it can be tested.
 *
 * Leaving the screen (swipe back, Android back, a deep link replacing it)
 * does not cancel the batch: the loop keeps going off-screen and the files
 * finish. Cancelling there used to leave `pending` media rows, sometimes
 * with the blob already stored, that held the show's quota until the
 * nightly prune. Only the Close button cancels.
 *
 * After the user has left, nothing may touch the unmounted screen: no row
 * or spinner state, and no over-quota redirect pulling them away from
 * wherever they went. The show's media list is refreshed either way, since
 * show detail stays mounted under the upload screen and would otherwise
 * keep its cached list without the new tiles.
 */

export interface UploadBatchEnd {
  /** The screen is still mounted. */
  mounted: boolean;
  /** A file came back over the user's or the show's quota. */
  overQuotaHit: boolean;
}

export interface UploadBatchFinish {
  /** Refetch `media.listForShow` for the show. Always true. */
  invalidateMediaList: true;
  /** Clear the uploading state and the abort controller. */
  resetScreen: boolean;
  /** Where to send the user, if anywhere. */
  redirectTo: '/over-quota' | null;
}

export function finishUploadBatch({ mounted, overQuotaHit }: UploadBatchEnd): UploadBatchFinish {
  return {
    invalidateMediaList: true,
    resetScreen: mounted,
    redirectTo: mounted && overQuotaHit ? '/over-quota' : null,
  };
}

/**
 * Wrap a state setter so calls after unmount are dropped. The batch loop
 * outlives the screen, and its progress and status updates would otherwise
 * land on a component that is gone.
 */
export function whileMounted<A extends unknown[]>(
  mounted: { readonly current: boolean },
  fn: (...args: A) => void,
): (...args: A) => void {
  return (...args: A) => {
    if (mounted.current) fn(...args);
  };
}

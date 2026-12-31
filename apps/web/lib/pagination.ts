/**
 * The page to show after a list may have shrunk (a delete, an unfollow, a
 * wider window). Without this the last page can end up empty, and with one
 * page left there is no pager to go back with.
 */
export function clampPage(currentPage: number, totalPages: number): number {
  return Math.min(currentPage, Math.max(0, totalPages - 1));
}

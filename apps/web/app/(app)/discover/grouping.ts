/**
 * Which followed artists an announcement counts for.
 *
 * A single announcement may belong to MULTIPLE followed artists: the
 * headliner plus any followed support acts. Sam Short opening for Two Feet
 * should count on Sam Short's row AND on Two Feet's row in the Following
 * panel when both are followed.
 */

export type GroupableAnnouncement = {
  headlinerPerformerId: string | null;
  supportPerformerIds: string[] | null;
};

export function computeAnnouncementGroupKeys(
  item: GroupableAnnouncement,
  allFollowedArtists?: { id: string }[],
): string[] {
  const ids = new Set<string>();
  if (item.headlinerPerformerId) ids.add(item.headlinerPerformerId);
  if (item.supportPerformerIds) {
    for (const id of item.supportPerformerIds) ids.add(id);
  }
  // When the user has a known followed-artists list, restrict to those — an
  // announcement matched via support shouldn't count for an unrelated
  // support act (e.g. "Brothel" tagging along on a Two Feet show). If the
  // list isn't loaded yet, fall back to all ids.
  if (allFollowedArtists) {
    const followed = new Set(allFollowedArtists.map((a) => a.id));
    return [...ids].filter((id) => followed.has(id));
  }
  return [...ids];
}

/**
 * What the Add form saves for the lineup, and how a setlist.fm answer meets
 * what the form already holds. Pure, so the rules that protect the user's
 * own entries are testable without the page.
 */
import {
  setlistTotalSongs,
  type PerformerSetlist,
} from "@showbook/shared";
import type { ShowKind } from "@/components/design-system";
import type { HeadlinerData, PerformerData } from "@/app/(app)/add/types";

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A festival or a play is titled by its own name, so `shows.create` and
 * `shows.update` don't save their `headliner` as a performer. The name in the
 * form's main lineup box has to ride in the performer list instead: a
 * festival's headliner, a play's lead.
 *
 * `titles` are the show's own names (typed and stored). A show saved from
 * Discover carries its title as a headliner, which is not a performer.
 */
export function lineupToSave(args: {
  kind: ShowKind;
  headliner: HeadlinerData;
  performers: readonly PerformerData[];
  titles: readonly (string | null | undefined)[];
}): PerformerData[] {
  const { kind, headliner, performers, titles } = args;
  const lineup = [...performers];
  const name = headliner.name.trim();
  if ((kind !== "festival" && kind !== "theatre") || !name) return lineup;
  if (titles.some((title) => title && sameName(title, name))) return lineup;
  if (lineup.some((p) => sameName(p.name, name))) return lineup;
  return [
    {
      ...headliner,
      name,
      role: kind === "theatre" ? "cast" : "headliner",
      sortOrder: 0,
    },
    ...lineup.map((p, i) => ({ ...p, sortOrder: i + 1 })),
  ];
}

/**
 * Put a setlist fetched on its own into the form, but only over nothing or
 * over the last one fetched on its own. A setlist the user typed, corrected
 * or saved earlier stays; the form's "Fetch" button is how they replace it.
 */
export function mergeAutoSetlist(
  current: Record<string, PerformerSetlist>,
  name: string,
  fetched: PerformerSetlist,
  previousAuto: PerformerSetlist | undefined,
): Record<string, PerformerSetlist> {
  const existing = current[name];
  if (existing && existing !== previousAuto && setlistTotalSongs(existing) > 0) {
    return current;
  }
  return { ...current, [name]: fetched };
}

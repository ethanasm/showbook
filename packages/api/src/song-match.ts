/**
 * Is a search result the song we asked for? Shared by the iTunes preview
 * lookup and the Apple Music catalog and library lookups, whose searches
 * rank loosely: a cover, or another song by the same artist, can come first.
 */

/** Lower-case words, with accents and punctuation removed; "&" is "and". */
function words(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f'\u2018\u2019]/g, '')
    .toLowerCase()
    .replace(/[&+]/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Not the artist's own recording, whatever the title says. */
const IMITATION = /\b(karaoke|tribute|cover|covers|instrumental|originally|style)\b/;

/** Title suffixes that still name the same song. */
const SAME_SONG =
  /\b(live|remaster|remastered|feat|ft|featuring|with|from|version|edit|mix|mono|stereo|explicit|bonus|acoustic|demo|single|deluxe)\b/;

/**
 * `title` without its trailing "(Live)", "[feat. X]" or " - 2011 Remaster"
 * parts. A part that says nothing we recognise is kept, since it may be the
 * song's name ("Time (Clock of the Heart)"). Null for an imitation.
 */
function baseTitle(title: string): string | null {
  let rest = title.trim();
  for (;;) {
    const opener = rest.endsWith(')') ? '(' : rest.endsWith(']') ? '[' : ' - ';
    const at = rest.lastIndexOf(opener);
    if (at <= 0) return words(rest);
    const part = words(rest.slice(at));
    if (IMITATION.test(part)) return null;
    if (!SAME_SONG.test(part)) return words(rest);
    rest = rest.slice(0, at).trim();
  }
}

/** 2 for the same title, 1 for the same song with a suffix, 0 otherwise. */
export function titleScore(found: string, wanted: string): number {
  const target = words(wanted);
  if (!target) return 0;
  if (words(found) === target) return 2;
  const base = baseTitle(found);
  return base !== null && base === baseTitle(wanted) ? 1 : 0;
}

const withoutThe = (name: string): string => words(name).replace(/^the (?=.)/, '');

/** 2 when the credit is the artist, 1 when it is one of several, else 0. */
export function artistScore(credit: string, wanted: string): number {
  const target = withoutThe(wanted);
  if (!target) return 0;
  if (withoutThe(credit) === target) return 2;
  const parts = credit.split(/[,&+/]| (?:feat|ft|featuring|with|and|x)\.? /i);
  return parts.some((part) => withoutThe(part) === target) ? 1 : 0;
}

export interface SongName {
  title: string;
  artist: string;
}

/**
 * 0 when `found` is not `wanted`; higher is closer. Title first: the studio
 * version by "X & Y" beats a live cut by "X".
 */
export function matchScore(found: SongName, wanted: SongName): number {
  const byTitle = titleScore(found.title, wanted.title);
  const byArtist = artistScore(found.artist, wanted.artist);
  return byTitle && byArtist ? byTitle * 10 + byArtist : 0;
}

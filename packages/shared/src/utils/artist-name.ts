function key(name: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/^\s*the\s+/, '');
  // A name made only of symbols ("!!!") has nothing else to compare.
  return plain.replace(/[^\p{L}\p{N}]/gu, '') || plain.trim();
}

/**
 * Whether two spellings are the same name, whatever the case, accents,
 * punctuation or leading "The". A catalog search returns its closest guess
 * even when it has nobody by that name, so check before storing its id.
 */
export function isSameArtistName(a: string, b: string): boolean {
  return key(a) === key(b);
}

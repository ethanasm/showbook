import type { TMVenue } from './ticketmaster';

const MAX = 2_000;

const ENTITIES: Record<string, string> = { amp: '&', nbsp: ' ', quot: '"', lt: '<', gt: '>', ndash: '–', mdash: '–', rsquo: '’', lsquo: '‘' };

const plain = (text: string | undefined) =>
  text
    ?.replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(amp|nbsp|quot|apos|lt|gt|#0*39|rsquo|lsquo|ndash|mdash);/gi, (_, name: string) => ENTITIES[name.toLowerCase()] ?? "'")
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim() || null;

/** What Ticketmaster says about getting in: the street, and the rules for everyone and for children. */
export function venueGuide({ address, generalInfo }: Pick<TMVenue, 'address' | 'generalInfo'>): {
  address: string | null;
  entryGuide: string | null;
} {
  const child = plain(generalInfo?.childRule);
  const rules = [plain(generalInfo?.generalRule), child && `Children: ${child}`].filter(Boolean).join('\n');
  return { address: plain(address?.line1)?.slice(0, 200) ?? null, entryGuide: rules.slice(0, MAX) || null };
}

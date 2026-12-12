// Stale-URL recovery for `/api/performer-photo/[performerId]`. Lives in
// `lib/` so the source order can be unit-tested with injected lookups
// (route files can't export helpers, and mock.module is unavailable).
//
// When a stored `performers.image_url` stops serving, try a fresh URL from
// each source the performer has, in order, and keep the first one the
// proxy can actually fetch:
//   1. Wikidata P18, when the row has a QID. A theatre cast member's
//      headshot came from here; going to Ticketmaster first would replace
//      it with whatever same-named attraction TM returns. This is also how
//      a stored Commons URL heals if Wikimedia changes its redirect shape
//      again, as it did to Special:FilePath in December 2026.
//   2. Ticketmaster, by attraction id or exact name.

import {
  fetchUpstream,
  isProxyableUrl,
  type FetchUpstreamResult,
} from './image-proxy';

export type RecoverySource = 'wikidata' | 'ticketmaster';

export type RecoveredImage = {
  result: FetchUpstreamResult;
  imageUrl: string;
  tmAttractionId: string | null;
  source: RecoverySource;
};

type Candidate = { imageUrl: string; tmAttractionId: string | null };

export type RecoveryDeps = {
  resolveWikidataImage: (qid: string) => Promise<string | null>;
  lookupTmImage: () => Promise<Candidate | null>;
  fetchUpstream?: (url: string) => Promise<FetchUpstreamResult>;
  onSourceError?: (source: RecoverySource, err: unknown) => void;
};

export async function recoverStaleImage(
  staleUrl: string,
  wikidataQid: string | null,
  deps: RecoveryDeps,
): Promise<RecoveredImage | null> {
  const fetchImpl = deps.fetchUpstream ?? ((url: string) => fetchUpstream(url));

  const sources: Array<{
    source: RecoverySource;
    resolve: () => Promise<Candidate | null>;
  }> = [];
  if (wikidataQid) {
    sources.push({
      source: 'wikidata',
      resolve: async () => {
        const imageUrl = await deps.resolveWikidataImage(wikidataQid);
        return imageUrl ? { imageUrl, tmAttractionId: null } : null;
      },
    });
  }
  sources.push({ source: 'ticketmaster', resolve: deps.lookupTmImage });

  for (const { source, resolve } of sources) {
    try {
      const candidate = await resolve();
      if (
        !candidate ||
        candidate.imageUrl === staleUrl ||
        !isProxyableUrl(candidate.imageUrl)
      ) {
        continue;
      }
      const result = await fetchImpl(candidate.imageUrl);
      if (result.ok) {
        return { result, ...candidate, source };
      }
    } catch (err) {
      deps.onSourceError?.(source, err);
    }
  }
  return null;
}

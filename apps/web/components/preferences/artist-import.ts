import type { MusicService } from "@/lib/account-access";

/** An artist from a music service, matched to Ticketmaster where possible. */
export type ListedArtist = {
  id: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
  tmMatch: {
    tmAttractionId: string;
    name: string;
    imageUrl: string | null;
    musicbrainzId: string | null;
  } | null;
  alreadyFollowed: boolean;
};

export type ArtistImportPhase =
  | "idle"
  | "connecting"
  | "loading"
  | "picking"
  | "importing"
  | "done";

/** What the import row, modal and picker need, from either service's hook. */
export interface ArtistImportFlow {
  service: MusicService;
  phase: ArtistImportPhase;
  artists: ListedArtist[] | null;
  meta: { total: number; resolved: number; truncated: boolean } | null;
  selected: Set<string>;
  error: string | null;
  importedCount: number | null;
  isImporting: boolean;
  startConnect: () => void;
  loadArtists: () => void;
  toggle: (id: string, importable: boolean) => void;
  submitImport: () => void;
  reset: () => void;
}

/** What each service calls the artists it gives us. */
export const ARTIST_SOURCE: Record<MusicService, string> = {
  spotify: "the artists you follow on Spotify",
  appleMusic: "the artists in your Apple Music library",
};

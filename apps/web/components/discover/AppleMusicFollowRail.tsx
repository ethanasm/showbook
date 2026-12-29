"use client";

import { useCallback, useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { dailyLimitCopy, getDailyLimit } from "@/lib/daily-limit";
import { trpc } from "@/lib/trpc";
import "./spotify-follow-rail.css";

/**
 * Artists from the user's Apple Music library that they don't follow here
 * yet: the counterpart of `SpotifyFollowRail`, with the same cards. There is
 * no "Follow them all", since a library can hold hundreds; the header opens
 * the import picker instead.
 *
 * Hidden when Apple Music isn't connected and when nothing is left to follow.
 */
export function AppleMusicFollowRail({ onImport }: { onImport: () => void }) {
  const utils = trpc.useUtils();
  const status = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    staleTime: 60_000,
  });
  const query = trpc.appleMusic.artistsToFollow.useQuery(undefined, {
    enabled: status.data?.connected === true,
    staleTime: 5 * 60_000,
    retry: false,
  });
  // Cards leave as soon as they are acted on, and come back if that failed.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback((name: string, isGone: boolean) => {
    setGone((prev) => {
      const next = new Set(prev);
      if (isGone) next.add(name);
      else next.delete(name);
      return next;
    });
  }, []);

  const skip = trpc.appleMusic.skipArtist.useMutation({
    onError: (_err, { name }) => mark(name, false),
  });
  const follow = trpc.appleMusic.followArtist.useMutation({
    meta: { errorToast: false },
    onSuccess: ({ followed }, { name }) => {
      // Not on Ticketmaster, so following would do nothing. Don't offer again.
      if (!followed) {
        toast(`Ticketmaster doesn't list ${name}, so there are no dates to follow.`);
        skip.mutate({ name });
        return;
      }
      void utils.performers.followed.invalidate();
      void utils.performers.list.invalidate();
      void utils.discover.followedArtistsFeed.invalidate();
      void utils.discover.ingestStatus.invalidate();
    },
    onError: (err, { name }) => {
      mark(name, false);
      const limit = getDailyLimit(err);
      if (limit) {
        toast.error(dailyLimitCopy(limit).body);
        return;
      }
      toast.error(`Couldn't follow ${name}. Try again later.`);
    },
  });

  const artists = (query.data ?? []).filter((a) => !gone.has(a.name));
  if (!status.data?.connected || artists.length === 0) return null;

  return (
    <section data-testid="apple-music-follow-rail" className="spotify-follow-rail">
      <header className="spotify-follow-rail__header">
        <div>
          <div className="spotify-follow-rail__kicker">In your Apple Music library</div>
          <div className="spotify-follow-rail__hint">
            Tap follow to track them on Showbook too.
          </div>
        </div>
        <button type="button" className="spotify-follow-rail__follow-all" onClick={onImport}>
          Choose from your library
        </button>
      </header>
      <div className="spotify-follow-rail__scroller">
        {artists.map(({ name, imageUrl }) => (
          <article
            key={name}
            className="spotify-follow-rail__card"
            data-testid="apple-music-follow-rail-card"
          >
            <div className="spotify-follow-rail__avatar">
              {imageUrl ? (
                // As on the Spotify rail: not worth an optimizer hop per card.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" width={48} height={48} loading="lazy" />
              ) : (
                <span aria-hidden="true">♪</span>
              )}
            </div>
            <div className="spotify-follow-rail__name">{name}</div>
            <div className="spotify-follow-rail__genre">Apple Music</div>
            <div className="spotify-follow-rail__actions">
              <button
                type="button"
                className="spotify-follow-rail__follow"
                aria-label={`Follow ${name}`}
                onClick={() => {
                  mark(name, true);
                  follow.mutate({ name });
                }}
              >
                <Check aria-hidden="true" /> Follow
              </button>
              <button
                type="button"
                className="spotify-follow-rail__skip"
                aria-label={`Hide ${name}`}
                onClick={() => {
                  mark(name, true);
                  skip.mutate({ name });
                }}
              >
                Hide
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

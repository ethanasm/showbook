/**
 * HypePlaylistCard (mobile) — a compact row per music service the account
 * uses. The whole row is the tap target; there is no separate button.
 *
 * Behavior parity with web:
 *  - First tap without a connection slides up the `MusicConnectSheet` and
 *    resumes the action on success.
 *  - Once the playlist exists, tapping opens it in the service's app
 *    (`lib/open-playlist.ts`). On an iPhone, Apple Music can only open the
 *    library for a private playlist, so the row says which one to look for.
 *  - SI-05 hide rule (rotating / improvised pre-show) is enforced at
 *    the caller — `pickSetlistView` + `shouldRenderHypePlaylistCard`
 *    already gate this card out of the layout.
 */

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from '@/lib/icons';

import { enabledMusicServices, MUSIC_SERVICE_NAME, type MusicService } from '@/lib/account-access';
import { useAppleMusicConnection } from '@/lib/apple-music-connection';
import { openPlaylist, opensLibraryOnly } from '@/lib/open-playlist';
import { useTheme } from '@/lib/theme';
import { useAccountAccess } from '@/lib/useAccountAccess';
import { AppleMusicMark, SpotifyMark } from '../BrandIcons';
import { RADII } from '@/lib/theme-utils';
import { hapticSuccess } from '@/lib/haptics';
import { trpc } from '@/lib/trpc';
import { useNetwork } from '@/lib/network';
import { useSpotifyConnection } from '@/lib/spotify-connection';
import { MusicConnectSheet } from '../MusicConnectSheet';
import { describePlaylistExportFailure } from '@/lib/setlist-intel';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox } from '@/lib/cache/db';
import type { PendingMutation } from '@/lib/cache/outbox';

export interface HypePlaylistCardProps {
  showId: string;
  /** Performer whose songs the playlist is built from — the festival
   *  Setlist tab passes the chip-rail selection so each lineup
   *  artist gets its own playlist row; single-artist concerts pass
   *  the headliner. */
  performerId: string;
  artist: string;
  kind: 'hype' | 'heard';
  trackCount: number;
  approxMinutes: number | null;
}

/** An existing playlist, as far as the row needs it. */
interface ExistingPlaylist {
  url: string;
  /** Internal sentinel — set while the create waits in the outbox, so the row
   *  shows "Queued" instead of the create action. Cleared on reconcile. */
  pending?: boolean;
}

interface CreateResult {
  missing: unknown[];
  trackCount: number;
  requested: number;
}

interface PlaylistInput {
  showId: string;
  performerId: string;
  kind: 'hype' | 'heard';
}

interface RowConnection {
  requireConnection: (action: () => void | Promise<void>) => Promise<void>;
  sheetOpen: boolean;
  closeSheet: () => void;
  startConnect: () => Promise<void>;
  busy: boolean;
  error: string | null;
}

interface ServiceRowProps extends HypePlaylistCardProps {
  /** Say which service the row is for, when the account uses both. */
  named: boolean;
}

export function HypePlaylistCard(props: HypePlaylistCardProps): React.JSX.Element {
  const services = enabledMusicServices(useAccountAccess());
  const named = services.length > 1;
  return (
    <View testID={`hype-playlist-card-${props.kind}`} style={styles.stack}>
      {services.map((service) =>
        service === 'spotify' ? (
          <SpotifyRow key={service} {...props} named={named} />
        ) : (
          <AppleMusicRow key={service} {...props} named={named} />
        ),
      )}
    </View>
  );
}

function SpotifyRow(props: ServiceRowProps): React.JSX.Element {
  const { showId, performerId, kind } = props;
  const utils = trpc.useUtils();
  const query = trpc.spotify.existingPlaylist.useQuery({ showId, kind, performerId });
  const row = query.data as { spotifyUrl: string; pending?: boolean } | null | undefined;
  return (
    <PlaylistRow
      {...props}
      service="spotify"
      connection={useSpotifyConnection()}
      existing={row ? { url: row.spotifyUrl, pending: row.pending } : null}
      queryKey={[
        ['spotify', 'existingPlaylist'],
        { input: { showId, kind, performerId }, type: 'query' },
      ]}
      queuedRow={{ playlistId: 'pending', spotifyUrl: '', ...EMPTY_ROW }}
      mutation={kind === 'hype' ? 'spotify.createHypePlaylist' : 'spotify.createHeardPlaylist'}
      create={(input) =>
        kind === 'hype'
          ? utils.client.spotify.createHypePlaylist.mutate(input)
          : utils.client.spotify.createHeardPlaylist.mutate(input)
      }
      refresh={() => void utils.spotify.existingPlaylist.invalidate({ showId, kind, performerId })}
    />
  );
}

function AppleMusicRow(props: ServiceRowProps): React.JSX.Element {
  const { showId, performerId, kind } = props;
  const utils = trpc.useUtils();
  const query = trpc.appleMusic.existingPlaylist.useQuery({ showId, kind, performerId });
  const row = query.data as ExistingPlaylist | null | undefined;
  return (
    <PlaylistRow
      {...props}
      service="appleMusic"
      connection={useAppleMusicConnection()}
      existing={row ?? null}
      note={
        query.isLoading || row?.url
          ? undefined
          : 'Will be public on Apple Music, with your name'
      }
      queryKey={[
        ['appleMusic', 'existingPlaylist'],
        { input: { showId, kind, performerId }, type: 'query' },
      ]}
      queuedRow={{ playlistId: 'pending', url: '', ...EMPTY_ROW }}
      mutation="appleMusic.createPlaylist"
      create={(input) => utils.client.appleMusic.createPlaylist.mutate(input)}
      refresh={() => {
        void utils.appleMusic.existingPlaylist.invalidate({ showId, kind, performerId });
        // The server drops a connection Apple no longer accepts.
        void utils.appleMusic.connectionStatus.invalidate();
      }}
    />
  );
}

const EMPTY_ROW = { trackCount: 0, durationMs: 0, pending: true };

function PlaylistRow({
  service,
  named,
  showId,
  performerId,
  artist,
  kind,
  trackCount,
  approxMinutes,
  connection,
  existing,
  note,
  queryKey,
  queuedRow,
  mutation,
  create,
  refresh,
}: ServiceRowProps & {
  service: MusicService;
  connection: RowConnection;
  existing: ExistingPlaylist | null;
  /** Shown under the row until there is a status to show. */
  note?: string;
  /** The service's `existingPlaylist` cache entry, and what to park there
   *  while the create is queued. */
  queryKey: QueryKey;
  queuedRow: object;
  mutation: PendingMutation;
  create: (input: PlaylistInput) => Promise<CreateResult>;
  refresh: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const queryClient = useQueryClient();
  const network = useNetwork();
  const name = MUSIC_SERVICE_NAME[service];
  const Mark = service === 'spotify' ? SpotifyMark : AppleMusicMark;
  // Spotify's row keeps the ids it had when it was the only one.
  const testPrefix = `hype-card-${kind}${service === 'spotify' ? '' : '-apple-music'}`;

  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const [isCreating, setIsCreating] = React.useState(false);

  const isQueued = existing?.pending === true;
  const songs = `${trackCount} song${trackCount === 1 ? '' : 's'}`;
  const inLibrary = existing?.url ? opensLibraryOnly(service, existing.url) : false;
  const length = approxMinutes != null ? `~${approxMinutes} min · in show order` : 'In show order';

  let headlineText = kind === 'hype' ? `Spin up ${songs} you'll hear` : `Save ${songs} to ${name}`;
  if (inLibrary) headlineText = `Find it in ${name}`;
  else if (existing?.url) headlineText = kind === 'hype' ? 'Open hype playlist' : `Open in ${name}`;

  let subCopy = named && kind === 'hype' ? `On ${name} · ${length}` : length;
  if (isQueued) subCopy = "Queued — we'll create it when you're back online";
  // The start of the name `buildPlaylistName` gives it.
  else if (inLibrary) {
    subCopy = `In your Library as “${kind === 'hype' ? 'Hype' : 'I Heard'}: ${artist}”`;
  }

  let spokenLabel = named ? `${headlineText}, ${name}` : headlineText;
  // The second line says which playlist to look for.
  if (inLibrary) spokenLabel = `${headlineText}. ${subCopy}`;

  const performCreate = async (): Promise<void> => {
    setStatusMsg(null);
    setIsCreating(true);
    const setRow = (row: unknown): void => {
      queryClient.setQueryData(queryKey, row);
    };
    try {
      const { result } = await runOptimisticMutation<PlaylistInput, unknown, CreateResult>({
        mutation,
        input: { showId, performerId, kind },
        outbox: getCacheOutbox(),
        call: create,
        // Flip to the queued state at once so nobody taps twice. Reconcile
        // refetches the real URL.
        optimistic: {
          snapshot: () => queryClient.getQueryData(queryKey),
          apply: () => setRow(queuedRow),
          // `setQueryData(key, undefined)` is a React Query no-op, so an empty
          // cache is rolled back to `null`, the server's "no playlist yet".
          rollback: (snap) => setRow(snap ?? null),
        },
        // Terminal rejections (expired session, missing scopes, empty
        // setlist, …) would fail identically on replay — don't leave
        // them queued. Transport failures stay queued for the reconnect
        // replay.
        dropOnFailure: (err) =>
          !describePlaylistExportFailure(err, network.online, service).keepQueued,
        reconcile: refresh,
      });
      void hapticSuccess();
      const made = result.trackCount;
      setStatusMsg(
        result.missing.length > 0
          ? `Created — ${made} of ${result.requested} found on ${name}`
          : `Created — ${made} song${made === 1 ? '' : 's'} on ${name}`,
      );
    } catch (err) {
      const plan = describePlaylistExportFailure(err, network.online, service);
      if (plan.keepQueued) {
        // The outbox row survives for the reconnect replay, so show the
        // queued state again after the runner's rollback; it also keeps the
        // row disabled, since a second tap would queue a second create. The
        // replay dispatcher refetches `existingPlaylist` when the row settles.
        setRow(queuedRow);
      } else {
        refresh();
      }
      setStatusMsg(plan.message);
    } finally {
      setIsCreating(false);
    }
  };

  const handlePress = async (): Promise<void> => {
    if (existing?.url) await openPlaylist(service, existing.url);
    else await connection.requireConnection(performCreate);
  };

  return (
    <View>
      <Pressable
        testID={`${testPrefix}-primary`}
        accessibilityRole="button"
        accessibilityLabel={spokenLabel}
        onPress={() => {
          void handlePress();
        }}
        disabled={isCreating || isQueued}
        style={({ pressed }) => [
          styles.card,
          {
            backgroundColor: colors.accent,
            opacity: pressed ? 0.88 : isQueued ? 0.7 : 1,
          },
        ]}
      >
        <View style={[styles.iconCircle, { backgroundColor: colors.accentText }]}>
          <Mark size={18} />
        </View>
        <View style={styles.copy}>
          <Text style={[styles.headline, { color: colors.accentText }]} numberOfLines={1}>
            {headlineText}
          </Text>
          <Text
            style={[styles.sub, { color: colors.accentText }]}
            numberOfLines={inLibrary ? 2 : 1}
          >
            {subCopy}
          </Text>
        </View>
        {isCreating ? (
          <ActivityIndicator size="small" color={colors.accentText} />
        ) : isQueued ? null : (
          <ChevronRight size={18} color={colors.accentText} strokeWidth={2.25} />
        )}
      </Pressable>
      {statusMsg ? (
        <Text testID={`${testPrefix}-status`} style={[styles.status, { color: colors.muted }]}>
          {statusMsg}
        </Text>
      ) : note ? (
        <Text testID={`${testPrefix}-note`} style={[styles.status, { color: colors.muted }]}>
          {note}
        </Text>
      ) : null}
      <MusicConnectSheet
        service={service}
        open={connection.sheetOpen}
        ctaLabel={
          kind === 'hype'
            ? `Connect ${name} to spin up the hype playlist for ${artist}.`
            : `Connect ${name} to save tonight's setlist.`
        }
        error={connection.error}
        busy={connection.busy}
        onConnect={() => {
          void connection.startConnect();
        }}
        onClose={connection.closeSheet}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  card: {
    marginHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADII.lg,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  headline: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 20,
  },
  sub: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    lineHeight: 16,
    marginTop: 1,
  },
  status: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    lineHeight: 16,
    marginTop: 8,
    marginHorizontal: 16,
    textAlign: 'center',
  },
});

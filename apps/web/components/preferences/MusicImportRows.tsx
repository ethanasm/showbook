"use client";

import { Music } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Toggle } from "@/components/design-system";
import { SettingRow, SettingsCard } from "@/components/PreferencesPrimitives";
import {
  MUSIC_SERVICE_NAME,
  MUSIC_SERVICES,
  type MusicService,
} from "@/lib/account-access";
import { ExternalSourceDisclaimer } from "../external-connection/ExternalSourceDisclaimer";
import { SpotifyNotice } from "../external-connection/SpotifyNotice";
import { ARTIST_SOURCE, type ArtistImportFlow } from "./artist-import";
import { ArtistImportPicker } from "./ArtistImportPicker";
import { useAppleMusicImport } from "./useAppleMusicImport";
import { useSpotifyImport } from "./useSpotifyImport";
import "./settings.css";

/**
 * The switch for each music service the account can have. Off hides the
 * service everywhere; the connection stays until it is disconnected.
 * Renders nothing while loading and for an account that can have none.
 */
export function MusicServicesCard() {
  const utils = trpc.useUtils();
  const access = trpc.account.access.useQuery(undefined, { staleTime: 60_000 });
  const setService = trpc.account.setMusicService.useMutation({
    onSuccess: async () => {
      await utils.account.access.invalidate();
      void utils.spotify.connectionStatus.invalidate();
      void utils.appleMusic.connectionStatus.invalidate();
    },
  });
  const setPublic = trpc.account.setAppleMusicPlaylistsPublic.useMutation({
    // Also after an error: the change may have been saved.
    onSettled: () => utils.account.access.invalidate(),
  });
  const playlistsPublic = setPublic.isPending
    ? setPublic.variables.on
    : access.data?.appleMusicPlaylistsPublic === true;
  const music = access.data?.music;
  const available = MUSIC_SERVICES.filter((service) => music?.[service].available);
  if (!music || available.length === 0) return null;
  return (
    <SettingsCard
      id="music"
      title="Music services"
      sub="playlists from your setlists, and the artists you listen to"
    >
      {available.map((service) => {
        const pending =
          setService.isPending && setService.variables.service === service;
        return (
          <SettingRow
            key={service}
            label={MUSIC_SERVICE_NAME[service]}
            description={
              music[service].on
                ? "shown on shows, songs and Discover"
                : "hidden everywhere; your connection is kept until you disconnect"
            }
          >
            <Toggle
              ariaLabel={`Use ${MUSIC_SERVICE_NAME[service]}`}
              checked={pending ? setService.variables.on : music[service].on}
              onChange={(on) => setService.mutate({ service, on })}
              disabled={setService.isPending}
            />
          </SettingRow>
        );
      })}
      {music.appleMusic.available && music.appleMusic.on ? (
        <SettingRow
          label="Make my playlists public"
          description={
            playlistsPublic
              ? "anyone can see new Apple Music playlists and your name; turning this off doesn't hide those"
              : "new Apple Music playlists are private; public ones open directly, but anyone can see them and your name"
          }
        >
          <Toggle
            ariaLabel="Make my playlists public on Apple Music"
            checked={playlistsPublic}
            onChange={(on) => setPublic.mutate({ on })}
            disabled={setPublic.isPending}
          />
        </SettingRow>
      ) : null}
    </SettingsCard>
  );
}

/**
 * The Spotify row of the Followed artists card: connect, refresh the
 * followed-artist list, or disconnect.
 *
 * Renders nothing for an account without Spotify
 * (`connectionStatus.enabled`), and nothing until the status has loaded, so
 * the row never flashes for an account that cannot use it.
 */
export function SpotifyImport() {
  const flow = useSpotifyImport();
  const utils = trpc.useUtils();
  const status = trpc.spotify.connectionStatus.useQuery();
  const disconnect = trpc.spotify.disconnect.useMutation({
    meta: { successToast: "Spotify disconnected" },
    onSuccess: () => {
      void utils.spotify.connectionStatus.invalidate();
      flow.reset();
    },
  });
  if (status.data?.enabled !== true) return null;
  return (
    <ImportRow
      flow={flow}
      connected={status.data.connected && !flow.needsConnect}
      displayName={status.data.displayName ?? null}
      onDisconnect={() => disconnect.mutate({ reason: "user_disconnect" })}
      disconnecting={disconnect.isPending}
      disconnectError={disconnect.error?.message}
    />
  );
}

/** The same row for Apple Music. */
export function AppleMusicImport() {
  const flow = useAppleMusicImport();
  const utils = trpc.useUtils();
  const status = trpc.appleMusic.connectionStatus.useQuery();
  const disconnect = trpc.appleMusic.disconnect.useMutation({
    meta: { successToast: "Apple Music disconnected" },
    onSuccess: () => {
      void utils.appleMusic.invalidate();
      void utils.account.access.invalidate();
      flow.reset();
    },
  });
  if (status.data?.enabled !== true) return null;
  return (
    <ImportRow
      flow={flow}
      connected={status.data.connected}
      displayName={null}
      onDisconnect={() => disconnect.mutate()}
      disconnecting={disconnect.isPending}
      disconnectError={disconnect.error?.message}
    />
  );
}

function ImportRow({
  flow,
  connected,
  displayName,
  onDisconnect,
  disconnecting,
  disconnectError,
}: {
  flow: ArtistImportFlow;
  connected: boolean;
  displayName: string | null;
  onDisconnect: () => void;
  disconnecting: boolean;
  disconnectError?: string;
}) {
  const service: MusicService = flow.service;
  const name = MUSIC_SERVICE_NAME[service];
  // While picking, the picker takes the row's place.
  if (flow.phase === "picking" || flow.phase === "importing" || flow.phase === "loading") {
    return <ArtistImportPicker flow={flow} />;
  }
  const error = flow.error ?? disconnectError;
  return (
    <>
      <SettingRow
        label={name}
        description={
          connected
            ? displayName
              ? `connected as ${displayName}`
              : "connected"
            : `import ${ARTIST_SOURCE[service]}`
        }
      >
        {connected ? (
          <>
            <Button
              variant="soft"
              size="sm"
              icon={<Music aria-hidden="true" />}
              onClick={flow.loadArtists}
            >
              {service === "spotify" ? "Refresh from Spotify" : "Choose from your library"}
            </Button>
            <Button
              variant="soft"
              size="sm"
              onClick={onDisconnect}
              disabled={disconnecting}
              aria-label={`Disconnect ${name}`}
            >
              {disconnecting ? "..." : "Disconnect"}
            </Button>
          </>
        ) : (
          <Button
            variant="soft"
            size="sm"
            icon={<Music aria-hidden="true" />}
            onClick={flow.startConnect}
          >
            Connect {name}
          </Button>
        )}
      </SettingRow>
      {flow.importedCount !== null && (
        <p className="set-success">
          Imported {flow.importedCount} artist{flow.importedCount === 1 ? "" : "s"}.
        </p>
      )}
      {error && <p className="set-error">{error}</p>}
      {!connected ? (
        <ExternalSourceDisclaimer source={service} />
      ) : (
        service === "spotify" && <SpotifyNotice />
      )}
    </>
  );
}

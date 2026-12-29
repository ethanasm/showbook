"use client";

import type { ReactNode } from "react";
import { Music } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Toggle } from "@/components/design-system";
import {
  MUSIC_SERVICE_NAME,
  type MusicService,
} from "@/lib/account-access";
import { ExternalSourceDisclaimer } from "../external-connection/ExternalSourceDisclaimer";
import { SpotifyNotice } from "../external-connection/SpotifyNotice";
import { ArtistImportPicker } from "./ArtistImportPicker";
import type { ArtistImportFlow } from "./artist-import";
import { SettingsExpandLine, SettingsLine } from "./SettingsList";
import { useAppleMusicImport } from "./useAppleMusicImport";
import { useSpotifyImport } from "./useSpotifyImport";
import "./settings.css";

const ROW_ORDER: readonly MusicService[] = ["appleMusic", "spotify"];

/** HTML ids, so a link can open a service's row. */
const ROW_ID: Record<MusicService, string> = { appleMusic: "apple-music", spotify: "spotify" };

/**
 * One row for each music service the account can have: its switch, and
 * behind the row its connection and artist import. Off hides the service
 * everywhere; the connection stays until it is disconnected. Renders nothing
 * while loading and for a service the account cannot have, so the name never
 * shows there.
 */
export function MusicServiceRows() {
  const utils = trpc.useUtils();
  const access = trpc.account.access.useQuery(undefined, { staleTime: 60_000 });
  const setService = trpc.account.setMusicService.useMutation({
    onSuccess: async () => {
      await utils.account.access.invalidate();
      void utils.spotify.connectionStatus.invalidate();
      void utils.appleMusic.connectionStatus.invalidate();
    },
  });
  const music = access.data?.music;
  if (!music) return null;
  return ROW_ORDER.filter((service) => music[service].available).map((service) => {
    const changing = setService.isPending && setService.variables.service === service;
    const on = changing ? setService.variables.on : music[service].on;
    const toggle = (
      <Toggle
        ariaLabel={`Use ${MUSIC_SERVICE_NAME[service]}`}
        checked={on}
        onChange={(next) => setService.mutate({ service, on: next })}
        disabled={setService.isPending}
      />
    );
    if (!on) {
      return (
        <SettingsLine
          key={service}
          icon={Music}
          label={MUSIC_SERVICE_NAME[service]}
          detail="Off, hidden everywhere"
        >
          {toggle}
        </SettingsLine>
      );
    }
    const Row = service === "spotify" ? SpotifyRow : AppleMusicRow;
    return <Row key={service} toggle={toggle} />;
  });
}

function SpotifyRow({ toggle }: { toggle: ReactNode }) {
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
  return (
    <ServiceRow
      flow={flow}
      toggle={toggle}
      ready={status.data?.enabled === true}
      failed={status.isError && !status.data}
      onRetry={() => void status.refetch()}
      connected={status.data?.connected === true && !flow.needsConnect}
      displayName={status.data?.displayName ?? null}
      onDisconnect={() => disconnect.mutate({ reason: "user_disconnect" })}
      disconnecting={disconnect.isPending}
      disconnectError={disconnect.error?.message}
    />
  );
}

function AppleMusicRow({ toggle }: { toggle: ReactNode }) {
  const flow = useAppleMusicImport();
  const utils = trpc.useUtils();
  const status = trpc.appleMusic.connectionStatus.useQuery();
  const disconnect = trpc.appleMusic.disconnect.useMutation({
    meta: { successToast: "Apple Music disconnected" },
    onSuccess: () => {
      void utils.appleMusic.invalidate();
      flow.reset();
    },
  });
  return (
    <ServiceRow
      flow={flow}
      toggle={toggle}
      ready={status.data?.enabled === true}
      failed={status.isError && !status.data}
      onRetry={() => void status.refetch()}
      connected={status.data?.connected === true}
      displayName={null}
      onDisconnect={() => disconnect.mutate()}
      disconnecting={disconnect.isPending}
      disconnectError={disconnect.error?.message}
    />
  );
}

function ServiceRow({
  flow,
  toggle,
  ready,
  failed,
  onRetry,
  connected,
  displayName,
  onDisconnect,
  disconnecting,
  disconnectError,
}: {
  flow: ArtistImportFlow;
  toggle: ReactNode;
  /** The connection status has loaded. */
  ready: boolean;
  /** The connection status could not be read. */
  failed: boolean;
  onRetry: () => void;
  connected: boolean;
  displayName: string | null;
  onDisconnect: () => void;
  disconnecting: boolean;
  disconnectError?: string;
}) {
  const { service } = flow;
  const name = MUSIC_SERVICE_NAME[service];
  const picking =
    flow.phase === "picking" || flow.phase === "importing" || flow.phase === "loading";
  const error = flow.error ?? disconnectError;
  return (
    <SettingsExpandLine
      id={ROW_ID[service]}
      icon={Music}
      label={name}
      detail={
        failed
          ? "Couldn't check"
          : !ready
            ? "Checking…"
            : !connected
              ? "Not connected"
              : displayName
                ? `Connected as ${displayName}`
                : "Connected"
      }
      control={toggle}
    >
      {failed ? (
        <div className="set-actions">
          <Button variant="soft" size="sm" onClick={onRetry} aria-label={`Check ${name} again`}>
            Try again
          </Button>
        </div>
      ) : !ready ? null : picking ? (
        <ArtistImportPicker flow={flow} />
      ) : (
        <>
          <div className="set-actions">
            {connected ? (
              <>
                <Button
                  variant="soft"
                  size="sm"
                  icon={<Music aria-hidden="true" />}
                  onClick={flow.loadArtists}
                  aria-label={`Choose artists to follow from ${name}`}
                >
                  Choose artists to follow
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={onDisconnect}
                  disabled={disconnecting}
                  aria-label={`Disconnect ${name}`}
                >
                  {disconnecting ? "Disconnecting…" : "Disconnect"}
                </Button>
              </>
            ) : (
              <Button
                variant="ink"
                size="sm"
                icon={<Music aria-hidden="true" />}
                onClick={flow.startConnect}
              >
                Connect {name}
              </Button>
            )}
          </div>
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
      )}
    </SettingsExpandLine>
  );
}

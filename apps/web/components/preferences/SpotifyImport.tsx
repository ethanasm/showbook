"use client";

import { Music } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { SettingRow } from "@/components/PreferencesPrimitives";
import { ExternalSourceDisclaimer } from "../external-connection/ExternalSourceDisclaimer";
import { SpotifyImportPicker } from "./SpotifyImportPicker";
import { useSpotifyImport } from "./useSpotifyImport";
import "./settings.css";

/**
 * The Spotify row of the Followed artists card: connect, refresh the
 * followed-artist list, or disconnect. While picking, the picker renders
 * in place of the row. Renders no card of its own.
 *
 * Renders nothing for an account without the Spotify switch
 * (`connectionStatus.enabled`), and nothing until the status has loaded, so
 * the row never flashes for an account that cannot use it.
 */
export function SpotifyImport() {
  const flow = useSpotifyImport();
  const utils = trpc.useUtils();
  const connection = trpc.spotify.connectionStatus.useQuery();
  const disconnect = trpc.spotify.disconnect.useMutation({
    meta: { successToast: "Spotify disconnected" },
    onSuccess: () => {
      utils.spotify.connectionStatus.invalidate();
      flow.reset();
    },
  });

  if (connection.data?.enabled !== true) return null;

  if (flow.phase === "picking" || flow.phase === "importing" || flow.phase === "loading") {
    return <SpotifyImportPicker flow={flow} />;
  }

  const isConnected = connection.data?.connected === true;
  const displayName = isConnected ? connection.data?.displayName ?? null : null;

  return (
    <>
      <SettingRow
        label="Spotify"
        description={
          isConnected
            ? displayName
              ? `connected as ${displayName}`
              : "connected"
            : "import the artists you follow on Spotify"
        }
      >
        {isConnected ? (
          <>
            <Button
              variant="soft"
              size="sm"
              icon={<Music aria-hidden="true" />}
              onClick={flow.loadArtists}
            >
              Refresh from Spotify
            </Button>
            <Button
              variant="soft"
              size="sm"
              onClick={() => disconnect.mutate({ reason: "user_disconnect" })}
              disabled={disconnect.isPending}
            >
              {disconnect.isPending ? "..." : "Disconnect"}
            </Button>
          </>
        ) : (
          <Button
            variant="soft"
            size="sm"
            icon={<Music aria-hidden="true" />}
            onClick={flow.startConnect}
          >
            Connect Spotify
          </Button>
        )}
      </SettingRow>
      {flow.importedCount !== null && (
        <p className="set-success">
          Imported {flow.importedCount} artist{flow.importedCount === 1 ? "" : "s"}.
        </p>
      )}
      {(flow.error || disconnect.error) && (
        <p className="set-error">{flow.error ?? disconnect.error?.message}</p>
      )}
      {!isConnected && <ExternalSourceDisclaimer source="spotify" />}
    </>
  );
}

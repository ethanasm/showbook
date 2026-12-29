"use client";

import { Music } from "lucide-react";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { ExternalSourceDisclaimer } from "@/components/external-connection/ExternalSourceDisclaimer";
import { MUSIC_SERVICE_NAME, type MusicService } from "@/lib/account-access";
import { trpc } from "@/lib/trpc";
import { ARTIST_SOURCE, type ArtistImportFlow } from "./artist-import";
import { ArtistImportPicker } from "./ArtistImportPicker";
import { useAppleMusicImport } from "./useAppleMusicImport";
import { useSpotifyImport } from "./useSpotifyImport";
import "./settings.css";

interface ArtistImportModalProps {
  onClose: () => void;
  /**
   * Fires once the import has gone through; lets the hosting view show that
   * the new artists' shows are still loading.
   */
  onImported?: (result: { count: number; performerIds: string[] }) => void;
}

/** Bring a music service's artists into Showbook. Mount it to open it. */
export function ArtistImportModal({
  service,
  ...props
}: ArtistImportModalProps & { service: MusicService }) {
  return service === "spotify" ? (
    <SpotifyModal {...props} />
  ) : (
    <AppleMusicModal {...props} />
  );
}

/** Close a moment after the import, so its result is seen. */
function useImportOptions({ onClose, onImported }: ArtistImportModalProps) {
  return {
    onImported: (result: { count: number; performerIds: string[] }) => {
      onImported?.(result);
      setTimeout(onClose, 800);
    },
  };
}

function SpotifyModal(props: ArtistImportModalProps) {
  const flow = useSpotifyImport(useImportOptions(props));
  const status = trpc.spotify.connectionStatus.useQuery(undefined, {
    staleTime: 60_000,
  });
  return (
    <ModalBody
      flow={flow}
      onClose={props.onClose}
      connected={status.data?.connected === true && !flow.needsConnect}
    />
  );
}

function AppleMusicModal(props: ArtistImportModalProps) {
  const flow = useAppleMusicImport(useImportOptions(props));
  const status = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    staleTime: 60_000,
  });
  return (
    <ModalBody
      flow={flow}
      onClose={props.onClose}
      connected={status.data?.connected === true}
    />
  );
}

function ModalBody({
  flow,
  onClose,
  connected,
}: {
  flow: ArtistImportFlow;
  onClose: () => void;
  connected: boolean;
}) {
  const name = MUSIC_SERVICE_NAME[flow.service];
  const showPicker =
    flow.phase === "picking" ||
    flow.phase === "importing" ||
    flow.phase === "loading";

  return (
    <Modal title={`Import from ${name}`} onClose={onClose}>
      <div className="set-modal">
        {showPicker ? (
          <ArtistImportPicker flow={flow} compact />
        ) : (
          <>
            <p className="set-note">
              {connected ? "Bring" : `Connect ${name} to bring`} {ARTIST_SOURCE[flow.service]}{" "}
              into Showbook so you can track their tour announcements.
            </p>
            {flow.importedCount !== null && (
              <p className="set-success">
                Imported {flow.importedCount} artist
                {flow.importedCount === 1 ? "" : "s"}.
              </p>
            )}
            {flow.error && <p className="set-error">{flow.error}</p>}
            {!connected && <ExternalSourceDisclaimer source={flow.service} />}
            <div className="set-modal__actions">
              <Button
                variant="ink"
                icon={<Music aria-hidden="true" />}
                onClick={connected ? flow.loadArtists : flow.startConnect}
              >
                {connected ? "Choose artists" : `Connect ${name}`}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

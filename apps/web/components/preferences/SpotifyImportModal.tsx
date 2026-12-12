"use client";

import { Music } from "lucide-react";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { SpotifyImportPicker } from "./SpotifyImportPicker";
import { useSpotifyImport } from "./useSpotifyImport";
import "./settings.css";

interface SpotifyImportModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * Forwarded to `useSpotifyImport`. Fires once the import mutation
   * resolves; lets the hosting view drive a post-close "still importing
   * upcoming-show data…" indicator.
   */
  onImported?: (result: { count: number; performerIds: string[] }) => void;
}

export function SpotifyImportModal({
  open,
  onClose,
  onImported,
}: SpotifyImportModalProps) {
  const flow = useSpotifyImport({
    onImported: (result) => {
      onImported?.(result);
      // Slight delay so users see the "Importing…" → success transition
      // before the modal disappears.
      setTimeout(onClose, 800);
    },
  });

  if (!open) return null;

  const showPicker =
    flow.phase === "picking" ||
    flow.phase === "importing" ||
    flow.phase === "loading";

  return (
    <Modal title="Import from Spotify" onClose={onClose}>
      <div className="set-modal">
        {showPicker ? (
          <SpotifyImportPicker flow={flow} compact />
        ) : (
          <>
            <p className="set-note">
              Connect Spotify to bring the artists you follow there into
              Showbook so you can track their tour announcements.
            </p>
            {flow.importedCount !== null && (
              <p className="set-success">
                Imported {flow.importedCount} artist
                {flow.importedCount === 1 ? "" : "s"}.
              </p>
            )}
            {flow.error && <p className="set-error">{flow.error}</p>}
            <div className="set-modal__actions">
              <Button
                variant="ink"
                icon={<Music aria-hidden="true" />}
                onClick={flow.startConnect}
              >
                Connect Spotify
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

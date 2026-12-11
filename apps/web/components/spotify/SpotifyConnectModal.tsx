"use client";

import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { ExternalSourceDisclaimer } from "../external-connection/ExternalSourceDisclaimer";
import "@/components/preferences/settings.css";

/**
 * The universal "Connect Spotify" modal. Mounted once per
 * `useSpotifyConnection()` consumer; the hook handles open/close +
 * popup wiring. Copy is generic so the same modal fits every entry
 * point (artist import, hype playlist, save-to-Spotify, etc.).
 *
 * One primary button (Connect) and a secondary "Not now"; an optional
 * inline error row when the popup post-back failed. A backdrop click,
 * Escape and the close button all call `onClose` (the `Modal` primitive).
 *
 * The `ctaLabel` lets each call site explain *what* the user is about
 * to do (e.g. "Connect to make a hype playlist for tonight's show").
 * Falls back to a generic intro when not provided.
 */
export interface SpotifyConnectModalProps {
  open: boolean;
  /** Inline copy below the title — context for the action that triggered the modal. */
  ctaLabel?: string;
  /** Inline error string surfaced under the Connect button. */
  error?: string | null;
  onConnect: () => void;
  onClose: () => void;
}

export function SpotifyConnectModal(props: SpotifyConnectModalProps) {
  if (!props.open) return null;

  return (
    <Modal title="Connect Spotify" onClose={props.onClose}>
      <div className="set-modal">
        <p className="set-note">
          {props.ctaLabel ??
            "Showbook uses Spotify to make playlists, identify songs, and surface stats about your shows. Connect once and we'll handle the rest."}
        </p>
        <ExternalSourceDisclaimer source="spotify" />
        {props.error ? (
          <p role="alert" className="set-error">
            {props.error}
          </p>
        ) : null}
        <div className="set-modal__actions">
          <Button
            variant="soft"
            onClick={props.onClose}
            data-testid="spotify-connect-cancel"
          >
            Not now
          </Button>
          <Button
            variant="ink"
            onClick={props.onConnect}
            data-testid="spotify-connect-button"
          >
            Connect Spotify →
          </Button>
        </div>
      </div>
    </Modal>
  );
}

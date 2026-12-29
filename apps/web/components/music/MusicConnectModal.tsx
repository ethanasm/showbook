"use client";

import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { ExternalSourceDisclaimer } from "../external-connection/ExternalSourceDisclaimer";
import { MUSIC_SERVICE_NAME, type MusicService } from "@/lib/account-access";
import "@/components/preferences/settings.css";

/**
 * The "Connect Spotify" / "Connect Apple Music" modal. Mounted once per
 * connection-hook consumer; the hook handles open/close +
 * popup wiring. Copy is generic so the same modal fits every entry
 * point (artist import, hype playlist, save a song, etc.).
 *
 * One primary button (Connect) and a secondary "Not now"; an optional
 * inline error row when the popup post-back failed. A backdrop click,
 * Escape and the close button all call `onClose` (the `Modal` primitive).
 *
 * The `ctaLabel` lets each call site explain *what* the user is about
 * to do (e.g. "Connect to make a hype playlist for tonight's show").
 * Falls back to a generic intro when not provided.
 */
export interface MusicConnectModalProps {
  service: MusicService;
  open: boolean;
  /** Inline copy below the title — context for the action that triggered the modal. */
  ctaLabel?: string;
  /** Inline error string surfaced under the Connect button. */
  error?: string | null;
  onConnect: () => void;
  onClose: () => void;
}

export function MusicConnectModal(props: MusicConnectModalProps) {
  if (!props.open) return null;
  const name = MUSIC_SERVICE_NAME[props.service];
  const testId = props.service === "spotify" ? "spotify" : "apple-music";

  return (
    <Modal title={`Connect ${name}`} onClose={props.onClose}>
      <div className="set-modal">
        <p className="set-note">
          {props.ctaLabel ??
            `Showbook uses ${name} to make playlists and find the songs from your shows. Connect once and we'll handle the rest.`}
        </p>
        <ExternalSourceDisclaimer source={props.service} />
        {props.error ? (
          <p role="alert" className="set-error">
            {props.error}
          </p>
        ) : null}
        <div className="set-modal__actions">
          <Button
            variant="soft"
            onClick={props.onClose}
            data-testid={`${testId}-connect-cancel`}
          >
            Not now
          </Button>
          <Button
            variant="ink"
            onClick={props.onConnect}
            data-testid={`${testId}-connect-button`}
          >
            Connect {name} →
          </Button>
        </div>
      </div>
    </Modal>
  );
}

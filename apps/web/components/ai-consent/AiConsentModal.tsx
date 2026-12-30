"use client";

import { AI_CONSENT, aiConsentFooter } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import "./ai-consent.css";

interface AiConsentModalProps {
  submitting: boolean;
  error: string | null;
  onAccept: () => void;
  onCancel: () => void;
}

/** Asked once, before anything goes to the AI service (`useConsent`). */
export function AiConsentModal({ submitting, error, onAccept, onCancel }: AiConsentModalProps) {
  return (
    <Modal
      title={AI_CONSENT.title}
      onClose={() => {
        if (!submitting) onCancel();
      }}
    >
      <div className="ai-ask" data-testid="ai-consent">
        <p>{AI_CONSENT.intro}</p>
        <ul className="ai-ask__list">
          {AI_CONSENT.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p>{AI_CONSENT.langfuse}</p>
        <p>
          {aiConsentFooter("Settings")}{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        </p>
        {error && (
          <p className="ai-ask__error" role="alert">
            {error}
          </p>
        )}
        <div className="ai-ask__actions">
          <Button variant="soft" onClick={onCancel} disabled={submitting}>
            {AI_CONSENT.decline}
          </Button>
          <Button variant="ink" onClick={onAccept} disabled={submitting}>
            {submitting ? "Saving…" : AI_CONSENT.accept}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

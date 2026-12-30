"use client";

import { useEffect, useState } from "react";
import { subscriptionThanks } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import { forgetSubscribing, whoWasSubscribing } from "@/lib/new-subscriber";
import { trpc } from "@/lib/trpc";
import "@/components/preferences/settings.css";

/** Thanks someone once, on the first page they see after subscribing. */
export function ThanksForSubscribing() {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => setEmail(whoWasSubscribing()), []);
  const { data: status } = trpc.subscription.status.useQuery(undefined, {
    enabled: email !== null,
  });
  const thanks = email !== null && status?.email === email ? subscriptionThanks(status, "Settings") : null;
  const shown = thanks !== null;
  useEffect(() => {
    if (shown) forgetSubscribing();
  }, [shown]);
  if (!thanks) return null;

  const close = () => setEmail(null);
  return (
    <Modal title={thanks.title} size="sm" onClose={close}>
      <div className="set-modal" data-testid="subscription-thanks">
        {thanks.lines.map((line) => (
          <p key={line} className="set-note">
            {line}
          </p>
        ))}
        <div className="set-modal__actions">
          <Button variant="accent" onClick={close}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

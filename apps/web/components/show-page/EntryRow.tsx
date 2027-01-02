"use client";

import { useState } from "react";
import { ArrowUpRight, Ticket } from "lucide-react";
import { ENTRY_WORDS } from "@showbook/shared";
import { Button, Modal } from "@/components/design-system";
import { useOnline } from "@/lib/useOnline";
import { ShowRowLink } from "./cards";

/** "Get ready for entry": check that the ticket opens before leaving home. */
export function EntryRow({ ticketUrl }: { ticketUrl: string | null }) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ShowRowLink icon={<Ticket size={20} />} title={ENTRY_WORDS.row} sub={ENTRY_WORDS.sub} onClick={() => setOpen(true)} testId="entry-row" />
      {open && (
        <Modal title={ENTRY_WORDS.title} onClose={() => setOpen(false)}>
          <p>{ENTRY_WORDS.text}</p>
          {ticketUrl && online && (
            <Button href={ticketUrl} target="_blank" rel="noopener noreferrer" variant="accent">
              Open tickets
              <ArrowUpRight size={18} aria-hidden="true" />
            </Button>
          )}
        </Modal>
      )}
    </>
  );
}

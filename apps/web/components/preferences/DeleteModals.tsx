"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import "@/components/preferences/settings.css";

/**
 * Typed-confirm modal for the delete actions. The user must type the literal
 * string `DELETE` before the destructive button enables. `onConfirm`
 * throws to keep the modal open (the error message is toasted).
 */
export function TypedDeleteModal({
  id,
  title,
  body,
  onConfirm,
  onClose,
}: {
  id: string;
  title: string;
  body: React.ReactNode;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const canDelete = typed === "DELETE" && !submitting;

  async function handleDelete() {
    if (!canDelete) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Delete failed — try again";
      toast.error(message);
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={title}
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      <form
        className="set-modal"
        onSubmit={(e) => {
          e.preventDefault();
          void handleDelete();
        }}
      >
        <p className="set-note">{body}</p>
        <div className="dbk-fld">
          <label htmlFor={`${id}-confirm`}>
            Type <strong>DELETE</strong> to confirm
          </label>
          <input
            id={`${id}-confirm`}
            className="dbk-in"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <div className="set-modal__actions">
          <Button variant="soft" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!canDelete}>
            {submitting ? "Deleting…" : "Delete forever"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Account deletion: server requires `z.literal('DELETE')`. */
export function DeleteAccountModal({
  userEmail,
  onClose,
}: {
  userEmail: string;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const deleteMutation = trpc.account.delete.useMutation();
  return (
    <TypedDeleteModal
      id="delete-account"
      title="Delete your account?"
      body={
        <>
          This permanently erases every show, setlist, follow, media
          tag, and integration tied to {userEmail ? <strong>{userEmail}</strong> : "this account"}. It cannot be undone.
        </>
      }
      onClose={onClose}
      onConfirm={async () => {
        await deleteMutation.mutateAsync({ confirmation: "DELETE" });
        toast.success("Account deleted");
        // Clear any cached queries so the post-signout shell has no stale
        // user-scoped data to flash before the route redirect lands.
        utils.invalidate();
        await signOut({ callbackUrl: "/signin" });
      }}
    />
  );
}

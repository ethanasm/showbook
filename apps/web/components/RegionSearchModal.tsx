"use client";

import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Modal } from "@/components/design-system/Modal";
import {
  RegionFields,
  useRegionDraft,
} from "@/components/preferences/RegionFields";
import "@/components/preferences/settings.css";

interface RegionSearchModalProps {
  onClose: () => void;
  onAdded: (regionId: string) => void;
}

export function RegionSearchModal({
  onClose,
  onAdded,
}: RegionSearchModalProps) {
  const draft = useRegionDraft();

  const addRegion = trpc.preferences.addRegion.useMutation({
    onSuccess: (region) => {
      onAdded(region.id);
      onClose();
    },
  });

  const canSubmit = draft.valid && !addRegion.isPending;

  return (
    <Modal title="Follow a region" onClose={onClose}>
      <div className="set-modal">
        <RegionFields draft={draft} radiusLabel="Radius" autoFocus />

        {addRegion.isError && (
          <p className="set-error">
            Couldn&apos;t add region: {addRegion.error?.message ?? "unknown error"}
          </p>
        )}

        <div className="set-modal__actions">
          <Button variant="soft" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="ink"
            disabled={!canSubmit}
            onClick={() => addRegion.mutate(draft.toInput())}
          >
            {addRegion.isPending ? "Following..." : "Follow Region"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

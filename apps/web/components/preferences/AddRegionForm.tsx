"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { RegionFields, useRegionDraft } from "./RegionFields";
import "./settings.css";

interface AddRegionFormProps {
  onAdd: () => void;
}

export function AddRegionForm({ onAdd }: AddRegionFormProps) {
  const [expanded, setExpanded] = useState(false);
  const draft = useRegionDraft();

  const addRegion = trpc.preferences.addRegion.useMutation({
    onSuccess: () => {
      draft.reset();
      setExpanded(false);
      onAdd();
    },
  });

  const canSubmit = draft.valid && !addRegion.isPending;

  if (!expanded) {
    return (
      <Button
        variant="soft"
        size="sm"
        className="set-add"
        icon={<Plus aria-hidden="true" />}
        onClick={() => setExpanded(true)}
      >
        Add a region
      </Button>
    );
  }

  return (
    <div className="set-form">
      <RegionFields draft={draft} radiusLabel="Radius (miles)" showSearchFailed autoFocus />

      {addRegion.isError && (
        <p className="set-error">
          Couldn&apos;t add region: {addRegion.error?.message ?? "unknown error"}
        </p>
      )}

      <div className="set-actions">
        <Button
          variant="ink"
          size="sm"
          disabled={!canSubmit}
          onClick={() => addRegion.mutate(draft.toInput())}
        >
          {addRegion.isPending ? "Adding..." : "Add Region"}
        </Button>
        <Button
          variant="soft"
          size="sm"
          onClick={() => {
            setExpanded(false);
            draft.setManualMode(false);
            draft.setDetailsError(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

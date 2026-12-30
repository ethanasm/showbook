"use client";

import { toast } from "sonner";
import { MapPin } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { RegionFields, useRegionDraft } from "@/components/preferences/RegionFields";
import "./city-prompt.css";

/**
 * "Where do you go to shows?": the first question for someone who follows
 * nothing yet. The city becomes a region, which is what fills Discover and
 * the daily email, so it comes before any import.
 */
export function CityPrompt({ onAdded }: { onAdded?: () => void }) {
  const utils = trpc.useUtils();
  const draft = useRegionDraft();
  const addRegion = trpc.preferences.addRegion.useMutation({
    meta: { errorToast: false },
    onSuccess: (region) => {
      toast.success(`Loading shows near ${region.cityName} into Discover.`);
      void utils.preferences.get.invalidate();
      void utils.discover.nearbyFeed.invalidate();
      void utils.discover.ingestStatus.invalidate();
      onAdded?.();
    },
  });

  return (
    <section className="city-prompt" data-testid="city-prompt" aria-labelledby="city-prompt-title">
      <div className="city-prompt__head">
        <span className="city-prompt__icon" aria-hidden="true">
          <MapPin size={24} />
        </span>
        <div>
          <h2 id="city-prompt-title" className="city-prompt__title">
            Where do you go to shows?
          </h2>
          <p className="city-prompt__body">
            Discover and your daily email list what is coming up there.
          </p>
        </div>
      </div>
      <form
        className="city-prompt__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.valid && !addRegion.isPending) addRegion.mutate(draft.toInput());
        }}
      >
        <RegionFields draft={draft} radiusLabel="Miles around it" manualEntry="on-failure" />
        {addRegion.isError && (
          <p className="set-error" role="alert">
            Couldn&apos;t save your city: {addRegion.error.message}
          </p>
        )}
        <Button
          type="submit"
          variant="accent"
          disabled={!draft.valid || addRegion.isPending}
        >
          {addRegion.isPending ? "Saving…" : "Show me what's on"}
        </Button>
      </form>
    </section>
  );
}

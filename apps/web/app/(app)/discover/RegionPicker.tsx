"use client";

import { MapPin, Plus } from "lucide-react";

export type RegionOption = {
  id: string;
  label: string;
  radiusMiles: number;
  cityName: string;
};

/**
 * Narrows Near you to one followed region. It sits right under the filter
 * chips, smaller than them, so it reads as a refinement of Near you rather
 * than a second set of filters. Shown only under Near you with two or more
 * regions: with one, "All regions" and the region are the same list.
 *
 * Regions keep the order they were followed in, so a chip never moves when
 * counts change. A region still loading its first shows carries the same
 * pulsing dot as the Refresh button.
 */
export function RegionPicker({
  regions,
  counts,
  total,
  selected,
  pendingIds,
  showCounts,
  onSelect,
  onAddRegion,
}: {
  regions: readonly RegionOption[];
  counts: ReadonlyMap<string, number>;
  total: number;
  selected: string | null;
  pendingIds: ReadonlySet<string>;
  showCounts: boolean;
  onSelect: (regionId: string | null) => void;
  /** Absent at the region limit. */
  onAddRegion?: () => void;
}) {
  return (
    <div
      className="discover-regions"
      role="group"
      aria-label="Near you, by region"
      data-testid="discover-regions"
    >
      <MapPin aria-hidden="true" className="discover-regions__icon" />
      <button
        type="button"
        className={`dbk-chip discover-region${selected === null ? " dbk-chip--on" : ""}`}
        aria-pressed={selected === null}
        data-testid="discover-region-all"
        onClick={() => onSelect(null)}
      >
        All regions
        {showCounts && <span className="dbk-chip__count">{total}</span>}
      </button>
      {regions.map((region) => {
        const on = selected === region.id;
        const pending = pendingIds.has(region.id);
        return (
          <button
            key={region.id}
            type="button"
            className={`dbk-chip discover-region${on ? " dbk-chip--on" : ""}`}
            aria-pressed={on}
            title={`Venues within ${region.radiusMiles} mi of ${region.cityName}`}
            data-testid={`discover-region-${region.id}`}
            onClick={() => onSelect(on ? null : region.id)}
          >
            {pending && <span aria-hidden="true" className="discover-ingest-dot" />}
            {region.label}
            {pending && <span className="sr-only">, loading shows</span>}
            {showCounts && (
              <span className="dbk-chip__count">{counts.get(region.id) ?? 0}</span>
            )}
          </button>
        );
      })}
      {onAddRegion && (
        <button
          type="button"
          className="dbk-chip discover-region discover-region--add"
          data-testid="discover-region-add"
          onClick={onAddRegion}
        >
          <Plus aria-hidden="true" className="discover-region__plus" />
          Add region
        </button>
      )}
    </div>
  );
}

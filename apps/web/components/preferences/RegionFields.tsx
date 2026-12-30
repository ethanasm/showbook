"use client";

import { useState } from "react";
import { Field, FieldInput } from "@/components/design-system/Field";
import { usePlaceSearch } from "@/lib/usePlaceSearch";
import { getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { InputMaxLength } from "@showbook/shared";
import "./settings.css";

export interface RegionDraftInput {
  cityName: string;
  latitude: number;
  longitude: number;
  radiusMiles: number;
}

/**
 * State for a new region: a city picked from Google Places search (which
 * fills the coordinates), or typed with coordinates entered by hand when
 * search is down. Shared by the Preferences form and the Discover modal.
 */
export function useRegionDraft() {
  const [cityQuery, setCityQuery] = useState("");
  const [cityName, setCityName] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [radius, setRadius] = useState("25");
  const [manualMode, setManualMode] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailsLimit, setDetailsLimit] = useState<DailyLimitInfo | null>(null);

  const citySearch = usePlaceSearch(cityQuery, {
    types: "city",
    // Pause the query once a place is selected so the resolved
    // city name doesn't trigger a redundant searchPlaces request.
    enabled: !manualMode && cityName === "",
  });

  const handleCityInput = (value: string) => {
    setCityQuery(value);
    if (!manualMode) {
      setCityName("");
      setLatitude("");
      setLongitude("");
    } else {
      setCityName(value);
    }
    setDetailsError(null);
    setDetailsLimit(null);
  };

  const handleSelectCity = async (place: { placeId: string; displayName: string }) => {
    try {
      const details = await citySearch.fetchPlaceDetails(place.placeId);
      if (details) {
        // The details call no longer returns a name; the suggestion the
        // user picked is the name.
        const name = details.city || place.displayName;
        setCityName(name);
        setCityQuery(name);
        setLatitude(String(details.latitude));
        setLongitude(String(details.longitude));
        setDetailsError(null);
        setDetailsLimit(null);
      }
    } catch (err) {
      const limit = getDailyLimit(err);
      setDetailsLimit(limit);
      setDetailsError(
        limit
          ? null
          : "Couldn't load location details. Try again, or enter coordinates manually below.",
      );
    }
  };

  const toggleManual = () => {
    setManualMode((prev) => {
      const next = !prev;
      if (next) setCityName(cityQuery);
      return next;
    });
  };

  const reset = () => {
    setCityQuery("");
    setCityName("");
    setLatitude("");
    setLongitude("");
    setRadius("25");
    setManualMode(false);
    setDetailsError(null);
    setDetailsLimit(null);
  };

  const valid =
    cityName.trim() !== "" &&
    latitude !== "" &&
    longitude !== "" &&
    !Number.isNaN(parseFloat(latitude)) &&
    !Number.isNaN(parseFloat(longitude)) &&
    radius !== "";

  const toInput = (): RegionDraftInput => ({
    cityName: cityName.trim(),
    latitude: parseFloat(latitude),
    longitude: parseFloat(longitude),
    radiusMiles: parseInt(radius, 10),
  });

  return {
    cityQuery,
    cityName,
    latitude,
    longitude,
    radius,
    manualMode,
    detailsError,
    detailsLimit,
    citySearch,
    setLatitude,
    setLongitude,
    setRadius,
    setManualMode,
    setDetailsError,
    handleCityInput,
    handleSelectCity,
    toggleManual,
    reset,
    valid,
    toInput,
  };
}

export type RegionDraft = ReturnType<typeof useRegionDraft>;

interface RegionFieldsProps {
  draft: RegionDraft;
  radiusLabel: string;
  /** Show a standing line when city search has failed. */
  showSearchFailed?: boolean;
  autoFocus?: boolean;
  /** "on-failure": offer coordinates only once city search has failed. */
  manualEntry?: "always" | "on-failure";
}

/** City (with place suggestions), radius, and the manual coordinates. */
export function RegionFields({
  draft,
  radiusLabel,
  showSearchFailed,
  autoFocus,
  manualEntry = "always",
}: RegionFieldsProps) {
  const { citySearch } = draft;
  const offerManual =
    manualEntry === "always" ||
    draft.manualMode ||
    citySearch.isSearchError ||
    Boolean(citySearch.dailyLimit || draft.detailsLimit || draft.detailsError);
  const showSuggestions =
    !draft.manualMode &&
    draft.cityName === "" &&
    citySearch.debouncedQuery.length >= 2 &&
    citySearch.debouncedQuery === draft.cityQuery;

  return (
    <>
      <div className="set-form-row">
        <div className="set-fld--grow set-combo">
          <Field label="City">
            <FieldInput
              type="text"
              value={draft.cityQuery}
              onChange={(e) => draft.handleCityInput(e.target.value)}
              placeholder="e.g. Nashville"
              maxLength={InputMaxLength.regionCity}
              autoComplete="off"
              autoFocus={autoFocus}
            />
          </Field>
          {showSuggestions && (
            <div className="set-suggest dbk-float">
              {citySearch.isSearching && (
                <div className="set-suggest__status">Searching...</div>
              )}
              {citySearch.dailyLimit ? (
                <DailyLimitNotice
                  compact
                  limit={citySearch.dailyLimit}
                  hint="You can enter coordinates manually below."
                />
              ) : (
                <>
                  {citySearch.isSearchError && (
                    <div className="set-suggest__status set-suggest__status--error">
                      Search unavailable. Use manual entry below.
                    </div>
                  )}
                  {citySearch.results.length === 0 &&
                    !citySearch.isSearching &&
                    !citySearch.isSearchError && (
                      <div className="set-suggest__status">No matches</div>
                    )}
                </>
              )}
              {citySearch.results.map((p) => (
                <button
                  key={p.placeId}
                  type="button"
                  className="set-suggest__item"
                  onClick={() => draft.handleSelectCity(p)}
                >
                  <span className="set-item__name">{p.displayName}</span>
                  <span className="set-item__meta">{p.formattedAddress}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <Field label={radiusLabel}>
          <FieldInput
            type="number"
            inputMode="numeric"
            value={draft.radius}
            onChange={(e) => draft.setRadius(e.target.value)}
            min="1"
            max="200"
          />
        </Field>
      </div>

      {draft.detailsError && <p className="set-error">{draft.detailsError}</p>}
      {draft.detailsLimit && (
        <DailyLimitNotice
          compact
          limit={draft.detailsLimit}
          hint="You can enter coordinates manually below."
        />
      )}
      {showSearchFailed &&
        !draft.manualMode &&
        citySearch.isSearchError &&
        !citySearch.dailyLimit && (
        <p className="set-error">City search is unavailable right now.</p>
      )}

      {draft.manualMode && (
        <div className="set-form-row">
          <Field label="Latitude">
            <FieldInput
              type="number"
              inputMode="decimal"
              step="any"
              value={draft.latitude}
              onChange={(e) => draft.setLatitude(e.target.value)}
              placeholder="36.1627"
            />
          </Field>
          <Field label="Longitude">
            <FieldInput
              type="number"
              inputMode="decimal"
              step="any"
              value={draft.longitude}
              onChange={(e) => draft.setLongitude(e.target.value)}
              placeholder="-86.7816"
            />
          </Field>
        </div>
      )}

      {offerManual && (
        <button type="button" className="set-link" onClick={draft.toggleManual}>
          {draft.manualMode ? "Use city search instead" : "Enter coordinates manually"}
        </button>
      )}
    </>
  );
}

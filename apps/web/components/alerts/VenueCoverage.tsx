"use client";

import { useState, type FormEvent } from "react";
import { ArrowUpRight, Check, Info, Link2, MapPin, Plus } from "lucide-react";
import { toast } from "sonner";
import {
  COVERAGE_WORDS as W,
  coverageCard,
  directionsUrl,
  isVenuePlaceholder,
  officialPage,
  placeOf,
} from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { ShowRowLink } from "@/components/show-page/cards";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { AlertNote } from "./AlertNote";
import "./alerts.css";

type Coverage = NonNullable<RouterOutputs["venues"]["coverage"]>;

interface CoveredVenue {
  id: string;
  name: string;
  city: string;
  stateRegion: string | null;
  latitude: number | null;
  longitude: number | null;
  googlePlaceId: string | null;
  isFollowed: boolean;
}

const roomLine = (venue: CoveredVenue, room: string) =>
  [room, isVenuePlaceholder(venue.city) ? null : venue.city].filter(Boolean).join(" · ");

/**
 * Who says what is on at this venue, when they were last asked, and following
 * it. Phone twin: `apps/mobile/components/alerts/VenueCoverage.tsx`.
 */
export function VenueCoverageCard({
  venue,
  coverage,
  isLoading,
  onToggleFollow,
  onMakeActive,
}: {
  venue: CoveredVenue;
  coverage: Coverage;
  isLoading: boolean;
  onToggleFollow: () => void;
  onMakeActive: () => void;
}) {
  const [managing, setManaging] = useState(false);
  const card = coverageCard(coverage);
  return (
    <section className="al-card" aria-label="Venue coverage" data-testid="venue-coverage">
      <p className="al-kicker">{card.kicker}</p>
      <p className="al-line">{card.line}</p>
      {coverage.room && coverage.room !== venue.name && (
        <ul className="al-rows al-rows--plain">
          <li>
            <span>{W.room}</span>
            <strong>{roomLine(venue, coverage.room)}</strong>
          </li>
        </ul>
      )}
      <Button
        variant={venue.isFollowed ? "soft" : "accent"}
        className="al-main"
        disabled={isLoading}
        icon={venue.isFollowed ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
        onClick={venue.isFollowed ? () => setManaging(true) : onToggleFollow}
        aria-haspopup={venue.isFollowed ? "dialog" : undefined}
        data-testid="coverage-follow"
      >
        {!venue.isFollowed ? W.follow : coverage.counts ? W.following : W.setAside}
      </Button>
      {card.places && <AlertNote icon={Info} title={card.places} text={W.placesText} />}
      {coverage.officialUrl && (
        <a className="al-link" href={coverage.officialUrl} target="_blank" rel="noopener noreferrer">
          <ArrowUpRight size={18} aria-hidden="true" />
          {W.listings}
        </a>
      )}
      {managing && (
        <Modal title={coverage.counts ? W.manageTitle : W.setAsideTitle} size="sm" onClose={() => setManaging(false)}>
          <div className="al-form">
            <p className="al-line">{coverage.counts ? W.manageText : W.setAsideText}</p>
            <Button
              variant="accent"
              className="al-main"
              onClick={() => {
                setManaging(false);
                if (!coverage.counts) onMakeActive();
              }}
            >
              {coverage.counts ? W.keep : W.makeActive}
            </Button>
            <Button
              variant="soft"
              className="al-main"
              onClick={() => {
                setManaging(false);
                onToggleFollow();
              }}
            >
              {W.unfollow}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Suggesting a listing, and the way there. */
export function VenueCoverageRows({ venue, coverage }: { venue: CoveredVenue; coverage: Coverage }) {
  const [suggesting, setSuggesting] = useState(false);
  const place = placeOf(venue, coverage.place);
  return (
    <div className="al-links">
      <ShowRowLink
        icon={<Link2 size={20} />}
        title={coverage.suggestion ? W.suggested : W.suggest}
        sub={coverage.suggestion ? new URL(coverage.suggestion).hostname : W.suggestText}
        onClick={() => setSuggesting(true)}
        testId="suggest-listing"
      />
      <ShowRowLink
        icon={<MapPin size={20} />}
        title="Directions"
        sub={roomLine(venue, place.name)}
        href={directionsUrl(place)}
        external
        testId="venue-directions"
      />
      {suggesting && (
        <SuggestDialog venue={venue} suggestion={coverage.suggestion} onClose={() => setSuggesting(false)} />
      )}
    </div>
  );
}

function SuggestDialog({
  venue,
  suggestion,
  onClose,
}: {
  venue: CoveredVenue;
  suggestion: string | null;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [url, setUrl] = useState(suggestion ?? "");
  const [invalid, setInvalid] = useState(false);
  const save = trpc.venues.suggestListing.useMutation({
    // The form stays open with what was typed, and says so itself.
    meta: { errorToast: false },
    onSuccess: async () => {
      await utils.venues.coverage.invalidate({ venueId: venue.id });
      toast.success(W.suggestSaved);
      onClose();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const page = officialPage(url);
    setInvalid(!page);
    if (page && !save.isPending) save.mutate({ venueId: venue.id, url: page });
  }

  return (
    <Modal title={W.suggestTitle} size="sm" onClose={onClose}>
      <form className="al-form" onSubmit={submit} noValidate data-testid="suggest-form">
        <p className="al-line">{venue.name}</p>
        <Field label={W.suggestPage} error={invalid ? W.suggestInvalid : undefined}>
          <FieldInput
            type="url"
            inputMode="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setInvalid(false);
            }}
            placeholder="https://…"
            maxLength={2000}
          />
        </Field>
        <p className="al-small">{W.suggestNote}</p>
        {save.error && (
          <p className="al-error" role="alert">
            {save.error.data?.code === "BAD_REQUEST" ? save.error.message : W.suggestFailed}
          </p>
        )}
        <Button type="submit" variant="accent" className="al-main" disabled={save.isPending}>
          {W.suggestSave}
        </Button>
        <Button variant="soft" className="al-main" onClick={onClose}>
          Cancel
        </Button>
      </form>
    </Modal>
  );
}

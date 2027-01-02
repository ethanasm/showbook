"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  CloudOff,
  Import,
  Link2,
  Mail,
  MapPin,
  MessageCircle,
  Music2,
  Search,
  Theater,
  Upload,
} from "lucide-react";
import { Button } from "@/components/design-system";
import { LivePreview } from "./LivePreview";
import { PerformerSetlistBlock } from "@/components/PerformerSetlistBlock";
import { FestivalLineupModal } from "@/components/add/FestivalLineupModal";
import { AddShowChat } from "@/components/add/AddShowChat";
import { useConsent } from "@/components/ai-consent/useConsent";
import { AddShowGmail, useAddShowGmail } from "@/components/add/AddShowGmail";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { getDailyLimit } from "@/lib/daily-limit";
import { MediaUploadSection } from "@/components/add/MediaUploadSection";
import "@/components/add/add.css";
import { useKeepInDraft } from "@/lib/kept-draft";
import { useAddShowForm } from "./useAddShowForm";
import {
  classifyShowDate,
  DEMO_READ_ONLY_MESSAGE,
  destinationName,
  GMAIL_WARNING,
  InputMaxLength,
  isDemoReadOnly,
  isSaveUnanswered,
  relativeDayLabel,
  saveLabel,
  setlistTotalSongs,
  SHOW_DATE_MAX,
  SHOW_DATE_MIN,
  TICKET_COUNT_MAX,
  TICKET_COUNT_MIN,
} from "@showbook/shared";
import { IMPORT_SOURCES, KIND_CONFIG } from "./constants";
import type { ChatFilledField } from "./useAddShowForm";

const SOURCE_ICONS = { url: Link2, pdf: Upload, mail: Mail } as const;

// ── Main Component ───────────────────────────────────────────

export default function AddPage() {
  const form = useAddShowForm();
  const {
    router,
    draft,
    isEditMode,
    editQuery,
    hasTickets, setHasTickets,
    recentlyFilled,
    kind, changeKind,
    headlinerName,
    headliner, setHeadliner,
    venue,
    venueQuery,
    debouncedVenueQuery,
    date,
    endDate, setEndDate,
    localTime, setLocalTime,
    undated, chooseDateLater, ticketFieldsShown,
    dateError, endDateError, ticketCountError, pricePaidError, validationErrorCount,
    tmEnriched, selectedTmEvent,
    importOpen, toggleImport, importedFrom,
    importUrlOpen, setImportUrlOpen,
    importUrlValue, setImportUrlValue,
    pdfImporting, pdfError, pdfLimit, pdfInputRef,
    setlistsByPerformer, setSetlistsByPerformer,
    tourName, setTourName,
    performers, setPerformers,
    castMembers,
    openerName, setOpenerName,
    productionName,
    notes, setNotes,
    seat, setSeat,
    pricePaid, setPricePaid,
    ticketCount, setTicketCount,
    performerSearchInput,
    debouncedPerformerQuery,
    debouncedQuery, debouncedTitle,
    utils,
    tmSearch, tmSearchLimit, leadSearch, performerArtistSearch,
    fetchTMEvent,
    venueSearch, localVenueSearch,
    venueLimit, venueSearchUnavailable, venuePicked, venueByHand,
    setlistQuery,
    submitting, saveErrorCause,
    askAi, aiConsentModal,
    extractCast,
    parseChat,
    scanGmailForShow,
    isPastConcert, canStageMedia,
    fetchingSetlistFor, setFetchingSetlistFor,
    hasIdentity, canSave,
    festivalFlow,
    festivalModalOpen, setFestivalModalOpen,
    festivalFileInputRef,
    openFestivalPicker,
    handleFestivalFileChange,
    media,
    handleHeadlinerInput, handleProductionInput, clearTitleSearch, handleDateChange,
    handleSelectTmResult,
    handleChatTmEventSelected, searchTMEvents,
    applyChatParse,
    handleImportFromUrl, handlePdfImport,
    handlePlaybillUpload,
    handleSelectGmailResult,
    handleFormSave,
    handleVenueInput, handleVenueCityInput, handleUseTypedVenue, handleSelectPlace, handleSelectLocalVenue,
    handlePerformerSearchInput,
    handleAddPerformer,
    handleSelectArtistAsPerformer,
    handleSelectArtistAsHeadliner,
    handleRemovePerformer,
    handleTogglePerformerRole,
    handleUpdatePerformerCharacterName,
    clearHeadlinerSearch,
    useManualHeadliner,
  } = form;

  // Theatre and festivals go by their title, the rest by the artist.
  const gmailShowName =
    (kind === "theatre" || kind === "festival"
      ? productionName || headlinerName
      : headlinerName || productionName
    ).trim();
  const { ask: askGmail, modal: gmailConsentModal } = useConsent("gmail");
  const gmail = useAddShowGmail({
    askConsent: askGmail,
    scanGmailForShow,
    getShowName: () => gmailShowName,
    getVenueName: () => venue.name,
    hasOtherEntries: () =>
      Boolean(
        gmailShowName || venue.name || venue.city || venueQuery || date || endDate || localTime || tourName ||
          openerName || notes || seat || pricePaid || importUrlValue,
      ) ||
      ticketCount !== "1" ||
      performers.length > 0 ||
      castMembers.length > 0 ||
      media.stagedMedia.length > 0,
    openInboxImport: () => router.push("/shows?view=past&import=gmail"),
  });

  // Briefly ring a field the chat just filled.
  const filledClass = (field: ChatFilledField) =>
    recentlyFilled.has(field) ? "add-filled" : undefined;

  // Past vs upcoming comes from the date alone.
  // Only a festival's end date is shown, and it is still on until then.
  const validDateForTiming = date && !dateError ? date : "";
  const runEnd = kind === "festival" && !endDateError ? endDate : undefined;
  const timing = classifyShowDate(validDateForTiming, undefined, runEnd);
  const titled = kind === "festival" || kind === "theatre";

  // A date input reports each step of a year being typed (0002, 0020, 0202),
  // so its error waits until the field is left. Saving is blocked throughout.
  const [editingDate, setEditingDate] = useState<"date" | "endDate" | null>(null);
  const shownDateError = editingDate === "date" ? null : dateError;
  const shownEndDateError = editingDate === "endDate" ? null : endDateError;
  const saving = submitting && !media.mediaUploadStatus;
  const uploading = Boolean(media.mediaUploadStatus);

  // Adding is two screens: the show, then the ticket and notes. Editing is one.
  const [step, setStep] = useState<1 | 2>(() => (draft.restored && onTicketStep() ? 2 : 1));
  // Everything past the ticket and a note. A show already seen opens with it,
  // for the setlist and the photos.
  const [moreOpen, setMoreOpen] = useState<boolean | null>(() => draft.get("moreOpen", null));
  useKeepInDraft(draft, { moreOpen });
  const [showMissing, setShowMissing] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [venueFocused, setVenueFocused] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const chatButtonRef = useRef<HTMLButtonElement>(null);
  const showStep = useCallback((next: 1 | 2) => {
    setStep(next);
    setChatOpen(false);
    setShowMissing(false);
    requestAnimationFrame(() => {
      const heading = titleRef.current;
      heading?.closest(".app-shell__content")?.scrollTo(0, 0);
      heading?.focus({ preventScroll: true });
    });
  }, []);
  // The second step has its own place in the history, so the browser's Back
  // returns to the first one instead of leaving with what was typed.
  const openTicketStep = () => {
    if (!onTicketStep()) window.history.pushState({ addStep: 2 }, "");
    showStep(2);
  };
  const backToShow = () => {
    if (onTicketStep()) window.history.back();
    else showStep(1);
  };
  useEffect(() => {
    // A new form starts on the first step, whatever was here before it.
    if (!draft.restored && onTicketStep()) {
      window.history.replaceState({ ...window.history.state, addStep: undefined }, "");
    }
  }, [draft]);
  useEffect(() => {
    const onPopState = () => showStep(onTicketStep() ? 2 : 1);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [showStep]);
  const closeChat = () => {
    setChatOpen(false);
    chatButtonRef.current?.focus();
  };

  // Start in the artist box where that costs nothing. On a phone the focus
  // opened the keyboard and jumped the page past its own heading.
  const artistInputRef = useRef<HTMLInputElement>(null);
  const formReady = !(isEditMode && editQuery.isLoading);
  useEffect(() => {
    if (formReady && window.matchMedia("(min-width: 900px) and (pointer: fine)").matches) {
      artistInputRef.current?.focus({ preventScroll: true });
    }
  }, [formReady]);

  const sourceActive = (tag: string) =>
    (tag === "mail" && gmail.scanning) ||
    (tag === "url" && importUrlOpen) ||
    (tag === "pdf" && pdfImporting);
  const sourceLabel = (tag: string, label: string) =>
    tag === "mail" && gmail.scanning
      ? "Scanning..."
      : tag === "url" && fetchTMEvent.isPending
        ? "Importing..."
        : tag === "pdf" && pdfImporting
          ? "Extracting..."
          : label;

  // ── Import and chat (add mode only) ───────────────────────

  // Both are shortcuts into the same form, so they stay closed until asked for
  // and opening or closing one never touches what is typed.
  const renderStarters = () => (
    <div className="add-start">
      <div className="add-start__row">
        <button
          type="button"
          className="add-start__btn"
          aria-expanded={importOpen}
          aria-controls={importOpen ? "add-import" : undefined}
          data-testid="add-import-toggle"
          onClick={toggleImport}
        >
          <Import size={20} aria-hidden="true" />
          Import
          <ChevronDown size={18} aria-hidden="true" className="add-start__chev" />
        </button>
        <button
          ref={chatButtonRef}
          type="button"
          className="add-start__btn"
          aria-expanded={chatOpen}
          aria-controls="add-chat-panel"
          data-testid="add-chat-open"
          onClick={() => setChatOpen((open) => !open)}
        >
          <MessageCircle size={20} aria-hidden="true" />
          Use chat
        </button>
      </div>
      {importOpen && renderImport()}
      <p className="add-start__done" role="status">
        {importedFrom && !importOpen ? `Filled in from ${importedFrom}. Check it before you save.` : ""}
      </p>
    </div>
  );

  const renderImport = () => (
    <section id="add-import" className="add-import" aria-label="Import from">
      <div className="add-sources">
        {IMPORT_SOURCES.map((src) => {
          const Icon = SOURCE_ICONS[src.tag as keyof typeof SOURCE_ICONS];
          const active = sourceActive(src.tag);
          return (
            <button
              key={src.tag}
              type="button"
              className="add-source"
              aria-pressed={src.tag === "url" ? importUrlOpen : undefined}
              aria-busy={src.tag !== "url" && active ? true : undefined}
              onClick={
                src.tag === "mail" ? gmail.start
                : src.tag === "url" ? () => setImportUrlOpen((v) => !v)
                : () => pdfInputRef.current?.click()
              }
            >
              <span className="add-source__icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <span>
                <span className="add-source__label">{sourceLabel(src.tag, src.label)}</span>
                <span className="add-source__sub">{src.sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf"
        onChange={handlePdfImport}
        hidden
      />
      <p className="add-fld__hint">{GMAIL_WARNING.short}</p>
      {pdfError && <p className="add-error" role="alert">{pdfError}</p>}
      {pdfLimit && (
        <DailyLimitNotice
          compact
          limit={pdfLimit}
          hint="You can still fill in the fields below by hand."
        />
      )}

      {importUrlOpen && (
        <div className="add-fld">
          <div className="add-in">
            <Link2 aria-hidden="true" />
            <input
              type="text"
              aria-label="Ticketmaster URL"
              className="add-in__control"
              placeholder="https://www.ticketmaster.com/.../event/..."
              value={importUrlValue}
              onChange={(e) => setImportUrlValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); handleImportFromUrl(); }
                if (e.key === "Escape") { setImportUrlOpen(false); setImportUrlValue(""); }
              }}
              autoFocus
            />
            <Button
              size="sm"
              onClick={handleImportFromUrl}
              disabled={fetchTMEvent.isPending || !importUrlValue.trim()}
            >
              {fetchTMEvent.isPending ? "Loading..." : "Import"}
            </Button>
          </div>
          {fetchTMEvent.isError &&
            (getDailyLimit(fetchTMEvent.error) ? (
              <DailyLimitNotice
                compact
                limit={getDailyLimit(fetchTMEvent.error)!}
                hint="You can still fill in the fields below by hand."
              />
            ) : (
              <p className="add-error" role="alert">
                {fetchTMEvent.error?.message?.includes("not found")
                  ? "Event not found. Check the URL and try again."
                  : "Failed to import. Check the URL and try again."}
              </p>
            ))}
        </div>
      )}

      <AddShowGmail
        gmail={gmail}
        showName={gmailShowName}
        onSelect={handleSelectGmailResult}
      />
    </section>
  );

  // ── Lineup / cast ─────────────────────────────────────────

  /** Upcoming Ticketmaster events for what is typed; picking one fills the form. */
  const renderEventResults = (typed: string, keepTyped: () => void, byTitle: boolean) => (
    <div className="add-results" data-testid="add-headliner-results">
      <button type="button" className="add-result" onClick={keepTyped}>
        <span className="add-result__text">
          <span className="add-result__title">Use &quot;{typed}&quot;</span>
          <span className="add-result__sub">enter details manually</span>
        </span>
      </button>
      {tmSearchLimit && (
        <DailyLimitNotice
          compact
          limit={tmSearchLimit}
          hint="You can still enter the show by hand."
        />
      )}
      {tmSearch.isLoading && (
        <div className="add-results__status">Searching upcoming events...</div>
      )}
      {tmSearch.data?.map((result) => (
        <button
          key={result.tmEventId}
          type="button"
          className={`add-result${selectedTmEvent?.tmEventId === result.tmEventId ? " add-result--on" : ""}`}
          onClick={() => {
            handleSelectTmResult(result, { replaceTitle: byTitle });
            clearHeadlinerSearch();
            clearTitleSearch();
          }}
        >
          <span className="add-result__text">
            <span className="add-result__title">{result.name}</span>
            <span className="add-result__sub">
              {[result.venueName, result.venueCity, result.date].filter(Boolean).join(" · ")}
            </span>
          </span>
        </button>
      ))}
      {tmSearch.data && tmSearch.data.length === 0 && (
        <div className="add-results__status">No upcoming events found</div>
      )}
    </div>
  );

  /** People for a festival's headliner or a play's lead. Never events: one
      would drag in a venue, a date and a kind from a single show. */
  const renderLeadResults = () => (
    <div className="add-results" data-testid="add-headliner-results">
      <button type="button" className="add-result" onClick={useManualHeadliner}>
        <span className="add-result__text">
          <span className="add-result__title">Use &quot;{headlinerName}&quot;</span>
          <span className="add-result__sub">enter details manually</span>
        </span>
      </button>
      {leadSearch.isLoading && (
        <div className="add-results__status">Searching artists...</div>
      )}
      {leadSearch.data?.map((artist) => (
        <button
          key={artist.wikidataQid ?? artist.tmAttractionId ?? artist.name}
          type="button"
          className="add-result"
          onClick={() => handleSelectArtistAsHeadliner(artist)}
        >
          {artist.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={artist.imageUrl} alt="" className="add-result__img" />
          )}
          <span className="add-result__text">
            <span className="add-result__title">{artist.name}</span>
            {"subtitle" in artist && artist.subtitle && (
              <span className="add-result__sub">{artist.subtitle}</span>
            )}
          </span>
        </button>
      ))}
      {leadSearch.data && leadSearch.data.length === 0 && (
        <div className="add-results__status">No matching artists found</div>
      )}
    </div>
  );

  /** The artist of a concert or comedy show, or the lead of a play or festival. */
  const renderHeadlinerInput = () => (
    <>
      <div className="add-in">
        <Search aria-hidden="true" />
        <input
          id="add-headliner"
          type="text"
          aria-label={kind === "theatre" ? "Lead performer" : titled ? "Headliner" : "Artist or show"}
          className="add-in__control"
          placeholder={titled ? "Search for an artist..." : "Search for an artist or show..."}
          value={headlinerName}
          onChange={(e) => handleHeadlinerInput(e.target.value)}
          maxLength={InputMaxLength.performerName}
          ref={artistInputRef}
        />
        {titled && (
          <span className="add-in__suffix">{kind === "theatre" ? "lead" : "headliner"}</span>
        )}
      </div>
      {debouncedQuery.length >= 2 &&
        (titled ? renderLeadResults() : renderEventResults(headlinerName, useManualHeadliner, false))}
    </>
  );

  const renderPerformerResults = () => {
    if (debouncedPerformerQuery.length < 2) return null;
    return (
      <div className="add-results" data-testid="add-performer-results">
        <button type="button" className="add-result" onClick={handleAddPerformer}>
          <span className="add-result__text">
            <span className="add-result__title">Add &quot;{performerSearchInput}&quot;</span>
            <span className="add-result__sub">enter manually</span>
          </span>
        </button>
        {performerArtistSearch.isLoading && (
          <div className="add-results__status">Searching artists...</div>
        )}
        {performerArtistSearch.data?.map((artist) => (
          <button
            key={artist.wikidataQid ?? artist.tmAttractionId ?? artist.name}
            type="button"
            className="add-result"
            onClick={() => handleSelectArtistAsPerformer(artist)}
          >
            {artist.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={artist.imageUrl} alt="" className="add-result__img" />
            )}
            <span className="add-result__text">
              <span className="add-result__title">{artist.name}</span>
              {/* Wikidata disambiguation, e.g. "American actor" — lets
                  the user pick the right same-named person. */}
              {"subtitle" in artist && artist.subtitle && (
                <span className="add-result__sub">{artist.subtitle}</span>
              )}
            </span>
          </button>
        ))}
        {performerArtistSearch.data &&
          performerArtistSearch.data.length === 0 &&
          !performerArtistSearch.isLoading && (
            <div className="add-results__status">No matching artists found</div>
          )}
      </div>
    );
  };

  const renderLineup = () => (
    <div className="add-fld">
      <div className="add-fld__head">
        <span className="add-fld__label">
          {kind === "theatre" ? "Cast" : titled ? "Lineup" : "Also on the bill"}
          {performers.length > 0 && (
            <span className="add-fld__count">
              {" "}{performers.length + (titled && headliner.name ? 1 : 0)}
            </span>
          )}{" "}
          <span className="add-fld__optional">· optional</span>
        </span>
      </div>
      <div className="add-lineup">
        {titled && renderHeadlinerInput()}

        {performers.map((p, i) => (
          <div key={`${p.name}-${i}`} className="add-lineup-row" data-testid="add-lineup-row">
            <div className="add-lineup-row__name">
              <span className="add-lineup-row__title">{p.name}</span>
              <span
                className={`add-lineup-row__match${p.tmAttractionId || p.wikidataQid ? " add-lineup-row__match--ok" : ""}`}
              >
                {p.tmAttractionId || p.wikidataQid ? "✓ matched" : "no match"}
              </span>
            </div>
            {p.role === "cast" ? (
              <div className="add-lineup-row__character">
                <div className="add-in">
                  <input
                    type="text"
                    aria-label={`Character for ${p.name}`}
                    className="add-in__control"
                    placeholder="character / role (optional)"
                    value={p.characterName ?? ""}
                    onChange={(e) => handleUpdatePerformerCharacterName(i, e.target.value)}
                    maxLength={InputMaxLength.characterName}
                  />
                </div>
              </div>
            ) : null}
            <div className="add-lineup-row__controls">
              {p.role === "cast" ? (
                <span className="add-role">cast</span>
              ) : (
                <div className="add-seg" role="group" aria-label={`Role for ${p.name}`}>
                  {(["headliner", "support"] as const).map((role) => (
                    <button
                      key={role}
                      type="button"
                      className="add-seg__opt"
                      aria-pressed={p.role === role}
                      onClick={() => {
                        if (p.role !== role) handleTogglePerformerRole(i);
                      }}
                    >
                      {role === "headliner" ? "Headliner" : "Support"}
                    </button>
                  ))}
                </div>
              )}
              <Button
                variant="soft"
                size="sm"
                aria-label={`Remove ${p.name}`}
                onClick={() => handleRemovePerformer(i)}
              >
                Remove
              </Button>
            </div>
          </div>
        ))}

        {kind === "festival" && festivalFlow.rows.length > 0 && festivalFlow.phase !== "extracting" && (
          <Button variant="soft" onClick={() => setFestivalModalOpen(true)}>
            Reopen picker
          </Button>
        )}

        {/* Add another performer */}
        <div className="add-in">
          <Search aria-hidden="true" />
          <input
            type="text"
            aria-label={kind === "theatre" ? "Add a cast member" : "Add an artist"}
            className="add-in__control"
            placeholder={kind === "theatre" ? "search cast..." : "search artists..."}
            value={performerSearchInput}
            onChange={(e) => handlePerformerSearchInput(e.target.value)}
            maxLength={InputMaxLength.performerName}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddPerformer();
              }
            }}
          />
          {kind === "concert" && <span className="add-in__suffix">setlist.fm</span>}
        </div>

        {/* Artist (TM attraction) search for support performers. Picking
            one keeps the tmAttractionId / musicbrainzId / image so the
            row shows "✓ matched" instead of "no match". */}
        {renderPerformerResults()}
      </div>
    </div>
  );

  // ── Where / when ──────────────────────────────────────────

  // Venue results: Showbook's own venues first, then Places suggestions
  // that aren't already one of those.
  const localVenues = localVenueSearch.data ?? [];
  const localPlaceIds = new Set(localVenues.map((v) => v.googlePlaceId).filter(Boolean));
  const venuePlaces = venueSearch.results.filter((p) => !localPlaceIds.has(p.placeId));
  const venueSearching = venueSearch.isSearching || localVenueSearch.isLoading;
  // With Places unavailable the dropdown only opens for Showbook's own
  // matches; it never sits open over the form just to say so.
  const showVenueResults =
    debouncedVenueQuery.length >= 2 &&
    !tmEnriched &&
    (!venueSearchUnavailable || localVenues.length > 0 || localVenueSearch.isLoading);
  // A venue typed by hand gets a city field of its own: when the search can't
  // answer, when it finds nothing, or when the user keeps the typed name.
  const venueNotFound =
    debouncedVenueQuery.length >= 2 &&
    !venueSearching &&
    localVenues.length === 0 &&
    venuePlaces.length === 0;
  const showVenueByHand =
    (venueSearchUnavailable || venueByHand) &&
    !tmEnriched &&
    !venuePicked &&
    venue.name.length > 0;

  // The city shows which of two same-named venues this is, except while typing.
  const showVenueCity =
    Boolean(venue.name && venue.city) && !showVenueByHand && (tmEnriched || !venueFocused);

  const renderVenue = () => (
    <div className={`add-fld ${filledClass("venue") ?? ""}`}>
      <div className="add-fld" style={{ position: "relative" }}>
        <div className="add-fld__head">
          <label className="add-fld__label" htmlFor="add-venue">Venue</label>
          {(tmEnriched || venue.googlePlaceId) && (
            <span className="add-fld__hint">
              {tmEnriched ? "auto · from ticket" : "auto · google places"}
            </span>
          )}
        </div>
        <div className={`add-in${tmEnriched ? " add-in--readonly" : ""}`}>
          <MapPin aria-hidden="true" />
          <input
            id="add-venue"
            type="text"
            className="add-in__control"
            placeholder="Search for a venue..."
            value={showVenueCity ? `${venue.name} · ${venue.city}` : tmEnriched ? venue.name : venueQuery}
            onFocus={() => setVenueFocused(true)}
            onBlur={() => setVenueFocused(false)}
            onChange={(e) => {
              if (tmEnriched) return;
              handleVenueInput(e.target.value);
            }}
            readOnly={tmEnriched}
          />
        </div>
        {showVenueResults && (
          <div className="add-results add-results--overlay" data-testid="add-venue-results">
            {venueSearching && localVenues.length === 0 && venuePlaces.length === 0 && (
              <div className="add-results__status">Searching venues...</div>
            )}
            {/* Venues Showbook already has: these keep working when Google
                Places is at its daily limit, and picking one is free. */}
            {localVenues.map((v) => (
              <button
                key={v.id}
                type="button"
                className="add-result"
                onClick={() => handleSelectLocalVenue(v)}
              >
                <span className="add-result__text">
                  <span className="add-result__title">{v.name}</span>
                  <span className="add-result__sub">
                    {[v.city, v.stateRegion].filter(Boolean).join(", ")}
                  </span>
                </span>
              </button>
            ))}
            {venuePlaces.map((place) => (
              <button
                key={place.placeId}
                type="button"
                className="add-result"
                onClick={() => handleSelectPlace(place)}
              >
                <span className="add-result__text">
                  <span className="add-result__title">{place.displayName}</span>
                  <span className="add-result__sub">{place.formattedAddress}</span>
                </span>
              </button>
            ))}
            {!venueSearchUnavailable && venueNotFound && (
              <div className="add-results__status">No venues found</div>
            )}
            {!venueSearchUnavailable && !venueSearching && (
              <button
                type="button"
                className="add-result"
                data-testid="add-venue-use-typed"
                onClick={handleUseTypedVenue}
              >
                <span className="add-result__text">
                  <span className="add-result__title">Use “{venue.name}”</span>
                  <span className="add-result__sub">Type its city yourself</span>
                </span>
              </button>
            )}
          </div>
        )}
      </div>
      {/* A venue typed by hand. When venue search can't answer (daily limit,
          or an outage) adding the show still works: the notice sits under the field, in the page
          flow, and a typed venue gets a city field of its own. */}
      {showVenueByHand && (
        <>
          {venueLimit ? (
            <DailyLimitNotice
              compact
              limit={venueLimit}
              hint="You can still type the venue and its city by hand."
            />
          ) : venueSearchUnavailable ? (
            <p className="add-fld__hint" role="status">
              Venue search is unavailable. Type the venue and its city by hand.
            </p>
          ) : null}
          <div className="add-in">
            <input
              id="add-venue-city"
              type="text"
              className="add-in__control"
              placeholder="City"
              aria-label="Venue city"
              autoFocus={venueByHand}
              value={venue.city}
              maxLength={InputMaxLength.venueCity}
              onChange={(e) => handleVenueCityInput(e.target.value)}
            />
          </div>
        </>
      )}
    </div>
  );

  const renderDates = () => (
    <div className="add-fld">
      <div className="add-row add-row--dates">
        <div className={`add-fld ${filledClass("date") ?? ""}`}>
          <label className="add-fld__label" htmlFor="add-date">
            {kind === "festival" ? "First day" : "Performance date"}
          </label>
          <div className={`add-in${shownDateError ? " add-in--invalid" : ""}`}>
            <input
              id="add-date"
              type="date"
              className="add-in__control"
              value={date}
              min={SHOW_DATE_MIN}
              max={SHOW_DATE_MAX}
              aria-invalid={shownDateError ? true : undefined}
              aria-describedby={shownDateError ? "add-date-error" : undefined}
              onChange={(e) => handleDateChange(e.target.value)}
              onFocus={() => setEditingDate("date")}
              onBlur={() => setEditingDate(null)}
            />
          </div>
          {shownDateError && (
            <p id="add-date-error" className="add-error" role="alert" data-testid="add-date-error">
              {shownDateError}
            </p>
          )}
        </div>

        {kind !== "festival" && !isEditMode && (
          <div className="add-fld">
            <label className="add-fld__label" htmlFor="add-time">Local time</label>
            <div className="add-in">
              <input
                id="add-time"
                type="time"
                className="add-in__control"
                value={localTime}
                disabled={undated}
                onChange={(e) => setLocalTime(e.target.value)}
              />
            </div>
          </div>
        )}

        {kind === "festival" && (
          <div className="add-fld">
            <label className="add-fld__label" htmlFor="add-end-date">Last day</label>
            <div className={`add-in${shownEndDateError ? " add-in--invalid" : ""}`}>
              <input
                id="add-end-date"
                type="date"
                className="add-in__control"
                value={endDate}
                disabled={undated}
                min={date && !dateError ? date : SHOW_DATE_MIN}
                max={SHOW_DATE_MAX}
                aria-invalid={shownEndDateError ? true : undefined}
                aria-describedby={shownEndDateError ? "add-end-date-error" : undefined}
                onChange={(e) => setEndDate(e.target.value)}
                onFocus={() => setEditingDate("endDate")}
                onBlur={() => setEditingDate(null)}
              />
            </div>
            {shownEndDateError && (
              <p id="add-end-date-error" className="add-error" role="alert" data-testid="add-end-date-error">
                {shownEndDateError}
              </p>
            )}
          </div>
        )}
      </div>

      {/* The date alone decides where the show goes. */}
      {!isEditMode && timing && timing !== "upcoming" && (
        <p className="add-fld__hint" data-testid="add-timing-status">
          Goes to {destinationName(timing)} · {relativeDayLabel(date, undefined, runEnd)}
        </p>
      )}

      {/* A run lasts weeks, so it can be saved before picking a night. */}
      {!isEditMode && (
        <label className="add-check">
          <input
            type="checkbox"
            checked={undated}
            onChange={(e) => chooseDateLater(e.target.checked)}
            data-testid="add-date-later"
          />
          <span>Choose the performance later</span>
        </label>
      )}
    </div>
  );

  /** Only an upcoming date leaves the question open. */
  const renderTicketsQuestion = () =>
    isEditMode || timing !== "upcoming" ? null : (
      <label className="add-check">
        <input
          type="checkbox"
          checked={hasTickets}
          onChange={(e) => setHasTickets(e.target.checked)}
          data-testid="add-have-tickets"
        />
        <span>I have tickets</span>
      </label>
    );

  // ── Details ───────────────────────────────────────────────

  const fetchSetlistFor = async (name: string, isHeadliner: boolean) => {
    setFetchingSetlistFor((prev) => ({ ...prev, [name]: true }));
    try {
      const result = await utils.enrichment.fetchSetlist.fetch({ performerName: name, date });
      if (!result) return;
      if (result.mbid) {
        if (isHeadliner) {
          setHeadliner((prev) =>
            prev.musicbrainzId === result.mbid ? prev : { ...prev, musicbrainzId: result.mbid },
          );
        } else {
          setPerformers((prev) =>
            prev.map((pp) =>
              pp.name === name && !pp.musicbrainzId ? { ...pp, musicbrainzId: result.mbid } : pp,
            ),
          );
        }
      }
      if (result.setlist && setlistTotalSongs(result.setlist) > 0) {
        setSetlistsByPerformer((prev) => ({ ...prev, [name]: result.setlist! }));
        if (isHeadliner && result.tourName) setTourName(result.tourName);
      }
    } finally {
      setFetchingSetlistFor((prev) => ({ ...prev, [name]: false }));
    }
  };

  const renderTicketFields = () =>
    !ticketFieldsShown ? null : (
      <div className="add-tickets">
        {kind !== "festival" && (
          <div className={filledClass("seat")}>
            <TextField
              id="add-seat"
              label="Seat or section"
              optional
              placeholder="e.g. ORCH L · 14"
              value={seat}
              onChange={setSeat}
              maxLength={InputMaxLength.seat}
            />
          </div>
        )}
        <div className="add-fld">
          <label className="add-fld__label" htmlFor="add-ticket-count">
            Tickets <span className="add-fld__optional">· optional</span>
          </label>
          <div className={`add-in${ticketCountError ? " add-in--invalid" : ""}`}>
            <input
              id="add-ticket-count"
              type="number"
              className="add-in__control"
              placeholder="1"
              value={ticketCount}
              onChange={(e) => setTicketCount(e.target.value)}
              min={TICKET_COUNT_MIN}
              max={TICKET_COUNT_MAX}
              step="1"
              aria-invalid={ticketCountError ? true : undefined}
              aria-describedby={ticketCountError ? "add-ticket-count-error" : undefined}
            />
          </div>
          {ticketCountError && (
            <p
              id="add-ticket-count-error"
              className="add-error"
              role="alert"
              data-testid="add-ticket-count-error"
            >
              {ticketCountError}
            </p>
          )}
        </div>
        <div className="add-fld">
          <label className="add-fld__label" htmlFor="add-price">
            Total paid <span className="add-fld__optional">· optional</span>
          </label>
          <div className={`add-in${pricePaidError ? " add-in--invalid" : ""}`}>
            <span className="add-in__suffix" aria-hidden="true">$</span>
            <input
              id="add-price"
              type="number"
              className="add-in__control"
              placeholder="0.00"
              value={pricePaid}
              onChange={(e) => setPricePaid(e.target.value)}
              min="0"
              step="0.01"
              aria-invalid={pricePaidError ? true : undefined}
              aria-describedby={pricePaidError ? "add-price-error" : undefined}
            />
            <span className="add-in__suffix">USD</span>
          </div>
          {pricePaidError && (
            <p
              id="add-price-error"
              className="add-error"
              role="alert"
              data-testid="add-price-error"
            >
              {pricePaidError}
            </p>
          )}
        </div>
      </div>
    );

  const renderNotes = () => (
    <div className="add-fld">
      <label className="add-fld__label" htmlFor="add-notes">
        Private note <span className="add-fld__optional">· optional</span>
      </label>
      <div className="add-in add-in--area">
        <textarea
          id="add-notes"
          className="add-in__control"
          placeholder="Only you can see this"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={InputMaxLength.notes}
          rows={4}
        />
      </div>
    </div>
  );

  const renderDetails = () => (
    <>
      {/* Festivals don't have tours */}
      {kind !== "festival" && (
        <TextField
          id="add-tour"
          label="Tour"
          optional
          hint={setlistQuery.data?.tourName ? "auto · setlist.fm" : undefined}
          icon={<Music2 aria-hidden="true" />}
          placeholder="e.g. Romance World Tour"
          value={tourName}
          onChange={setTourName}
          maxLength={InputMaxLength.tourName}
        />
      )}

      {kind === "comedy" && (
        <TextField
          id="add-opener"
          label="Opener"
          optional
          placeholder="Opening act name"
          value={openerName}
          onChange={setOpenerName}
          maxLength={InputMaxLength.performerName}
        />
      )}

      {kind === "theatre" && (
        <div className="add-fld">
          <div className="add-fld__head">
            <span className="add-fld__label">
              Playbill Photo <span className="add-fld__optional">· optional</span>
            </span>
            <span className="add-fld__hint">OCR cast extraction</span>
          </div>
          <div className="add-upload">
            <span className="add-upload__text">
              <b>{extractCast.isPending ? "Extracting cast from photo..." : "Photo of the playbill cast page"}</b>
              We read the cast list and add it to the lineup.
            </span>
            <label className="dbk-btn dbk-btn--soft dbk-btn--md">
              <Upload size={20} aria-hidden="true" />
              Upload playbill
              <input
                type="file"
                accept="image/*"
                onChange={handlePlaybillUpload}
                className="add-visually-hidden"
              />
            </label>
          </div>
          {extractCast.isError &&
            (getDailyLimit(extractCast.error) ? (
              <DailyLimitNotice
                compact
                limit={getDailyLimit(extractCast.error)!}
                hint="You can still add the cast by hand above."
              />
            ) : (
              <p className="add-error" role="alert">Could not extract cast. Add manually above.</p>
            ))}
          {castMembers.length > 0 && (
            <div className="add-extracted">
              <div className="add-extracted__title">Extracted Cast</div>
              {castMembers.map((c, i) => (
                <div key={i} className="add-extracted__row">
                  <b>{c.actor}</b> <span>as {c.role}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Photos and videos, staged for upload after save. Opens on the
          day of the show, matching the server gate. */}
      {canStageMedia && (
        <div className="add-fld">
          <span className="add-fld__label">
            Photos & videos <span className="add-fld__optional">· optional</span>
          </span>
          <MediaUploadSection
            media={media}
            disabled={saving}
            lineupNames={[
              ...(headliner.name ? [headliner.name] : []),
              ...performers.map((p) => p.name).filter(Boolean),
            ]}
          />
        </div>
      )}

      {/* Setlist, one block per performer (past concerts) */}
      {isPastConcert && kind === "concert" && (
        <div className="add-fld" data-testid="setlist-section">
          <div className="add-fld__head">
            <span className="add-fld__label">Setlist</span>
            <span className="add-fld__hint">one block per performer</span>
          </div>
          <div className="add-setlist__blocks">
            {headliner.name && (
              <PerformerSetlistBlock
                performerName={headliner.name}
                setlist={setlistsByPerformer[headliner.name] ?? null}
                loading={setlistQuery.isLoading}
                fetchingFor={fetchingSetlistFor}
                onFetch={() => fetchSetlistFor(headliner.name, true)}
                onChange={(next) =>
                  setSetlistsByPerformer((prev) => ({ ...prev, [headliner.name]: next }))
                }
              />
            )}
            {performers
              .filter((p) => p.role === "support")
              .map((p) => (
                <PerformerSetlistBlock
                  key={p.name}
                  performerName={p.name}
                  setlist={setlistsByPerformer[p.name] ?? null}
                  loading={false}
                  fetchingFor={fetchingSetlistFor}
                  onFetch={() => fetchSetlistFor(p.name, false)}
                  onChange={(next) =>
                    setSetlistsByPerformer((prev) => ({ ...prev, [p.name]: next }))
                  }
                />
              ))}
          </div>
        </div>
      )}

    </>
  );

  const showMore = moreOpen ?? timing === "past";
  const moreLabel =
    kind === "theatre"
      ? "Cast and tour"
      : kind === "festival" ? "Lineup" : isPastConcert ? "Lineup, setlist and photos" : "Lineup and tour";

  // ── Commit bar ────────────────────────────────────────────

  const missing = [
    !kind && "kind",
    !hasIdentity && (titled ? "title" : "artist"),
    !venue.name && "venue",
    venue.name && !venue.city && "venue city",
    ((!date && !undated) || (dateError && !shownDateError)) && "date",
    endDateError && !shownEndDateError && "end date",
  ].filter(Boolean).join(", ");

  const totalErrors =
    validationErrorCount + (saveErrorCause ? 1 : 0);
  const errorLabel = `${totalErrors} ${totalErrors === 1 ? "error" : "errors"}`;

  const renderCommit = () => (
    <>
      <div className={`add-commit${isEditMode ? "" : " add-commit--add"}`}>
        {(isEditMode || missing || validationErrorCount > 0) && (
          <span className="add-commit__status">
            {!isEditMode && missing ? <>Still needed: {missing}</> : errorLabel}
          </span>
        )}
        {isEditMode && (
          <Button variant="soft" onClick={() => router.back()}>
            Cancel
          </Button>
        )}
        <Button
          variant="accent"
          icon={isEditMode || saving || uploading ? undefined : <Check size={20} strokeWidth={2.4} aria-hidden="true" />}
          onClick={() => handleFormSave()}
          disabled={!canSave || saving || uploading}
          data-testid="add-save"
        >
          {saving
            ? "Saving..."
            : uploading
              ? "Uploading..."
              : isEditMode ? "Save changes" : saveText}
        </Button>
      </div>
      {(isEditMode || step === 2) && renderSaveError()}
    </>
  );

  // No answer isn't a refusal: the show may be saved, so say that instead.
  const unconfirmed = !isEditMode && isSaveUnanswered(saveErrorCause);

  const renderUnconfirmed = () =>
    unconfirmed ? (
      <div className="add-unconfirmed" role="alert">
        <CloudOff size={20} aria-hidden="true" />
        <div>
          <b>Save unconfirmed</b>
          <p>The answer didn’t reach us. What you typed is still here, and trying again won’t add it twice.</p>
        </div>
      </div>
    ) : null;

  const renderSaveError = () =>
    saveErrorCause && !unconfirmed ? (
      <p className="add-error" role="alert">
        {isDemoReadOnly(saveErrorCause)
          ? DEMO_READ_ONLY_MESSAGE
          : "Failed to save show. Please try again."}
      </p>
    ) : null;

  // ── End of the first step ─────────────────────────────────

  const saveText = unconfirmed
    ? "Check and retry"
    : undated || (timing === "upcoming" && !hasTickets)
      ? "Save watch"
      : timing === "upcoming" ? "Save ticket" : saveLabel(validDateForTiming, false, undefined, runEnd);

  /** Do `next`, or say what is missing and go to it. */
  const withEssentials = (next: () => void) => {
    if (!missing && !shownDateError && !shownEndDateError) {
      next();
      return;
    }
    setShowMissing(true);
    const target = !kind
      ? ".add-kind"
      : !hasIdentity
        ? titled ? "#add-production" : "#add-headliner"
        : !venue.name || (!venue.city && !showVenueByHand)
          ? "#add-venue"
          : !venue.city
            ? "#add-venue-city"
            : (!date && !undated) || dateError
              ? "#add-date"
              : "#add-end-date";
    document.querySelector<HTMLElement>(`main .add-page ${target}`)?.focus();
  };

  const renderStepOneEnd = () => (
    <div className="add-next">
      {step === 1 && renderUnconfirmed()}
      <p className="add-next__missing" role="status">
        {showMissing && missing ? `Still needed: ${missing}` : ""}
      </p>
      <div className="add-next__row">
        {/* Saving now is always on offer: no ticket, no notes, done. */}
        <Button
          variant="soft"
          onClick={() => withEssentials(validationErrorCount > 0 ? openTicketStep : handleFormSave)}
          disabled={saving || uploading}
          data-testid="add-quick-save"
        >
          {saving ? "Saving..." : timing || unconfirmed ? saveText : "Save watch"}
        </Button>
        <Button
          variant="accent"
          className="add-next__go"
          onClick={() => withEssentials(openTicketStep)}
          data-testid="add-continue"
        >
          {timing === "past" ? "Continue to details" : "Continue to tickets"}
          <ArrowRight size={20} aria-hidden="true" />
        </Button>
      </div>
      {step === 1 && renderSaveError()}
    </div>
  );

  // ── Main render ───────────────────────────────────────────

  const previewProps = {
    kind,
    date,
    endDate,
    localTime,
    venue,
    headliner,
    productionName,
    performers,
    seat,
    pricePaid,
    ticketCount,
    tourName,
    hasTickets,
    setlistsByPerformer,
    stagedMedia: media.stagedMedia,
    isEditMode,
  };

  if (isEditMode && editQuery.isLoading) {
    return (
      <div className="add-page">
        <p className="add-head__meta" role="status">Loading show...</p>
      </div>
    );
  }

  return (
    <>
      <div
        className={`add-page add-page--${isEditMode ? "edit" : "add"}`}
        data-step={isEditMode ? undefined : step}
      >
        <header className="add-head">
          {!isEditMode && step === 2 && (
            <button type="button" className="add-back" onClick={backToShow}>
              <ArrowLeft size={20} aria-hidden="true" />
              Back
            </button>
          )}
          <h1 className="add-head__title" ref={titleRef} tabIndex={-1}>
            {isEditMode ? "Edit show" : step === 1 ? "Add a show" : "Ticket details"}
          </h1>
        </header>

        <div className="add-body">
          <form
            className="add-form"
            aria-label={isEditMode ? "Edit show" : "Add a show"}
            onSubmit={(e) => e.preventDefault()}
          >
            {!isEditMode && renderStarters()}

            <section className="add-section add-step add-step--1" aria-labelledby="add-show-title">
              <div className="add-step__head">
                <h2 id="add-show-title" className="add-section__title">
                  Show details
                </h2>
                {!isEditMode && <span className="add-step__count">Step 1 of 2</span>}
              </div>

              <div className={`add-fld ${filledClass("kind") ?? ""}`}>
                <span className="sr-only" id="add-kind-label">What kind of show?</span>
                <div className="add-kinds" role="group" aria-labelledby="add-kind-label">
                  {KIND_CONFIG.map((k) => (
                    <button
                      key={k.kind}
                      type="button"
                      className="add-kind"
                      aria-pressed={kind === k.kind}
                      onClick={() => changeKind(k.kind)}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`add-fld ${filledClass("headliner") ?? ""}`}>
                {titled ? (
                  <>
                    <TextField
                      id="add-production"
                      label={kind === "festival" ? "Festival name" : "Production"}
                      icon={kind === "theatre" ? <Theater aria-hidden="true" /> : <Music2 aria-hidden="true" />}
                      placeholder={kind === "festival" ? "e.g. Governors Ball, Coachella" : "e.g. Wicked, Hamilton"}
                      value={productionName}
                      onChange={handleProductionInput}
                      maxLength={InputMaxLength.productionName}
                    />
                    {kind === "theatre" &&
                      debouncedTitle.length >= 2 &&
                      renderEventResults(productionName, clearTitleSearch, true)}
                  </>
                ) : (
                  <>
                    <label className="add-fld__label" htmlFor="add-headliner">Artist or show</label>
                    {renderHeadlinerInput()}
                  </>
                )}
              </div>

              {/* Festival: upload a poster or schedule to fill the lineup */}
              {kind === "festival" && (
                <div className="add-fld">
                  <div className="add-fld__head">
                    <span className="add-fld__label">
                      Poster or Schedule <span className="add-fld__optional">· optional</span>
                    </span>
                    <span className="add-fld__hint">image or PDF · LLM extracts the lineup</span>
                  </div>
                  <div className="add-upload">
                    <input
                      ref={festivalFileInputRef}
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleFestivalFileChange}
                      hidden
                    />
                    <span className="add-upload__text">
                      <b>
                        {festivalFlow.rows.length > 0
                          ? `${festivalFlow.rows.length} artists extracted`
                          : "Poster image or schedule PDF"}
                      </b>
                      {festivalFlow.rows.length > 0
                        ? `${performers.length} added to the lineup`
                        : "drop the poster image or schedule PDF — pick who you saw"}
                    </span>
                    <Button
                      variant="soft"
                      icon={<Upload size={20} aria-hidden="true" />}
                      onClick={() => festivalFileInputRef.current?.click()}
                      disabled={festivalFlow.phase === "extracting"}
                      aria-busy={festivalFlow.phase === "extracting" || undefined}
                    >
                      {festivalFlow.phase === "extracting" ? "Reading…" : "Upload poster"}
                    </Button>
                  </div>
                </div>
              )}

              {renderVenue()}
              {renderDates()}
              {!isEditMode && renderStepOneEnd()}
            </section>

            <section className="add-section add-step add-step--2" aria-label="Ticket details">
              {step === 2 && renderUnconfirmed()}
              {renderTicketsQuestion()}
              {renderTicketFields()}
              {renderNotes()}
              {isEditMode ? (
                <>
                  {renderLineup()}
                  {renderDetails()}
                </>
              ) : (
                <div className="add-more">
                  <button
                    type="button"
                    className="add-more__toggle"
                    aria-expanded={showMore}
                    aria-controls={showMore ? "add-more-panel" : undefined}
                    onClick={() => setMoreOpen(!showMore)}
                  >
                    {moreLabel}
                    <ChevronDown size={18} aria-hidden="true" className="add-start__chev" />
                  </button>
                  {showMore && (
                    <div id="add-more-panel" className="add-section">
                      {renderLineup()}
                      {renderDetails()}
                    </div>
                  )}
                </div>
              )}
              {renderCommit()}
            </section>
          </form>

          {/* From 900: a side column with the ticket and, once asked for, the
              chat. Under 900 its children join the page grid: the ticket heads
              the second step and the chat docks above the bottom bar. Edit
              mode has no chat. */}
          <div className="add-side">
            <div className="add-preview">
              <LivePreview {...previewProps} />
            </div>
            {!isEditMode && step === 1 && (
              <nav className="add-links" aria-label="Other ways to start">
                <Link href="/shows?view=upcoming" className="add-link">
                  <span className="add-link__icon" aria-hidden="true"><Bookmark size={20} /></span>
                  <span className="add-link__text">
                    <b>Your saved shows</b>
                    Check a performance before adding it
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </Link>
                <Link href="/preferences#email-forwarding" className="add-link">
                  <span className="add-link__icon" aria-hidden="true"><Mail size={20} /></span>
                  <span className="add-link__text">
                    <b>Ticket emails</b>
                    Forward or review a confirmation
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </Link>
              </nav>
            )}
            {!isEditMode && (
              <aside id="add-chat-panel" className="add-assist" aria-label="Fill in by chat" hidden={!chatOpen}>
                <AddShowChat
                  open={chatOpen}
                  onClose={closeChat}
                  askAi={askAi}
                  parseChat={parseChat}
                  festivalFlowPhase={festivalFlow.phase}
                  onFestivalFile={openFestivalPicker}
                  searchTMEvents={searchTMEvents}
                  onTmEventSelected={handleChatTmEventSelected}
                  onParsed={applyChatParse}
                />
              </aside>
            )}
          </div>
        </div>
      </div>
      <FestivalLineupModal
        open={festivalModalOpen}
        onClose={() => setFestivalModalOpen(false)}
        flow={festivalFlow}
        submitLabel="Add to show"
      />
      {aiConsentModal}
      {gmailConsentModal}
    </>
  );
}

const onTicketStep = () =>
  (window.history.state as { addStep?: number } | null)?.addStep === 2;

// ── Sub-components ───────────────────────────────────────────

function TextField({
  id,
  label,
  hint,
  optional,
  icon,
  placeholder,
  value,
  onChange,
  maxLength,
}: {
  id: string;
  label: string;
  hint?: string;
  optional?: boolean;
  icon?: ReactNode;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
}) {
  return (
    <div className="add-fld">
      <div className="add-fld__head">
        <label className="add-fld__label" htmlFor={id}>
          {label}
          {optional && <span className="add-fld__optional"> · optional</span>}
        </label>
        {hint && <span className="add-fld__hint">{hint}</span>}
      </div>
      <div className="add-in">
        {icon}
        <input
          id={id}
          type="text"
          className="add-in__control"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={maxLength}
        />
      </div>
    </div>
  );
}

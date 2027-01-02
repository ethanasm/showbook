"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  classifyShowDate,
  cleanImportedPrice,
  localIsoDate,
  deriveFollowSuggestions,
  hasShowDayArrived,
  parseValidTicketCount,
  setlistTotalSongs,
  validatePricePaid,
  validateShowDate,
  validateShowEndDate,
  validateTicketCount,
  type PerformerSetlist,
  isSaveUnanswered,
  linkProblem,
} from "@showbook/shared";
import { lineupToSave, mergeAutoSetlist } from "@/lib/add-lineup";
import { showShowAddedToast } from "@/components/add/ShowAddedToast";
import { followOrChoose } from "@/lib/follow-limit";
import { useKeepInDraft, useKeptDraft } from "@/lib/kept-draft";
import { atAddPlace } from "@/lib/add-steps";
import { keptNewerMessage } from "@/lib/kept-newer";
import { trpc } from "@/lib/trpc";
import { getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";
import { usePlaceSearch } from "@/lib/usePlaceSearch";
import { useStickyDailyLimit } from "@/lib/useStickyDailyLimit";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import type { ShowKind } from "@/components/design-system";
import {
  useFestivalLineup,
  type SelectedFestivalArtist,
  type FestivalLineupMeta,
} from "@/components/add/useFestivalLineup";
import { useConsent } from "@/components/ai-consent/useConsent";
import { useMediaStaging } from "@/components/add/MediaUploadSection";
import { useEditShowPrefill } from "./useEditShowPrefill";
import type {
  CastMember,
  ChatParsedResult,
  GmailResult,
  HeadlinerData,
  PerformerData,
  TMResult,
  VenueData,
} from "./types";

/** Field keys `applyChatParse` can fill; the page highlights them briefly. */
export type ChatFilledField = "kind" | "headliner" | "venue" | "date" | "seat";

/** An import that filled in the form, for the line that says so. */
export type ImportedFrom = "Ticketmaster" | "your PDF ticket" | "Gmail";

/** How long a chat-filled field stays highlighted. */
const FILLED_HIGHLIGHT_MS = 2000;
const GEOCODE_WAIT_MS = 3000;

/**
 * A client-generated UUID for a new show. `shows.create` accepts an optional
 * `id` and treats a repeat of the same id as the existing row, so a
 * double-tapped Save (or a retried request) resolves to one show instead of
 * creating duplicates. Falls back to a v4 generator on the rare runtime
 * without `crypto.randomUUID`.
 */
function makeClientShowId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Owns every piece of state the Add page renders — kind / tickets /
 * headliner / venue / lineup / setlists / media staging — plus the
 * derived flags (`canSave`, `canStageMedia`,
 * et al.) and the form-side handlers (`handleFormSave`,
 * `handleSelectTmResult`, `handleSelectPlace`, et al.) that the page
 * wires into its inputs.
 *
 * Chat-mode and the per-show Gmail scan are extracted into their own
 * components and consume the underlying tRPC mutations from this hook
 * via the returned `parseChat`, `createShow`, and `scanGmailForShow`
 * mutations. The legacy-shape edit prefill is delegated to
 * `useEditShowPrefill`; the festival lineup extraction picker lives
 * in `useFestivalLineup` and is composed in here so chat-mode can
 * share the same `openFestivalPicker` callback.
 */
export function useAddShowForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const editId = searchParams.get("editId");
  const isEditMode = !!editId;
  // Leaving for Ticket emails or a saved show and pressing Back keeps what was typed.
  const draft = useKeptDraft(isEditMode);

  // Form state. Past vs upcoming comes from the date alone; for an
  // upcoming date the only open question is whether the user has
  // tickets: no until they say so, or until an import brings one.
  const [hasTickets, setHasTickets] = useState(() => draft.get("hasTickets", false));
  // Fields the chat just filled, for a short highlight in the form.
  const [recentlyFilled, setRecentlyFilled] = useState<ReadonlySet<ChatFilledField>>(new Set());
  const filledTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [kind, setKind] = useState<ShowKind | null>(() => draft.get("kind", null));
  const [headlinerName, setHeadlinerName] = useState(() => draft.get("headlinerName", ""));
  const [headliner, setHeadliner] = useState<HeadlinerData>(() => draft.get("headliner", { name: "" }));
  const [venue, setVenue] = useState<VenueData>(() => draft.get("venue", { name: "", city: "" }));
  const [venueQuery, setVenueQuery] = useState(() => draft.get("venueQuery", ""));
  // What the venue search box is searching for: the text the user typed
  // (or the chat filled in), "" once a venue is picked. Kept apart from
  // `venueQuery` because imports and prefills set the visible text
  // without wanting a search.
  const [venueSearchText, setVenueSearchText] = useState(() => draft.get("venueSearchText", ""));
  // True once the venue came from a pick (a Showbook venue or a Places
  // suggestion) rather than typed text.
  const [venuePicked, setVenuePicked] = useState(() => draft.get("venuePicked", false));
  // The user chose to keep the typed name: ask for its city.
  const [venueByHand, setVenueByHand] = useState(() => draft.get("venueByHand", false));
  // A daily limit hit by the details call for a picked suggestion.
  const [venuePickLimit, setVenuePickLimit] = useState<DailyLimitInfo | null>(null);
  const [date, setDate] = useState(() => draft.get("date", ""));
  const [endDate, setEndDate] = useState(() => draft.get("endDate", ""));
  /** HH:MM at the venue, as typed or read from a ticket. */
  const [localTime, setLocalTime] = useState(() => draft.get("localTime", ""));
  // "Choose the performance later": a show or a run saved without a date.
  const [dateLater, setDateLater] = useState(() => draft.get("dateLater", false));
  const [tmEnriched, setTmEnriched] = useState(() => draft.get("tmEnriched", false));
  const [selectedTmEvent, setSelectedTmEvent] = useState<TMResult | null>(() => draft.get("selectedTmEvent", null));
  const [importOpen, setImportOpen] = useState(() => draft.restored && atAddPlace("import"));
  // Where the form's contents came from, once an import has filled it in.
  const [importedFrom, setImportedFrom] = useState<ImportedFrom | null>(() => draft.get("importedFrom", null));
  const [importUrlOpen, setImportUrlOpen] = useState(() => draft.get("importUrlOpen", false));
  const [importUrlValue, setImportUrlValue] = useState(() => draft.get("importUrlValue", ""));
  const [pdfImporting, setPdfImporting] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfLimit, setPdfLimit] = useState<DailyLimitInfo | null>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  // Kind-specific enrichment
  // setlistsByPerformer: keyed by performer name (headliner or support).
  // Stores the section-shaped PerformerSetlist so an encore returned from
  // setlist.fm survives a round-trip through the form.
  const [setlistsByPerformer, setSetlistsByPerformer] = useState<Record<string, PerformerSetlist>>(() => draft.get("setlistsByPerformer", {}));
  const [tourName, setTourName] = useState(() => draft.get("tourName", ""));
  const [performers, setPerformers] = useState<PerformerData[]>(() => draft.get("performers", []));
  const [castMembers, setCastMembers] = useState<CastMember[]>(() => draft.get("castMembers", []));
  const [openerName, setOpenerName] = useState(() => draft.get("openerName", ""));
  const [productionName, setProductionName] = useState(() => draft.get("productionName", ""));
  const [notes, setNotes] = useState(() => draft.get("notes", ""));

  // Personal data
  const [seat, setSeat] = useState(() => draft.get("seat", ""));
  const [pricePaid, setPricePaid] = useState(() => draft.get("pricePaid", ""));
  const [ticketCount, setTicketCount] = useState(() => draft.get("ticketCount", "1"));

  // Performer search
  const [performerSearchInput, setPerformerSearchInput] = useState(() => draft.get("performerSearchInput", ""));
  const [debouncedPerformerQuery, setDebouncedPerformerQuery] = useState(performerSearchInput);
  const performerSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const utils = trpc.useUtils();

  // Pre-fill from query params (e.g. navigating from Map page)
  useEffect(() => {
    // Legacy ?timeframe= deep links: only the tickets answer survives;
    // past vs upcoming is decided by the date.
    if (draft.restored) return;
    const tf = searchParams.get("timeframe");
    if (tf === "watching") setHasTickets(false);
    else if (tf === "upcoming") setHasTickets(true);
    const venueName = searchParams.get("venueName");
    const venueCity = searchParams.get("venueCity");
    if (venueName) {
      setVenue((v) => ({
        ...v,
        name: venueName,
        city: venueCity ?? v.city,
      }));
      setVenueQuery(venueName);
    }
  }, [draft, searchParams]);

  // TM search
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  // The same for a play's title, which is what Ticketmaster lists it under.
  const titleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [debouncedTitle, setDebouncedTitle] = useState("");
  const tmQuery = kind === "theatre" ? debouncedTitle : debouncedQuery;

  // Ticketmaster event search powers the headliner picker for concerts /
  // theatre / comedy (it auto-fills venue + date from the picked event).
  // Festivals are built up by name + lineup, so picking a one-off TM event
  // is the wrong abstraction — we use the artist search below instead.
  // Once Ticketmaster lookups hit their daily limit, stop asking until the
  // reset: the notice stays up while the user types the headliner by hand.
  const { limit: tmSearchLimit, report: reportTmLimit } = useStickyDailyLimit();
  const tmSearch = trpc.enrichment.searchTM.useQuery(
    { headliner: tmQuery },
    {
      enabled:
        tmQuery.length >= 2 && kind !== "festival" && tmSearchLimit === null,
    },
  );
  const tmSearchError = tmSearch.error;
  useEffect(() => {
    reportTmLimit(tmSearchError);
  }, [tmSearchError, reportTmLimit]);

  // Artist (TM attraction) search — returns artists, not events. Used for the
  // festival headliner and a play's lead, and the "+ search artists" lineup add
  // input, so those flows never surface ticketmaster events.
  const leadSearch = trpc.performers.searchExternal.useQuery(
    { query: debouncedQuery, kind: kind === "theatre" ? kind : undefined },
    { enabled: debouncedQuery.length >= 2 && (kind === "festival" || kind === "theatre") },
  );
  // The lineup add input. For theatre the kind routes searchExternal to
  // Wikidata (cast members have no Ticketmaster page); every other kind
  // keeps the TM attraction search.
  const performerArtistSearch = trpc.performers.searchExternal.useQuery(
    { query: debouncedPerformerQuery, kind: kind ?? undefined },
    { enabled: debouncedPerformerQuery.length >= 2 },
  );

  const fetchTMEvent = trpc.enrichment.fetchTMEventByUrl.useMutation({ meta: { inlineError: true } });
  const fetchLinkedEvent = trpc.enrichment.fetchTMEventByUrl.useMutation({
    // The import list says why, or a toast once it was left.
    meta: { errorToast: false },
  });

  // Venue search: Google Places (debounced, one session token per typing
  // session) plus the venues Showbook already has. The second keeps
  // working when Places is at its daily limit, and picking one costs no
  // Places call at all.
  const venueSearch = usePlaceSearch(venueSearchText, {
    types: "venue",
    enabled: !tmEnriched,
  });
  // The text the dropdown is showing results for; "" hides it.
  const debouncedVenueQuery =
    venueSearchText.length >= 2 ? venueSearch.debouncedQuery : "";
  const localVenueSearch = trpc.venues.search.useQuery(
    { query: debouncedVenueQuery },
    { enabled: debouncedVenueQuery.length >= 2 && !tmEnriched },
  );
  const venueLimit = venueSearch.dailyLimit ?? venuePickLimit;
  // Places can't answer (daily limit, or an outage): the user types the
  // venue and its city by hand instead.
  const venueSearchUnavailable = venueLimit !== null || venueSearch.isSearchError;

  // Auto-fetch headliner setlist for past concerts (skip out-of-range dates like 1800-01-01).
  const isPastConcert =
    kind === "concert" && validateShowDate(date) === null && classifyShowDate(date) === "past";

  // Media staging opens on the day of the show (see
  // hasShowDayArrived), so photos taken at the venue can be attached the same
  // night. Uses the run's first day so a multi-night run opens with night
  // one. Mirrors the server gate in media.createUploadIntent.
  const canStageMedia = useMemo(() => {
    const startDay = date || endDate;
    return Boolean(startDay && hasShowDayArrived(startDay));
  }, [date, endDate]);

  const setlistQuery = trpc.enrichment.fetchSetlist.useQuery(
    { performerName: headliner.name, date },
    {
      enabled:
        !!isPastConcert && headliner.name.length > 0 && date.length > 0,
    },
  );
  // Track which performers have a pending setlist fetch
  const [fetchingSetlistFor, setFetchingSetlistFor] = useState<Record<string, boolean>>({});

  // Mutations
  // The AI features show a daily-limit refusal inline (DailyLimitNotice),
  // so the global toast for it is off; their other errors still toast.
  // Asked before each of these sends anything (packages/api/src/ai-consent.ts).
  const { ask: askAi, modal: aiConsentModal } = useConsent("ai");
  const parseChat = trpc.enrichment.parseChat.useMutation({
    meta: { dailyLimitToast: false },
  });
  const extractCast = trpc.enrichment.extractCast.useMutation({
    meta: { dailyLimitToast: false },
  });
  const extractFromPdf = trpc.enrichment.extractFromPdf.useMutation({
    // The import list says why, or a toast once it was left.
    meta: { errorToast: false, dailyLimitToast: false },
  });
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  // Undo for create reuses the same delete mutation. Silenced so the
  // "Show removed" toast isn't shadowed by the generic "Show deleted"
  // surface that ShowDetailTabsView and the context menu use.
  const undoDelete = trpc.shows.delete.useMutation({
    meta: { errorToast: false },
  });
  // `draft.showId` is one id for the show being created, so a double-submit maps
  // to one show (see makeClientShowId). Reset after a successful create so a
  // subsequent add on the same mounted form gets a fresh id. `draft.sent` has
  // every version that was sent: the server may have saved any of them, so a
  // later Save has to land whatever was typed since.
  // From the press of Save, which looks the venue up before it sends anything.
  const submittingRef = useRef(draft.saving !== null);
  const [submitting, setSubmitting] = useState(draft.saving !== null);
  // A save that failed after this form was left and come back to.
  const [earlierError, setEarlierError] = useState(draft.saving ? null : draft.saveError);
  useEffect(() => {
    // Come back to while it is being saved: wait for that, don't send it twice.
    void draft.saving?.then(() => {
      submittingRef.current = false;
      setSubmitting(false);
      setEarlierError(draft.saveError);
    });
  }, [draft]);
  // Lookups still running when the page is left: their answers go nowhere, so
  // each is made again after coming back.
  const unansweredRef = useRef(new Set<() => void>());
  const leftRef = useRef(false);
  useEffect(() => {
    const unanswered = unansweredRef.current;
    leftRef.current = false;
    return () => {
      leftRef.current = true;
      for (const askAgain of unanswered) askAgain();
      unanswered.clear();
    };
  }, []);

  const createShow = trpc.shows.create.useMutation({
    meta: { inlineError: true },
    onSuccess: () => {
      utils.shows.invalidate();
      invalidateSidebarCounts();
    },
  });
  const confirmAdded = useCallback((data: Parameters<typeof deriveFollowSuggestions>[0] & { id: string }) => {
    // Follow seeding: the user just told us which artist and venue
    // they care about — offer the follow right in the save
    // confirmation. Already-followed entities are filtered against
    // whatever follow lists are in the query cache; when the cache
    // is cold we still offer (both mutations are idempotent).
    const suggestions = deriveFollowSuggestions(data, {
      followedPerformerIds: utils.performers.followed
        .getData()
        ?.map((p) => p.id),
      followedVenueIds: utils.venues.followed.getData()?.map((v) => v.id),
    });
    showShowAddedToast({
      performer: suggestions.performer,
      venue: suggestions.venue,
      handlers: {
        onUndo: async () => {
          try {
            await undoDelete.mutateAsync({ showId: data.id });
            utils.shows.invalidate();
            invalidateSidebarCounts();
            toast.success("Show removed");
            router.push("/home");
          } catch {
            toast.error("Couldn't undo — try again");
          }
        },
        onFollowPerformer: async (performerId) => {
          const followed = await followOrChoose((replacing) => utils.client.performers.follow.mutate({ performerId, replacing }));
          void utils.performers.followed.invalidate();
          return followed;
        },
        onFollowVenue: async (venueId) => {
          const followed = await followOrChoose((replacing) => utils.client.venues.follow.mutate({ venueId, replacing }));
          void utils.venues.followed.invalidate();
          return followed;
        },
      },
    });
  }, [invalidateSidebarCounts, router, undoDelete, utils]);
  const updateShow = trpc.shows.update.useMutation({
    meta: { inlineError: true },
    onSuccess: () => {
      utils.shows.invalidate();
      invalidateSidebarCounts();
    },
  });
  const createUploadIntent = trpc.media.createUploadIntent.useMutation();
  const completeUpload = trpc.media.completeUpload.useMutation();

  // Staged media uploads (processed after show is created)
  const media = useMediaStaging({ canStageMedia, draft });

  // Fetch existing show for edit mode
  const editQuery = trpc.shows.detail.useQuery(
    { showId: editId! },
    { enabled: isEditMode },
  );
  // What the form started from. The show can move while it is open.
  const [opened, setOpened] = useState<{ date: string | null; venueId: string }>();
  useEffect(() => {
    const show = editQuery.data;
    if (show) setOpened((first) => first ?? { date: show.date, venueId: show.venueId });
  }, [editQuery.data]);

  useEditShowPrefill({
    data: editQuery.data,
    setKind, setDate, setEndDate, setSeat, setPricePaid, setTicketCount, setTourName,
    setSetlistsByPerformer, setProductionName, setNotes,
    setHeadlinerName, setHeadliner, setVenue, setVenueQuery,
    setPerformers, setCastMembers,
  });

  // Gmail
  const scanGmailForShow = trpc.enrichment.scanGmailForShow.useMutation({
    meta: { dailyLimitToast: false },
  });

  // ── Handlers ─────────────────────────────────────────────

  /**
   * A play or a festival goes by its title and the rest by the artist, so what
   * was typed as one becomes the other when the kind changes between them.
   * Left behind, it would be saved from a field that isn't on screen.
   */
  const changeKind = useCallback(
    (next: ShowKind) => {
      const titled = (k: ShowKind | null) => k === "theatre" || k === "festival";
      if (titled(next) && !titled(kind) && headlinerName) {
        setProductionName(headlinerName);
        setHeadlinerName("");
        setHeadliner({ name: "" });
        setDebouncedQuery("");
      } else if (!titled(next) && titled(kind) && productionName) {
        setHeadlinerName(productionName);
        setHeadliner({ name: productionName });
        setProductionName("");
        setDebouncedTitle("");
      }
      setKind(next);
    },
    [kind, headlinerName, productionName],
  );

  const handleHeadlinerInput = useCallback(
    (value: string) => {
      setHeadlinerName(value);
      // A new name is a new artist: drop the picked one's IDs and photo, or
      // the save would match the old artist by them.
      setHeadliner({ name: value });
      // A play is found by its title, so its lead says nothing about the event.
      if (kind !== "theatre") {
        setSelectedTmEvent(null);
        setTmEnriched(false);
      }

      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      if (value.length >= 2) {
        searchTimerRef.current = setTimeout(() => {
          setDebouncedQuery(value);
        }, 500);
      } else {
        setDebouncedQuery("");
      }
    },
    [kind],
  );

  const handleProductionInput = useCallback((value: string) => {
    setProductionName(value);
    setSelectedTmEvent(null);
    setTmEnriched(false);
    if (titleTimerRef.current) clearTimeout(titleTimerRef.current);
    if (value.length >= 2) {
      titleTimerRef.current = setTimeout(() => setDebouncedTitle(value), 500);
    } else {
      setDebouncedTitle("");
    }
  }, []);

  /** Keep the title as typed and put the suggestions away. */
  const clearTitleSearch = useCallback(() => {
    if (titleTimerRef.current) clearTimeout(titleTimerRef.current);
    setDebouncedTitle("");
  }, []);

  const handleDateChange = useCallback((value: string) => {
    setDate(value);
  }, []);

  const handleSelectTmResult = useCallback(
    (result: TMResult, options?: { replaceTitle?: boolean }) => {
      setSelectedTmEvent(result);
      setTmEnriched(true);
      setVenue({
        name: result.venueName ?? "",
        city: result.venueCity ?? "",
        stateRegion: result.venueState ?? undefined,
        country: result.venueCountry ?? undefined,
        tmVenueId: result.venueTmId ?? undefined,
        lat: result.venueLat ?? undefined,
        lng: result.venueLng ?? undefined,
      });
      // Shown once the headliner is retyped, when the venue stays filled in
      // but is no longer locked to the ticket.
      setVenueQuery(result.venueName ?? "");
      setVenueSearchText("");
      setDate(result.date);
      // Ticketmaster's start isn't in the result, and one typed before was for
      // whatever was in the form then.
      setLocalTime("");

      const mappedKind = result.kind?.toLowerCase();
      const resultKind: ShowKind | null =
        mappedKind === "concert" ||
        mappedKind === "theatre" ||
        mappedKind === "comedy" ||
        mappedKind === "festival"
          ? mappedKind
          : null;
      if (resultKind) setKind(resultKind);

      // Theatre + festival are identified by a production / festival
      // name on the show row, not a headliner performer. For a festival
      // the event's attractions are the lineup; theatre cast comes from
      // a playbill later, so no performers are pre-filled.
      if (resultKind === "theatre" || resultKind === "festival") {
        setProductionName((prev) => (options?.replaceTitle ? result.name : prev || result.name));
        setHeadlinerName("");
        setHeadliner({ name: "" });
        setPerformers(
          resultKind === "festival"
            ? result.performers.map((p, i) => ({
                name: p.name,
                role: "support" as const,
                sortOrder: i + 1,
                tmAttractionId: p.tmAttractionId,
                imageUrl: p.imageUrl ?? undefined,
              }))
            : [],
        );
        return;
      }

      // Concert / comedy: first attraction is the headliner, the rest
      // are support acts.
      setHeadlinerName(result.performers[0]?.name ?? result.name);
      setHeadliner({
        name: result.performers[0]?.name ?? result.name,
        tmAttractionId: result.performers[0]?.tmAttractionId,
        imageUrl: result.performers[0]?.imageUrl ?? undefined,
      });
      if (result.performers.length > 1) {
        setPerformers(
          result.performers.slice(1).map((p, i) => ({
            name: p.name,
            role: "support" as const,
            sortOrder: i + 1,
            tmAttractionId: p.tmAttractionId,
            imageUrl: p.imageUrl ?? undefined,
          })),
        );
      }
    },
    [],
  );

  // Chat's "did you mean one of these?" hands a picked Ticketmaster
  // event straight into the form beside it: reuse the same prefill the
  // form's own TM picker uses and carry over the seat the user mentioned.
  const handleChatTmEventSelected = useCallback(
    (result: TMResult, seatHint: string | null) => {
      handleSelectTmResult(result);
      if (seatHint) {
        setSeat(seatHint);
        setHasTickets(true);
      }
    },
    [handleSelectTmResult],
  );

  // Imperative Ticketmaster event search for chat mode — the chat
  // component runs it after the LLM parse to offer event matches.
  const searchTMEvents = useCallback(
    (args: { headliner: string; startDate?: string; endDate?: string }) =>
      utils.enrichment.searchTM.fetch(args),
    [utils],
  );

  // Prefill from a Ticketmaster event id — the deep link the global
  // search "Future shows" section uses. Re-fetch the full event so the
  // headliner, lineup, venue, and date all land on the form. Runs once;
  // skipped in edit mode (an editId prefill takes precedence).
  const tmEventId = searchParams.get("tmEventId");
  const tmPrefillRef = useRef(draft.ref("tmPrefillRef", false));
  useEffect(() => {
    if (!tmEventId || isEditMode || tmPrefillRef.current) return;
    tmPrefillRef.current = true;
    const askAgain = () => {
      tmPrefillRef.current = false;
    };
    unansweredRef.current.add(askAgain);
    fetchTMEvent
      .mutateAsync({ url: tmEventId })
      .then((result) => handleSelectTmResult(result))
      .catch((err: unknown) => {
        // A daily-limit refusal already has its own toast (lib/trpc.tsx).
        if (getDailyLimit(err)) return;
        toast.error("Couldn't load that event from Ticketmaster");
      })
      .finally(() => unansweredRef.current.delete(askAgain));
  }, [tmEventId, isEditMode, fetchTMEvent, handleSelectTmResult]);

  /** An import landed in the form: close the list and say what filled it. */
  const finishImport = useCallback((from: ImportedFrom) => {
    setImportedFrom(from);
    setImportOpen(false);
    // A receipt is a ticket; a Ticketmaster page is only the show.
    if (from !== "Ticketmaster") setHasTickets(true);
  }, []);

  /** Counts the times the list was left, so that a slow answer knows it is late. */
  const importsLeft = useRef(0);
  // Opening another page leaves the list too.
  useEffect(() => () => { importsLeft.current++; }, []);
  /** Open or close the import list. The draft is never touched. */
  const showImport = useCallback((open: boolean) => {
    setImportOpen(open);
    // Left: an event that arrives now would replace what is typed since.
    if (!open) importsLeft.current++;
    if (open) setImportedFrom(null);
  }, []);

  /** The same for the link, whose field can be closed while the list stays. */
  const linksLeft = useRef(0);
  const showImportUrl = useCallback((open: boolean) => {
    setImportUrlOpen(open);
    if (!open) linksLeft.current++;
  }, []);

  const handleImportFromUrl = useCallback(async () => {
    if (!importUrlValue.trim()) return;
    const sent = importsLeft.current + linksLeft.current;
    const isLate = () => importsLeft.current + linksLeft.current !== sent;
    try {
      const result = await fetchLinkedEvent.mutateAsync({ url: importUrlValue.trim() });
      if (isLate()) {
        toast("Your Ticketmaster link wasn't used, because you closed it while it loaded.");
        return;
      }
      handleSelectTmResult(result);
      setImportUrlOpen(false);
      setImportUrlValue("");
      finishImport("Ticketmaster");
    } catch (err) {
      if (!isLate()) return;
      // Said here, so the list doesn't say it again when it is opened next.
      fetchLinkedEvent.reset();
      const reason = getDailyLimit(err) && err instanceof Error ? err.message : linkProblem(err);
      toast.error(`Your Ticketmaster link wasn't used. ${reason}`);
    }
  }, [importUrlValue, fetchLinkedEvent, handleSelectTmResult, finishImport]);

  /** A ticket read by AI, from a PDF or an email. */
  const fillFromTicket = useCallback((result: GmailResult) => {
    if (result.headliner) {
      setHeadlinerName(result.headliner);
      setHeadliner({ name: result.headliner });
    }
    if (result.venue_name) {
      setVenue((prev) => ({
        ...prev,
        name: result.venue_name ?? prev.name,
        city: result.venue_city ?? prev.city,
        stateRegion: result.venue_state ?? prev.stateRegion,
      }));
      setVenueQuery(result.venue_name);
    }
    if (result.date) setDate(result.date);
    if (result.seat) setSeat(result.seat);
    const price = cleanImportedPrice(result.price);
    if (price) setPricePaid(price);
    if (result.ticket_count) setTicketCount(String(result.ticket_count));
    if (result.production_name) setProductionName(result.production_name);
    if (result.kind_hint) setKind(result.kind_hint);
    // The time typed for another night isn't this ticket's.
    const time = result.time?.match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0];
    setLocalTime((prev) => time ?? (result.date && result.date !== date ? "" : prev));
  }, [date]);

  const handlePdfImport = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!(await askAi())) {
      if (pdfInputRef.current) pdfInputRef.current.value = "";
      return;
    }
    const sent = importsLeft.current;
    setPdfImporting(true);
    setPdfError(null);
    setPdfLimit(null);

    try {
      const reader = new FileReader();
      const fileBase64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const dataUrl = reader.result as string;
          resolve(dataUrl.split(",")[1]!);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const result = await extractFromPdf.mutateAsync({ fileBase64 });

      if (importsLeft.current !== sent) {
        toast("Your PDF ticket wasn't used, because you left Import tickets.");
        return;
      }
      fillFromTicket(result);
      finishImport("your PDF ticket");
    } catch (err) {
      const limit = getDailyLimit(err);
      const reason = err instanceof Error ? err.message : "Failed to extract from PDF";
      if (importsLeft.current !== sent) toast.error(`Your PDF ticket wasn't read. ${reason}`);
      else if (limit) setPdfLimit(limit);
      else setPdfError(reason);
    } finally {
      setPdfImporting(false);
      if (pdfInputRef.current) pdfInputRef.current.value = "";
    }
  }, [askAi, extractFromPdf, fillFromTicket, finishImport]);

  // ── Festival poster / schedule upload ─────────────────────────
  const [festivalModalOpen, setFestivalModalOpen] = useState(false);
  const festivalFileInputRef = useRef<HTMLInputElement>(null);

  const handleFestivalSubmit = useCallback(
    async (artists: SelectedFestivalArtist[], meta: FestivalLineupMeta) => {
      // Write back to form state so the user lands on the structured
      // form with festival name, date(s), venue hint, and lineup
      // pre-populated — they can edit the name and venue before the
      // actual save click. Chat mode flips to Form so the user sees
      // what's about to be created.
      if (kind !== "festival") setKind("festival");
      if (meta.festivalName) {
        setProductionName((prev) => prev || meta.festivalName!);
      }
      if (meta.startDate) {
        setDate((prev) => prev || meta.startDate!);
      }
      if (meta.endDate) {
        setEndDate((prev) => prev || meta.endDate!);
      }
      if (meta.venueHint) {
        setVenue((prev) =>
          prev.name
            ? prev
            : { ...prev, name: meta.venueHint!, city: prev.city || "" },
        );
        setVenueQuery((prev) => prev || meta.venueHint!);
      }
      setPerformers(
        artists.map((a) => ({
          name: a.name,
          role: a.role,
          sortOrder: a.sortOrder,
          tmAttractionId: a.tmAttractionId,
          imageUrl: a.imageUrl,
          musicbrainzId: a.musicbrainzId,
        })),
      );
      setFestivalModalOpen(false);
    },
    [kind],
  );

  const festivalFlow = useFestivalLineup({ onSubmit: handleFestivalSubmit });

  const openFestivalPicker = useCallback(
    async (file: File) => {
      setFestivalModalOpen(true);
      await festivalFlow.extractFromFile(file);
    },
    [festivalFlow],
  );

  const handleFestivalFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // Reset the input so the same filename can be re-selected later.
      e.target.value = "";
      if (!file || !(await askAi())) return;
      await openFestivalPicker(file);
    },
    [askAi, openFestivalPicker],
  );

  const handlePlaybillUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // Reset the input so the same photo can be picked again after a no.
      e.target.value = "";
      if (!file || !(await askAi())) return;

      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = (reader.result as string).split(",")[1];
        if (!base64) return;
        try {
          const result = await extractCast.mutateAsync({ imageBase64: base64 });
          setCastMembers(result.cast);
          setPerformers(
            result.cast.map((c: CastMember, i: number) => ({
              name: c.actor,
              role: "cast" as const,
              characterName: c.role,
              sortOrder: i + 1,
            })),
          );
        } catch {
          // Extraction failed silently; user can add manually
        }
      };
      reader.readAsDataURL(file);
    },
    [askAi, extractCast],
  );

  const handleSelectGmailResult = useCallback(
    (result: GmailResult) => {
      fillFromTicket(result);
      finishImport("Gmail");
    },
    [fillFromTicket, finishImport],
  );

  // Auto-fill headliner setlist + capture the resolved MusicBrainz ID when
  // the query resolves. The MBID lands on the headliner row even if
  // setlist.fm has no setlist for this date (in which case `data.setlist`
  // is null) — without this, the Add flow loses every MBID for shows
  // setlist.fm couldn't find a setlist for.
  //
  // Only fills what is empty or was filled here before: when editing, the
  // setlist and tour in the form may be the user's own corrections.
  const autoSetlistsRef = useRef<Record<string, PerformerSetlist>>(draft.ref("autoSetlistsRef", {}));
  const autoTourNameRef = useRef<string | null>(draft.ref("autoTourNameRef", null));
  const fillAutoSetlist = useCallback((name: string, fetched: PerformerSetlist) => {
    const previousAuto = autoSetlistsRef.current[name];
    autoSetlistsRef.current[name] = fetched;
    setSetlistsByPerformer((prev) => mergeAutoSetlist(prev, name, fetched, previousAuto));
  }, []);
  useEffect(() => {
    if (!setlistQuery.data || !headliner.name) return;
    const data = setlistQuery.data;
    if (data.setlist) fillAutoSetlist(headliner.name, data.setlist);
    if (data.tourName) {
      const fetchedTour = data.tourName;
      const previousTour = autoTourNameRef.current;
      autoTourNameRef.current = fetchedTour;
      setTourName((prev) => (!prev || prev === previousTour ? fetchedTour : prev));
    }
    if (data.mbid) {
      setHeadliner((prev) =>
        prev.musicbrainzId === data.mbid
          ? prev
          : { ...prev, musicbrainzId: data.mbid },
      );
    }
  }, [setlistQuery.data, headliner.name, fillAutoSetlist]);

  // Auto-fetch support performer setlists for past concerts.
  // Mirrors the headliner useQuery above but loops over the dynamic
  // performers array. The Set tracks attempted name+date combos so we
  // don't refetch on every render or clobber manual edits.
  const supportSetlistAttemptedRef = useRef<Set<string>>(draft.ref("supportSetlistAttemptedRef", new Set()));
  useEffect(() => {
    if (!isPastConcert || !date) return;
    for (const p of performers) {
      if (p.role !== "support" || !p.name) continue;
      const key = `${p.name} ${date}`;
      if (supportSetlistAttemptedRef.current.has(key)) continue;
      const attempted = supportSetlistAttemptedRef.current;
      attempted.add(key);
      const askAgain = () => attempted.delete(key);
      unansweredRef.current.add(askAgain);
      const performerName = p.name;
      setFetchingSetlistFor((prev) => ({ ...prev, [performerName]: true }));
      utils.enrichment.fetchSetlist
        .fetch({ performerName, date })
        .then((result) => {
          if (!result) return;
          if (result.mbid) {
            // Persist the resolved MBID on the matching support performer
            // even when no setlist was returned. Match on name (the user
            // can't have two support performers with the same name in
            // one show — the form prevents it).
            setPerformers((prev) =>
              prev.map((pp) =>
                pp.name === performerName && !pp.musicbrainzId
                  ? { ...pp, musicbrainzId: result.mbid }
                  : pp,
              ),
            );
          }
          if (result.setlist && setlistTotalSongs(result.setlist) > 0) {
            fillAutoSetlist(performerName, result.setlist);
          }
        })
        .finally(() => {
          unansweredRef.current.delete(askAgain);
          setFetchingSetlistFor((prev) => ({ ...prev, [performerName]: false }));
        });
    }
  }, [performers, date, isPastConcert, utils, fillAutoSetlist]);

  // Any date, typed or imported, ends it.
  const undated = !date && (isEditMode ? opened?.date === null : dateLater);
  // The end date field only shows for a festival with a first day, so one left
  // over from before isn't what the user sees.
  const shownEndDate = kind === "festival" && !undated ? endDate : "";
  const dateError = useMemo(() => validateShowDate(date), [date]);
  const endDateError = useMemo(
    () => (shownEndDate ? validateShowEndDate(date, shownEndDate) : null),
    [date, shownEndDate],
  );
  // Only an upcoming date leaves the tickets question open. With a no, the
  // seat, count and price are hidden, and neither checked nor saved.
  const upcoming =
    classifyShowDate(date && !dateError ? date : "", undefined, endDateError ? "" : shownEndDate) === "upcoming";
  const ticketFieldsShown = !undated && (isEditMode || !upcoming || hasTickets);
  const ticketCountError = useMemo(
    () => (ticketFieldsShown ? validateTicketCount(ticketCount) : null),
    [ticketFieldsShown, ticketCount],
  );
  const pricePaidError = useMemo(
    () => (ticketFieldsShown ? validatePricePaid(pricePaid) : null),
    [ticketFieldsShown, pricePaid],
  );
  const validationErrorCount = [
    dateError,
    endDateError,
    ticketCountError,
    pricePaidError,
  ].filter(Boolean).length;
  const hasValidationErrors = validationErrorCount > 0;

  const chooseDateLater = useCallback((later: boolean) => {
    setDateLater(later);
    if (later) {
      setDate("");
      setEndDate("");
      setLocalTime("");
      setHasTickets(false);
    }
  }, []);

  const handleFormSave = useCallback(async () => {
    const needsHeadliner = kind !== "theatre" && kind !== "festival";
    const needsProductionName = kind === "theatre" || kind === "festival";
    if (!kind || !venue.name || !venue.city || (!date && !undated)) return;
    if (needsHeadliner && !headliner.name) return;
    if (needsProductionName && !productionName) return;
    if (hasValidationErrors) return;

    let allPerformers = lineupToSave({
      kind,
      headliner,
      performers,
      titles: [productionName, editQuery.data?.productionName],
    });

    if (kind === "comedy" && openerName.trim()) {
      allPerformers = [
        ...allPerformers,
        {
          name: openerName.trim(),
          role: "support" as const,
          sortOrder: allPerformers.length + 1,
        },
      ];
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setEarlierError(null);
    draft.saveError = null;
    let settle = () => {};
    draft.saving = new Promise<void>((resolve) => (settle = resolve));
    try {
      let venueToSave = { ...venue };

      if (venueToSave.lat == null && venueToSave.name && venueToSave.city) {
        try {
          // The server looks it up again when it has to, so a slow answer
          // isn't worth holding the save for.
          const geo = await Promise.race([
            utils.enrichment.geocodeVenue.fetch({
              venueName: venueToSave.name,
              city: venueToSave.city,
            }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), GEOCODE_WAIT_MS)),
          ]);
          if (geo) {
            venueToSave = {
              ...venueToSave,
              lat: geo.lat,
              lng: geo.lng,
              stateRegion: venueToSave.stateRegion ?? geo.stateRegion,
              country: venueToSave.country ?? geo.country,
              googlePlaceId: venueToSave.googlePlaceId ?? geo.googlePlaceId,
              photoUrl: venueToSave.photoUrl ?? geo.photoUrl,
            };
          }
        } catch {
          // Geocoding failed; save without coordinates
        }
      }

      // Attach per-performer setlists to performers; headliner gets its own field
      const headlinerSetlist = headliner.name ? setlistsByPerformer[headliner.name] : undefined;
      const performersWithSetlists = allPerformers.map((p) => ({
        ...p,
        setlist: setlistsByPerformer[p.name] ?? undefined,
      }));

      const payload = {
        kind,
        headliner: headliner.name
          ? { ...headliner, setlist: headlinerSetlist }
          : { name: productionName || "Unknown" },
        venue: venueToSave,
        endDate: shownEndDate || undefined,
        seat: kind !== "festival" && ticketFieldsShown ? seat || undefined : undefined,
        pricePaid: ticketFieldsShown ? pricePaid.trim() || undefined : undefined,
        ticketCount: ticketFieldsShown ? parseValidTicketCount(ticketCount) : undefined,
        tourName: kind === "festival" ? undefined : (tourName || undefined),
        productionName: productionName || undefined,
        notes: notes || undefined,
        performers: performersWithSetlists.length > 0 ? performersWithSetlists : undefined,
        // The tickets answer only means something for an upcoming date.
        hasTickets:
          !isEditMode && upcoming
            ? hasTickets
            : undefined,
        // The server files the show against this day, so "today" means
        // the same thing to the form and to the database.
        clientToday: localIsoDate(),
      };

      let targetShowId: string;
      let targetShowPerformers: Array<{ performer?: { id?: string; name?: string } | null } | null | undefined>;
      if (isEditMode && editId) {
        const updated = await updateShow.mutateAsync({
          showId: editId,
          ...payload,
          date: undated ? null : date,
          opened,
        });
        toast.success("Show updated");
        targetShowId = editId;
        targetShowPerformers = updated?.showPerformers ?? editQuery.data?.showPerformers ?? [];
      } else {
        draft.showId ??= makeClientShowId();
        const sourceRefs =
          localTime && kind !== "festival" && !undated ? { startTime: localTime } : undefined;
        const sending = { ...payload, date: undated ? null : date, sourceRefs, id: draft.showId };
        const sent = JSON.stringify(sending);
        // Same id every time, so this finds the show if it was saved after all
        // and makes it if it wasn't.
        if (!draft.sent.includes(sent)) draft.sent = [...draft.sent, sent].slice(-10);
        const created = await createShow.mutateAsync(sending);
        // An earlier version may be what was saved, and the show may have been
        // edited on another device since. The server writes what changed here.
        const merged =
          created && draft.sent.length > 1
            ? await updateShow.mutateAsync({
                ...sending,
                showId: created.id,
                hasTickets: payload.hasTickets ?? false,
                sent: draft.sent.map((version) => JSON.parse(version) as typeof sending),
              })
            : null;
        draft.sent = [sent];
        if (!created) {
          router.push("/home");
          return;
        }
        targetShowId = created.id;
        targetShowPerformers = (merged ?? created).showPerformers ?? [];
        confirmAdded(created);
        if (merged?.keptNewer.length) toast.info(keptNewerMessage(merged.keptNewer));
      }
      // It exists now. Whatever happens to its photos, Back must not bring it
      // back as one still to add.
      draft.done = true;

      const uploadResult = await media.runUploads({
        targetShowId,
        targetShowPerformers,
        createUploadIntent: (input) => createUploadIntent.mutateAsync(input),
        completeUpload: (input) => completeUpload.mutateAsync(input) as Promise<unknown>,
      });
      if (!uploadResult.ok) {
        // Show is saved; let user see the partial-failure summary before
        // navigating, or hear of it if they have left.
        if (leftRef.current) {
          const count = uploadResult.errors.length;
          toast.error(
            `Your show was saved, but ${count === 1 ? "1 photo or video wasn't" : `${count} photos or videos weren't`}. Add ${count === 1 ? "it" : "them"} here.`,
          );
          router.push(`/shows/${targetShowId}`);
        }
        // Keep the id so a retried save maps to the same show rather than
        // creating a second one.
        return;
      }
      // Fully saved — drop the id so a later add on this mount starts fresh.
      draft.showId = null;
      draft.sent = [];
      router.push(`/shows/${targetShowId}`);
    } catch (err) {
      // Error is surfaced via mutation isError in the UI
      media.setMediaUploadStatus(null);
      draft.saveError = err;
      if (leftRef.current) {
        const what = isEditMode ? "your changes were" : "your show was";
        const back = isEditMode ? "" : " Press Back to try again.";
        toast.error(
          (isSaveUnanswered(err) ? `We couldn't confirm ${what} saved.` : isEditMode ? "Your changes weren't saved." : "Your show wasn't saved.") +
            back,
        );
      }
    } finally {
      draft.saving = null;
      settle();
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [
    kind,
    headliner,
    venue,
    date,
    undated,
    localTime,
    shownEndDate,
    upcoming,
    ticketFieldsShown,
    seat,
    pricePaid,
    ticketCount,
    hasTickets,
    hasValidationErrors,
    tourName,
    productionName,
    notes,
    setlistsByPerformer,
    performers,
    openerName,
    createShow,
    updateShow,
    confirmAdded,
    isEditMode,
    editId,
    editQuery.data,
    utils,
    createUploadIntent,
    completeUpload,
    router,
    media,
    draft,
  ]);

  const handleVenueInput = useCallback((value: string) => {
    setVenueQuery(value);
    // A new name is a new venue: drop the picked venue's city, IDs and
    // coordinates, or the save would match the old venue by its IDs while
    // the form shows the new name. The user picks the venue again.
    setVenue({ name: value, city: "" });
    setVenuePicked(false);
    setVenueByHand(false);
    setVenuePickLimit(null);
    setTmEnriched(false);
    // usePlaceSearch debounces this and runs the search (2+ characters).
    setVenueSearchText(value);
  }, []);

  /** Keep the typed venue name: the search has no match for it. */
  const handleUseTypedVenue = useCallback(() => {
    setVenueByHand(true);
    setVenueSearchText("");
  }, []);

  /** City for a venue typed by hand. */
  const handleVenueCityInput = useCallback((value: string) => {
    setVenue((prev) => ({ ...prev, city: value }));
  }, []);

  const flashFilled = useCallback((fields: ChatFilledField[]) => {
    if (fields.length === 0) return;
    setRecentlyFilled(new Set(fields));
    if (filledTimerRef.current) clearTimeout(filledTimerRef.current);
    filledTimerRef.current = setTimeout(() => setRecentlyFilled(new Set()), FILLED_HIGHLIGHT_MS);
  }, []);

  useEffect(() => () => {
    if (filledTimerRef.current) clearTimeout(filledTimerRef.current);
  }, []);

  /**
   * Chat is a way to fill the form, not a separate save path. A parsed
   * sentence overwrites the fields it mentions and leaves the rest alone;
   * the venue goes through the normal Places search so the user still
   * picks a real venue (with a city) before saving. Returns the fields it
   * filled so the chat can say what changed.
   */
  const applyChatParse = useCallback(
    (result: ChatParsedResult): ChatFilledField[] => {
      const filled: ChatFilledField[] = [];
      const nextKind = result.kind_hint ?? kind;
      if (result.kind_hint) {
        setKind(result.kind_hint);
        filled.push("kind");
      }
      const titled = nextKind === "theatre" || nextKind === "festival";
      if (result.kind_hint && !titled) {
        // A title left over from a theatre or festival draft would
        // otherwise be saved on the concert.
        setProductionName("");
      }
      if (result.headliner) {
        if (titled) handleProductionInput(result.headliner);
        else handleHeadlinerInput(result.headliner);
        filled.push("headliner");
      }
      if (result.venue_hint) {
        handleVenueInput(result.venue_hint);
        filled.push("venue");
      }
      if (result.date_hint && /^\d{4}-\d{2}-\d{2}$/.test(result.date_hint)) {
        setDate(result.date_hint);
        filled.push("date");
      }
      if (result.seat_hint) {
        setSeat(result.seat_hint);
        setHasTickets(true);
        filled.push("seat");
      }
      flashFilled(filled);
      return filled;
    },
    [kind, handleHeadlinerInput, handleProductionInput, handleVenueInput, flashFilled],
  );

  const fetchPlaceDetails = venueSearch.fetchPlaceDetails;
  const handleSelectPlace = useCallback(
    async (place: { placeId: string; displayName: string }) => {
      try {
        // Sends the typing session's token and ends the session.
        const details = await fetchPlaceDetails(place.placeId);
        if (details) {
          // The details call no longer returns a display name; the
          // suggestion the user picked is the name.
          const name = details.name ?? place.displayName;
          setVenue({
            name,
            city: details.city,
            stateRegion: details.stateRegion ?? undefined,
            country: details.country,
            lat: details.latitude,
            lng: details.longitude,
            googlePlaceId: details.googlePlaceId,
            photoUrl: details.photoUrl ?? undefined,
          });
          setVenueQuery(name);
          setVenuePicked(true);
          setVenuePickLimit(null);
          setVenueSearchText("");
        }
      } catch (err) {
        // Place details failed; the user can enter the venue by hand. A
        // daily limit says so next to the field.
        setVenuePickLimit(getDailyLimit(err));
      }
    },
    [fetchPlaceDetails],
  );

  /** Pick a venue Showbook already has: no Places call. */
  const handleSelectLocalVenue = useCallback(
    (v: {
      name: string;
      city: string;
      stateRegion: string | null;
      country: string | null;
      latitude: number | null;
      longitude: number | null;
      ticketmasterVenueId: string | null;
      googlePlaceId: string | null;
      photoUrl: string | null;
    }) => {
      setVenue({
        name: v.name,
        city: v.city,
        stateRegion: v.stateRegion ?? undefined,
        country: v.country ?? undefined,
        tmVenueId: v.ticketmasterVenueId ?? undefined,
        lat: v.latitude ?? undefined,
        lng: v.longitude ?? undefined,
        googlePlaceId: v.googlePlaceId ?? undefined,
        photoUrl: v.photoUrl ?? undefined,
      });
      setVenueQuery(v.name);
      setVenuePicked(true);
      setVenuePickLimit(null);
      setVenueSearchText("");
    },
    [],
  );

  const handlePerformerSearchInput = useCallback((value: string) => {
    setPerformerSearchInput(value);
    if (performerSearchTimerRef.current) clearTimeout(performerSearchTimerRef.current);
    if (value.length >= 2) {
      performerSearchTimerRef.current = setTimeout(() => {
        setDebouncedPerformerQuery(value);
      }, 500);
    } else {
      setDebouncedPerformerQuery("");
    }
  }, []);

  const handleAddPerformer = useCallback(() => {
    if (!performerSearchInput.trim()) return;
    setPerformers((prev) => [
      ...prev,
      {
        name: performerSearchInput.trim(),
        role: kind === "theatre" ? "cast" : "support",
        sortOrder: prev.length + 1,
      },
    ]);
    setPerformerSearchInput("");
    setDebouncedPerformerQuery("");
  }, [performerSearchInput, kind]);

  const handleSelectArtistAsPerformer = useCallback(
    (artist: {
      tmAttractionId?: string | null;
      wikidataQid?: string | null;
      name: string;
      imageUrl: string | null;
      musicbrainzId: string | null;
    }) => {
      setPerformers((prev) => [
        ...prev,
        {
          name: artist.name,
          // Theatre lineups are cast (each with a character name); every
          // other kind adds support acts.
          role: kind === "theatre" ? "cast" : "support",
          sortOrder: prev.length + 1,
          tmAttractionId: artist.tmAttractionId ?? undefined,
          wikidataQid: artist.wikidataQid ?? undefined,
          musicbrainzId: artist.musicbrainzId ?? undefined,
          imageUrl: artist.imageUrl ?? undefined,
        },
      ]);
      setPerformerSearchInput("");
      setDebouncedPerformerQuery("");
    },
    [kind],
  );

  const handleSelectArtistAsHeadliner = useCallback(
    (artist: { tmAttractionId?: string | null; wikidataQid?: string | null; name: string; imageUrl: string | null; musicbrainzId: string | null }) => {
      setHeadlinerName(artist.name);
      setHeadliner({
        name: artist.name,
        tmAttractionId: artist.tmAttractionId ?? undefined,
        musicbrainzId: artist.musicbrainzId ?? undefined,
        wikidataQid: artist.wikidataQid ?? undefined,
        imageUrl: artist.imageUrl ?? undefined,
      });
      if (kind !== "theatre") {
        setSelectedTmEvent(null);
        setTmEnriched(false);
      }
      setDebouncedQuery("");
    },
    [kind],
  );

  const handleRemovePerformer = useCallback((index: number) => {
    setPerformers((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleTogglePerformerRole = useCallback((index: number) => {
    setPerformers((prev) =>
      prev.map((p, i) =>
        i === index
          ? { ...p, role: p.role === "headliner" ? "support" : "headliner" }
          : p,
      ),
    );
  }, []);

  // Theatre cast — the character each actor played (e.g. "Elphaba").
  const handleUpdatePerformerCharacterName = useCallback(
    (index: number, value: string) => {
      setPerformers((prev) =>
        prev.map((p, i) =>
          i === index ? { ...p, characterName: value } : p,
        ),
      );
    },
    [],
  );

  // Drops the headliner-search dropdown without changing what's in the
  // input. Used by the "Use <typed name>" manual-entry button and after
  // a TM-result row is clicked, both of which want to keep the typed
  // text but suppress further suggestions.
  const clearHeadlinerSearch = useCallback(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setDebouncedQuery("");
  }, []);

  // Adopt the typed-but-unmatched headliner name as a free-text entry:
  // drop any TM-enriched venue/date, clear the picker dropdown, and
  // collapse the headliner object back to just `{ name }`.
  const useManualHeadliner = useCallback(() => {
    setHeadliner({
      name: headlinerName,
      tmAttractionId: undefined,
      musicbrainzId: undefined,
      imageUrl: undefined,
    });
    if (kind !== "theatre") {
      setSelectedTmEvent(null);
      setTmEnriched(false);
    }
    clearHeadlinerSearch();
  }, [headlinerName, kind, clearHeadlinerSearch]);

  // Determine if form can save
  const hasValidVenue = venue.name.length > 0 && venue.city.length > 0;
  const hasIdentity = (kind === "theatre" || kind === "festival") ? productionName.length > 0 : headliner.name.length > 0;
  const canSave = kind !== null && hasIdentity && hasValidVenue && (date.length > 0 || undated) && !hasValidationErrors;

  useKeepInDraft(draft, {
    hasTickets, kind, headlinerName, headliner, venue, venueQuery, venuePicked, venueByHand, date,
    endDate, localTime, dateLater, tmEnriched, selectedTmEvent, importedFrom, setlistsByPerformer,
    tourName, performers, castMembers, openerName, productionName, notes, seat, pricePaid,
    ticketCount, tmPrefillRef, autoSetlistsRef, autoTourNameRef,
    supportSetlistAttemptedRef, importUrlOpen, importUrlValue, venueSearchText,
    performerSearchInput,
    stagedMedia: media.stagedMedia,
  });

  return {
    // routing
    router,
    isEditMode, editId,
    editQuery,

    // fields
    hasTickets, setHasTickets,
    recentlyFilled,
    kind, changeKind,
    headlinerName, setHeadlinerName,
    headliner, setHeadliner,
    venue, setVenue,
    venueQuery, setVenueQuery,
    debouncedVenueQuery,
    date, setDate,
    endDate, setEndDate,
    localTime, setLocalTime,
    undated, chooseDateLater, ticketFieldsShown,
    dateError, endDateError, ticketCountError, pricePaidError, validationErrorCount,
    tmEnriched,
    selectedTmEvent,
    importOpen, showImport, importedFrom,
    importUrlOpen, showImportUrl,
    importUrlValue, setImportUrlValue,
    pdfImporting, pdfError, pdfLimit, pdfInputRef,

    setlistsByPerformer, setSetlistsByPerformer,
    tourName, setTourName,
    performers, setPerformers,
    castMembers,
    openerName, setOpenerName,
    productionName, setProductionName,
    notes, setNotes,

    seat, setSeat,
    pricePaid, setPricePaid,
    ticketCount, setTicketCount,

    performerSearchInput,
    debouncedPerformerQuery,
    debouncedQuery, debouncedTitle,

    // queries / mutations
    utils,
    tmSearch, tmSearchLimit, leadSearch, performerArtistSearch,
    fetchLinkedEvent,
    venueSearch, localVenueSearch,
    venueLimit, venueSearchUnavailable, venuePicked, venueByHand,
    setlistQuery,
    createShow, updateShow,
    submitting,
    saveErrorCause: createShow.error ?? updateShow.error ?? earlierError,
    askAi, aiConsentModal,
    extractCast, extractFromPdf,
    parseChat,
    scanGmailForShow,
    createUploadIntent, completeUpload,

    draft,
    // derived
    isPastConcert, canStageMedia,
    fetchingSetlistFor, setFetchingSetlistFor,
    hasValidVenue, hasIdentity, canSave,

    // festival
    festivalFlow,
    festivalModalOpen, setFestivalModalOpen,
    festivalFileInputRef,
    openFestivalPicker,
    handleFestivalFileChange,

    // media
    media,

    // handlers
    handleHeadlinerInput,
    handleProductionInput, clearTitleSearch,
    handleDateChange,
    handleSelectTmResult,
    handleChatTmEventSelected,
    applyChatParse,
    searchTMEvents,
    handleImportFromUrl,
    handlePdfImport,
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
  };
}

export type AddShowForm = ReturnType<typeof useAddShowForm>;

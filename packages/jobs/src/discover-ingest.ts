import { db } from '@showbook/db';
import {
  announcements,
  showAnnouncementLinks,
  userVenueFollows,
  userPerformerFollows,
  userRegions,
  venues,
  performers,
} from '@showbook/db';
import { eq, isNotNull, and, inArray, sql } from 'drizzle-orm';
import {
  searchEvents,
  inferKind,
  selectBestImage,
  extractMusicbrainzId,
  extractFestivalName,
  matchOrCreateVenue,
  matchOrCreatePerformer,
  isPrimaryEventUrl,
  eventTimeZone,
  type TMEvent,
  isTmRateLimited,
  TmDailyShareError,
} from '@showbook/api';
import {
  dedupeTierVariants,
  groupEventsIntoRuns,
  makeRun,
  shouldGroup,
  type EventRun,
  type Kind,
  type NormalizedEvent,
} from './run-grouping';
import { child } from '@showbook/observability';
import { roundRegionCoordinate } from '@showbook/shared';
import { TicketSales } from './collect-ticket-sales';
import { isPackageName, listedNight, MovedDates, nightsOf } from './moved-dates';
import { isWaitingForDate } from './prune-past-announcements';
import { determineOnSaleStatus, parseOnSaleDate } from './on-sale-status';
import {
  filterValidAttractions,
  hasValidKind,
  hasValidVenueCity,
  hasValidVenueName,
  type SkipResult,
} from './tm-event-validation';
import {
  extendExistingRun,
  findExistingRunRow,
  insertNewRunAnnouncement,
} from './run-upsert-strategy';

// Re-exported so existing `@showbook/jobs` importers (incl. the unit
// test suite under packages/jobs/src/__tests__/discover-ingest.test.ts)
// keep working without an import-path change.
export { determineOnSaleStatus, parseOnSaleDate };

const log = child({ component: 'discover-ingest' });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function nowISO(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function futureISO(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function emitSkip(check: SkipResult & { skip: true }): null {
  // Severity is owned by the predicate: `unknown_kind` is deliberate
  // content filtering (info, ~3.9k/week in prod — not a fault signal);
  // the venue-data reasons stay warn.
  log[check.level](
    { event: 'tm.normalize.skipped', reason: check.reason, ...check.fields },
    check.msg,
  );
  return null;
}

/**
 * Dedup strategy: TM sourceEventId dedup uses `existingSourceIds` (a Set of
 * already-ingested TM event IDs loaded from the announcements table before
 * each ingest run). This is the primary key for single-night events and for
 * the nights that make up a run. Google Place ID dedup is handled in
 * venue-matcher.ts when a googlePlaceId is available; TM events don't supply
 * one, so TM venue ID (tmVenueId) is the effective dedup key for venues.
 * Between the two layers, re-running ingest is safe and idempotent.
 */
export async function fetchAllEvents(
  params: Parameters<typeof searchEvents>[0],
  maxEvents = 1000,
  searchFn: typeof searchEvents = searchEvents,
): Promise<TMEvent[]> {
  // TM caps page*size at 1000; use 200 per page for 5 pages max.
  const PAGE_SIZE = 200;
  const first = await searchFn({ ...params, size: PAGE_SIZE, page: 0 });
  const all = [...first.events];

  let page = 1;
  while (all.length < maxEvents && all.length < first.totalElements) {
    // TM hard cap: page * size must be <= 1000 (5 pages of 200).
    if (page * PAGE_SIZE > 1000) break;
    const next = await searchFn({ ...params, size: PAGE_SIZE, page });
    if (next.events.length === 0) break;
    all.push(...next.events);
    page++;
  }

  return all.slice(0, maxEvents);
}

/**
 * Convert a TM event into our normalized shape. Resolves the venue and
 * headliner performer along the way (creating new rows as needed).
 * Returns null when the event is unusable (no venue).
 *
 * `resolvedVenueId` overrides venue resolution: when the caller already knows
 * which venue these events belong to (e.g. Phase 1 / `ingestVenue` queried TM
 * with a specific `venueId`), we trust that and skip `matchOrCreateVenue`.
 * Without this, TM's habit of returning a different `_embedded.venues[0].id`
 * than the search-time venue id (parent vs sub-venue) causes a duplicate
 * venue row to be created and the events land on the wrong venue.
 */
async function normalizeTmEvent(
  event: TMEvent,
  resolvedVenueId?: string,
): Promise<NormalizedEvent | null> {
  const venueNameCheck = hasValidVenueName(event);
  if (venueNameCheck.skip) return emitSkip(venueNameCheck);

  const venueCityCheck = hasValidVenueCity(event);
  if (venueCityCheck.skip) return emitSkip(venueCityCheck);

  const tmVenue = event._embedded!.venues![0]!;

  let venueId: string;
  if (resolvedVenueId) {
    venueId = resolvedVenueId;
  } else {
    const { venue } = await matchOrCreateVenue({
      name: tmVenue.name,
      city: tmVenue.city?.name ?? 'Unknown',
      stateRegion: tmVenue.state?.name,
      country: tmVenue.country?.countryCode,
      tmVenueId: tmVenue.id,
      lat: tmVenue.location?.latitude
        ? parseFloat(tmVenue.location.latitude)
        : undefined,
      lng: tmVenue.location?.longitude
        ? parseFloat(tmVenue.location.longitude)
        : undefined,
      // A user-triggered ingest must not spend that user's Places budget on
      // venues they never searched for; the nightly venue job looks them up.
      deferPlacesForUser: true,
    });
    venueId = venue.id;
  }

  const kind = inferKind(event.classifications, { eventName: event.name });
  const kindCheck = hasValidKind(kind, event);
  if (kindCheck.skip) return emitSkip(kindCheck);

  const { attractions, dropped } = filterValidAttractions(event);
  if (dropped > 0) {
    log.warn(
      {
        event: 'tm.normalize.attraction_dropped',
        reason: 'missing_name',
        tmEventId: event.id,
        dropped,
      },
      'Dropped TM attraction(s) with missing name',
    );
  }

  // For festivals, "headliner" is the festival itself, not the day's top
  // billed act. Real TM data lists a different attraction[0] per day-pass
  // event (Outside Lands Friday → Foo Fighters, Saturday → Tame Impala,
  // etc.), which used to land each day in its own cluster in
  // groupEventsIntoRuns and produced one festival row per day. Pinning
  // headliner to a stable name derived from event.name collapses them
  // back into one run. headlinerPerformerId stays null so the cluster key
  // doesn't fall back to a per-day performer id either; every attraction
  // is preserved on the support list instead.
  const isFestival = kind === 'festival';
  const headlinerAttraction = isFestival ? undefined : attractions[0];
  const headlinerName = isFestival
    ? extractFestivalName(event.name)
    : (headlinerAttraction?.name ?? event.name);

  let headlinerPerformerId: string | null = null;
  if (headlinerAttraction) {
    const imageUrl = selectBestImage(headlinerAttraction.images);
    const { performer } = await matchOrCreatePerformer({
      name: headlinerAttraction.name,
      tmAttractionId: headlinerAttraction.id,
      imageUrl: imageUrl ?? undefined,
      musicbrainzId: extractMusicbrainzId(headlinerAttraction),
    });
    headlinerPerformerId = performer.id;
    // How big an act is, for the daily email to pick the shows worth naming.
    const upcomingEvents = headlinerAttraction.upcomingEvents?._total;
    if (upcomingEvents !== undefined && upcomingEvents !== performer.upcomingEvents) {
      await db.update(performers).set({ upcomingEvents }).where(eq(performers.id, performer.id));
    }
  }

  const supportAttractions = isFestival
    ? attractions
    : attractions.length > 1
      ? attractions.slice(1)
      : [];
  const support = supportAttractions.length > 0
    ? supportAttractions.map((a) => a.name)
    : null;

  // Resolve every support act through matchOrCreatePerformer too, so
  // followed-artist feeds can match on support_performer_ids and the
  // performer's photo/MBID get backfilled from TM the same way the
  // headliner's do. Failures are logged but don't abort the event —
  // we'd rather have an announcement with one missing support id than
  // no announcement at all.
  const supportPerformerIds: string[] = [];
  for (const attr of supportAttractions) {
    try {
      const img = selectBestImage(attr.images);
      const { performer } = await matchOrCreatePerformer({
        name: attr.name,
        tmAttractionId: attr.id,
        imageUrl: img ?? undefined,
        musicbrainzId: extractMusicbrainzId(attr),
      });
      supportPerformerIds.push(performer.id);
    } catch (err) {
      log.warn(
        {
          err,
          event: 'tm.normalize.support_performer_failed',
          name: attr.name,
          tmEventId: event.id,
        },
        'Failed to resolve support performer',
      );
    }
  }

  return {
    sourceEventId: event.id,
    extraSourceEventIds: [],
    date: event.dates.start.localDate,
    localTime: event.dates.start.localTime ?? null,
    city: (tmVenue.city?.name ?? 'unknown').trim().toLowerCase(),
    kind,
    headliner: headlinerName,
    headlinerPerformerId,
    venueId,
    support,
    supportPerformerIds: supportPerformerIds.length > 0 ? supportPerformerIds : null,
    onSaleDate: parseOnSaleDate(event),
    onSaleStatus: determineOnSaleStatus(event),
    source: 'ticketmaster',
    // Drop the resale-marketplace bare /event/<id> URL — it 404s in the
    // browser. Primary-sale events always carry the slug-format URL.
    ticketUrl: isPrimaryEventUrl(event.url) ? event.url : null,
  };
}

/**
 * Insert a single normalized event as an announcement. Used for events that
 * shouldn't be grouped into a run (single-night, comedy, festival, isolated
 * concerts).
 */
async function insertSingleEvent(
  event: NormalizedEvent,
  existingSourceIds: Set<string>,
): Promise<boolean> {
  if (existingSourceIds.has(event.sourceEventId)) return false;
  await db.insert(announcements).values({
    venueId: event.venueId,
    kind: event.kind,
    headliner: event.headliner,
    headlinerPerformerId: event.headlinerPerformerId,
    support: event.support,
    supportPerformerIds: event.supportPerformerIds,
    showDate: event.date,
    runStartDate: event.date,
    runEndDate: event.date,
    performanceDates: [event.date],
    onSaleDate: event.onSaleDate,
    onSaleStatus: event.onSaleStatus,
    source: event.source,
    sourceEventId: event.sourceEventId,
    extraSourceEventIds:
      event.extraSourceEventIds.length > 0 ? event.extraSourceEventIds : null,
    ticketUrl: event.ticketUrl,
  });
  existingSourceIds.add(event.sourceEventId);
  for (const id of event.extraSourceEventIds) existingSourceIds.add(id);
  return true;
}

/**
 * Insert a grouped run, OR extend an existing run row if one with the same
 * (productionName, venueId, kind) already exists. Festival runs may also
 * upgrade an existing concert run for the same production/venue that was
 * created before festival inference was strong enough. Extending merges the
 * new dates into the existing performanceDates and updates run start/end.
 *
 * `changed` is 1 if a row was inserted or extended (i.e., new dates appeared),
 * 0 if nothing changed. `extendedId` is the existing row, if there was one.
 */
async function upsertRun(
  run: EventRun,
  existingSourceIds: Set<string>,
  eventsById: ReadonlyMap<string, TMEvent>,
  movedDates: MovedDates,
): Promise<{ changed: number; extendedId?: string }> {
  // Skip dates that were already ingested as singles (rare, but possible
  // across schema upgrades).
  const newSourceIds = run.sourceEventIds.filter(
    (id) => !existingSourceIds.has(id),
  );
  if (newSourceIds.length === 0) return { changed: 0 };

  const existing = await findExistingRunRow(run);
  if (existing) {
    const unsettled = new Set<string>();
    for (const id of [...run.sourceEventIds, ...run.extraSourceEventIds]) {
      const night = listedNight(eventsById.get(id));
      if (!night) continue;
      movedDates.seen(existing, id, night);
      if (!night.settled) unsettled.add(night.date);
    }
    // A postponed night can carry a placeholder date, which isn't a night.
    const performanceDates = run.performanceDates.filter((d) => !unsettled.has(d));
    const changed = await extendExistingRun(
      existing,
      { ...run, performanceDates },
      newSourceIds,
      existingSourceIds,
    );
    return { changed, extendedId: existing.id };
  }

  await insertNewRunAnnouncement(run, newSourceIds, existingSourceIds);
  return { changed: 1 };
}

/**
 * Finds the nights of runs we already store that no longer make a run on their
 * own: the last ones left, or one moved weeks away. Inserted as single nights,
 * they would be listed twice. A run that stores its nights' ids doesn't need
 * this.
 */
async function nightsOfStoredRuns(
  singles: NormalizedEvent[],
  eventsById: ReadonlyMap<string, TMEvent>,
): Promise<{ rest: NormalizedEvent[]; runs: EventRun[] }> {
  const rest: NormalizedEvent[] = [];
  const runs: EventRun[] = [];
  const acts = new Map<string, NormalizedEvent[]>();
  for (const event of singles) {
    const key = `${event.venueId}::${event.kind}::${event.headliner}`;
    acts.set(key, [...(acts.get(key) ?? []), event]);
  }
  const today = nowISO().slice(0, 10);
  for (const events of acts.values()) {
    const { venueId, headliner, kind } = events[0]!;
    const row = await findExistingRunRow({ venueId, productionName: headliner, kind });
    if (!row || row.sourceEventId) {
      rest.push(...events);
      continue;
    }
    const stored = nightsOf(row);
    // Without a night missing, a rescheduled show is another one by this act.
    const isMissingNight = stored.some((d) => d > today && !events.some((e) => e.date === d));
    const nights = events.filter(
      (e) =>
        stored.includes(e.date) ||
        (isMissingNight && listedNight(eventsById.get(e.sourceEventId))?.rescheduled),
    );
    if (nights.length > 0) {
      const run = makeRun(nights);
      // One festival pass names only its own day's acts, so keep the stored ones.
      runs.push(kind === 'festival' ? { ...run, support: null, supportPerformerIds: null } : run);
    }
    rest.push(...events.filter((e) => !nights.includes(e)));
  }
  return { rest, runs };
}

async function pruneDuplicateFestivalSinglesForRun(
  run: EventRun,
  extendedId: string | undefined,
): Promise<void> {
  if (run.kind !== 'festival') return;

  // Only target true single-night rows. A row whose `performance_dates`
  // already spans multiple days is a run — possibly the very row
  // `upsertRun` just extended. The legacy convention (run rows have
  // `source_event_id = NULL`) wasn't always honoured: rows that started
  // life as singles and later had additional dates merged in by
  // `upsertRun`'s extend path still carry a `source_event_id`, which used
  // to make them eligible for prune and risked wiping the canonical run
  // alongside the duplicate singles.
  await db.execute(
    sql`DELETE FROM announcements a
        WHERE a.source = 'ticketmaster'
          AND a.kind = 'festival'
          AND a.source_event_id IS NOT NULL
          AND a.venue_id = ${run.venueId}
          AND lower(a.headliner) = lower(${run.headliner})
          AND a.show_date >= ${run.runStartDate}
          AND a.show_date <= ${run.runEndDate}
          AND coalesce(array_length(a.performance_dates, 1), 1) = 1
          AND a.id IS DISTINCT FROM ${extendedId ?? null}::uuid
          AND NOT EXISTS (
            SELECT 1
            FROM show_announcement_links sal
            WHERE sal.announcement_id = a.id
          )`,
  );
}

/**
 * Merge duplicate festival rows at the same (venueId, productionName) into
 * one canonical row. Handles the state where `refreshExistingFromTmEvent`
 * healed several singles' `headliner`/`productionName` to the same value
 * after a `kind='unknown'` → `kind='festival'` reclassification, leaving
 * Discover with three "Outside Lands" rows where one belongs (a multi-day
 * run plus two leftover singles for the days that were ingested before
 * inferKind learned the festival's name).
 *
 * Canonical row = the one with the most `performance_dates`, breaking ties
 * by the earliest `discovered_at` so we keep the row a user may already be
 * watching. Duplicates' dates and source IDs are folded into the canonical
 * row's `performance_dates` / `extra_source_event_ids`; the duplicates are
 * then deleted, but only if no `show_announcement_links` row points at them
 * (mirrors the existing `pruneDuplicateFestivalSinglesForRun` guard so we
 * never drop an announcement a user has linked to a watched show).
 */
export async function consolidateFestivalDuplicates(
  venueId: string,
  productionName: string,
): Promise<void> {
  const rows = await db
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.venueId, venueId),
        eq(announcements.kind, 'festival'),
        eq(announcements.productionName, productionName),
      ),
    );

  if (rows.length <= 1) return;

  rows.sort((a, b) => {
    const aDates = (a.performanceDates ?? []).length;
    const bDates = (b.performanceDates ?? []).length;
    if (aDates !== bDates) return bDates - aDates;
    const aDiscovered = a.discoveredAt?.getTime() ?? 0;
    const bDiscovered = b.discoveredAt?.getTime() ?? 0;
    return aDiscovered - bDiscovered;
  });

  const canonical = rows[0]!;
  const duplicates = rows.slice(1);

  const mergedDateSet = new Set<string>(canonical.performanceDates ?? []);
  const mergedExtras = new Set<string>(canonical.extraSourceEventIds ?? []);
  for (const dup of duplicates) {
    for (const d of dup.performanceDates ?? []) mergedDateSet.add(d);
    if (dup.sourceEventId) mergedExtras.add(dup.sourceEventId);
    for (const id of dup.extraSourceEventIds ?? []) mergedExtras.add(id);
  }
  // The canonical row's own sourceEventId shouldn't appear in its own
  // extras (it's still the primary id for that row), so drop it if a
  // duplicate happened to carry it.
  if (canonical.sourceEventId) mergedExtras.delete(canonical.sourceEventId);

  const mergedDates = Array.from(mergedDateSet).sort();
  const mergedExtraIds = Array.from(mergedExtras);

  await db
    .update(announcements)
    .set({
      runStartDate: mergedDates[0]!,
      runEndDate: mergedDates[mergedDates.length - 1]!,
      performanceDates: mergedDates,
      showDate: mergedDates[0]!,
      extraSourceEventIds: mergedExtraIds.length > 0 ? mergedExtraIds : null,
    })
    .where(eq(announcements.id, canonical.id));

  const dupIds = duplicates.map((d) => d.id);
  // Use drizzle's `inArray` for the id list. Interpolating a JS array into
  // a raw sql template (`ANY(${dupIds}::uuid[])`) expands as a parameter
  // tuple `($1, $2, ...)` which Postgres can't cast to uuid[] — same
  // SQLSTATE 42846 footgun that bit `routers/discover.ts`.
  const deleted = await db
    .delete(announcements)
    .where(
      and(
        inArray(announcements.id, dupIds),
        sql`NOT EXISTS (
          SELECT 1
          FROM show_announcement_links sal
          WHERE sal.announcement_id = ${announcements.id}
        )`,
      ),
    )
    .returning({ id: announcements.id });

  log.info(
    {
      event: 'discover.ingest.festival_consolidated',
      venueId,
      productionName,
      canonicalId: canonical.id,
      mergedRows: duplicates.length,
      deletedRows: deleted.length,
      finalDateCount: mergedDates.length,
    },
    'Consolidated duplicate festival rows',
  );
}

type AnnouncementRow = typeof announcements.$inferSelect;

/** Kinds whose scattered single-night rows can be healed into a run. */
const GROUPABLE_SINGLE_KINDS = ['concert', 'theatre', 'comedy'] as const;

/**
 * Fold a cluster of single-night rows for one (venue, headliner, kind) into a
 * single canonical run row. Mirrors `consolidateFestivalDuplicates`' merge +
 * guarded delete: the canonical row absorbs every night's date and source id,
 * the duplicates are deleted unless a user has linked them to a watched show.
 *
 * `linkedSet` is the set of announcement ids referenced by
 * `show_announcement_links` — a linked row is preferred as the survivor and is
 * never deleted (its date already lives in the canonical run's
 * `performance_dates` regardless).
 */
async function mergeSinglesIntoRun(
  cluster: AnnouncementRow[],
  linkedSet: Set<string>,
): Promise<number> {
  const ordered = [...cluster].sort((a, b) => {
    const aLinked = linkedSet.has(a.id) ? 0 : 1;
    const bLinked = linkedSet.has(b.id) ? 0 : 1;
    if (aLinked !== bLinked) return aLinked - bLinked;
    return (a.discoveredAt?.getTime() ?? 0) - (b.discoveredAt?.getTime() ?? 0);
  });
  const canonical = ordered[0]!;
  const duplicates = ordered.slice(1);

  const dateSet = new Set<string>(
    canonical.performanceDates ?? [canonical.showDate],
  );
  const extras = new Set<string>(canonical.extraSourceEventIds ?? []);
  for (const dup of duplicates) {
    for (const d of dup.performanceDates ?? [dup.showDate]) dateSet.add(d);
    if (dup.sourceEventId) extras.add(dup.sourceEventId);
    for (const id of dup.extraSourceEventIds ?? []) extras.add(id);
  }
  if (canonical.sourceEventId) extras.delete(canonical.sourceEventId);

  const dates = Array.from(dateSet).sort();
  const extraIds = Array.from(extras);

  await db
    .update(announcements)
    .set({
      runStartDate: dates[0]!,
      runEndDate: dates[dates.length - 1]!,
      performanceDates: dates,
      showDate: dates[0]!,
      // makeRun pins productionName to the headliner for every run kind. Match
      // that here so a later new night for the same act finds this row via
      // findExistingRunRow (which keys on venue+productionName+kind) and
      // extends it, instead of inserting a parallel duplicate run.
      productionName: canonical.productionName ?? canonical.headliner,
      extraSourceEventIds: extraIds.length > 0 ? extraIds : null,
    })
    .where(eq(announcements.id, canonical.id));

  const deletableIds = duplicates
    .filter((d) => !linkedSet.has(d.id))
    .map((d) => d.id);
  if (deletableIds.length > 0) {
    await db
      .delete(announcements)
      .where(
        and(
          inArray(announcements.id, deletableIds),
          sql`NOT EXISTS (
            SELECT 1
            FROM show_announcement_links sal
            WHERE sal.announcement_id = ${announcements.id}
          )`,
        ),
      );
  }

  log.info(
    {
      event: 'discover.ingest.singles_consolidated',
      venueId: canonical.venueId,
      headliner: canonical.headliner,
      kind: canonical.kind,
      canonicalId: canonical.id,
      mergedRows: duplicates.length,
      deletedRows: deletableIds.length,
      finalDateCount: dates.length,
    },
    'Consolidated single-night rows into a run',
  );

  return 1;
}

/**
 * Heal scattered single-night announcement rows into one multi-date run.
 *
 * Run grouping normally happens at first ingest (`groupEventsIntoRuns`), but a
 * cluster only collapses when its nights arrive in the same pass as *new*
 * events: the dedup short-circuit (`existingSourceIds`) routes already-seen
 * events to the refresh path, which never re-runs `groupEventsIntoRuns`. So
 * nights ingested across separate passes — or comedy rows created before
 * comedy became a groupable kind — stay individual singles indefinitely.
 *
 * This sweep re-applies `shouldGroup` to single-night rows clustered by
 * (venueId, lower(headliner), kind) and folds a qualifying cluster into one
 * canonical run row. Festivals keep their dedicated `consolidateFestivalDuplicates`
 * path and are excluded here.
 *
 * Pass `venueId` to scope the sweep to a single venue (the targeted
 * follow-a-venue ingest); omit it for the nightly table-wide pass. Returns the
 * number of clusters collapsed into runs.
 */
export async function consolidateGroupableSingles(
  opts: { venueId?: string } = {},
): Promise<number> {
  const rows = await db
    .select()
    .from(announcements)
    .where(
      and(
        eq(announcements.source, 'ticketmaster'),
        inArray(announcements.kind, [...GROUPABLE_SINGLE_KINDS]),
        sql`coalesce(array_length(${announcements.performanceDates}, 1), 1) = 1`,
        ...(opts.venueId ? [eq(announcements.venueId, opts.venueId)] : []),
      ),
    );

  // Cluster by venue + case-insensitive headliner + kind.
  const clusters = new Map<string, AnnouncementRow[]>();
  for (const row of rows) {
    const key = `${row.venueId}::${row.headliner.toLowerCase()}::${row.kind}`;
    const bucket = clusters.get(key);
    if (bucket) bucket.push(row);
    else clusters.set(key, [row]);
  }

  // Resolve which candidate rows are linked to a watched show once, up front —
  // a linked row must never be deleted and is preferred as the survivor.
  const candidateIds = rows.map((r) => r.id);
  const linkedSet = new Set<string>();
  if (candidateIds.length > 0) {
    const links = await db
      .select({ announcementId: showAnnouncementLinks.announcementId })
      .from(showAnnouncementLinks)
      .where(inArray(showAnnouncementLinks.announcementId, candidateIds));
    for (const l of links) linkedSet.add(l.announcementId);
  }

  let consolidated = 0;
  for (const cluster of clusters.values()) {
    if (cluster.length < 2) continue;
    const dates = cluster.map((r) => r.showDate);
    if (!shouldGroup(cluster[0]!.kind as Kind, dates)) continue;
    try {
      consolidated += await mergeSinglesIntoRun(cluster, linkedSet);
    } catch (err) {
      log.error(
        {
          err,
          event: 'discover.ingest.consolidate_singles.cluster_failed',
          venueId: cluster[0]!.venueId,
          headliner: cluster[0]!.headliner,
          kind: cluster[0]!.kind,
        },
        'Failed to consolidate single-night cluster into a run',
      );
    }
  }
  return consolidated;
}

/**
 * Refresh mutable fields on an already-ingested TM event. Without this, a
 * show that flips from on_sale → sold_out (or has its sale window/ticket URL
 * change) on Ticketmaster's side would be frozen to whatever status it had
 * at first ingest, because the insert paths short-circuit on known IDs.
 *
 * Also re-infers `kind` (and renormalizes `headliner` for festivals) so rows
 * that were misclassified by an older inference pass can heal on the next
 * ingest. Outside Lands' Aug 2026 rows landed with kind='unknown' because
 * pre-fix inferKind only checked the festival-name list inside the music
 * segment branch; without this, those rows stayed 'unknown' forever even
 * after the inference logic improved.
 *
 * The dates go through `movedDates`, since a show can be moved under the same
 * event id.
 *
 * Only fields derivable from the TMEvent alone are touched — venue/performer
 * resolution is intentionally skipped to avoid extra external calls on every
 * re-ingest of an existing row.
 *
 * Returns the `(venueId, productionName)` of any festival row touched by
 * this refresh so the caller can consolidate duplicates after all events
 * have been processed. Refreshes that don't touch a festival row return
 * null. The healed row IDs aren't enough — two singles healed in the same
 * ingest both need their venue and production name to be consolidated.
 */
async function refreshExistingFromTmEvent(
  event: TMEvent,
  movedDates: MovedDates,
): Promise<{ venueId: string; productionName: string } | null> {
  const onSaleStatus = determineOnSaleStatus(event);
  const onSaleDate = parseOnSaleDate(event);
  // Same resale-URL filter as the normalize path — refresh must not
  // overwrite an existing good URL with the broken bare format.
  const ticketUrl = isPrimaryEventUrl(event.url) ? event.url : null;
  const kind = inferKind(event.classifications, { eventName: event.name });

  // If TM has degraded a previously-classified event back to "unknown" (lost
  // its segment id on a re-ingest), drop the row rather than persisting the
  // noise — mirrors the normalize-side filter that refuses to create unknown
  // rows in the first place.
  if (kind === 'unknown') {
    await db
      .delete(announcements)
      .where(
        and(
          eq(announcements.source, 'ticketmaster'),
          sql`(${announcements.sourceEventId} = ${event.id} OR ${event.id} = ANY(${announcements.extraSourceEventIds}))`,
        ),
      );
    return null;
  }

  const headliner = kind === 'festival' ? extractFestivalName(event.name) : null;

  const updated = await db
    .update(announcements)
    .set({
      onSaleStatus,
      onSaleDate,
      kind,
      // A package doesn't replace the link to the show it belongs to.
      ...(ticketUrl && {
        ticketUrl: isPackageName(event.name)
          ? sql`CASE WHEN cardinality(${announcements.extraSourceEventIds}) > 0 THEN COALESCE(${announcements.ticketUrl}, ${ticketUrl}) ELSE ${ticketUrl} END`
          : ticketUrl,
      }),
      ...(headliner
        ? { headliner, productionName: headliner }
        : {}),
    })
    .where(
      and(
        eq(announcements.source, 'ticketmaster'),
        sql`(${announcements.sourceEventId} = ${event.id} OR ${event.id} = ANY(${announcements.extraSourceEventIds}))`,
      ),
    )
    .returning({
      id: announcements.id,
      venueId: announcements.venueId,
      productionName: announcements.productionName,
      kind: announcements.kind,
      sourceEventId: announcements.sourceEventId,
      extraSourceEventIds: announcements.extraSourceEventIds,
      showDate: announcements.showDate,
      performanceDates: announcements.performanceDates,
    });

  const night = listedNight(event);
  if (night) for (const row of updated) movedDates.seen(row, event.id, night);

  if (kind !== 'festival' || !headliner) return null;
  const row = updated[0];
  if (!row || row.kind !== 'festival' || !row.productionName) return null;
  return { venueId: row.venueId, productionName: row.productionName };
}

/**
 * Gives an event whose answer names no time zone the one we know its venue by:
 * the day a show is over, and with it which sale times are believable, is the
 * venue's.
 */
async function addKnownTimeZones(events: TMEvent[], resolvedVenueId?: string): Promise<void> {
  const without = events.filter((event) => event.dates && !eventTimeZone(event));
  const venueOf = (event: TMEvent) => event._embedded?.venues?.[0]?.id;
  const ids = [...new Set(without.flatMap((event) => venueOf(event) ?? []))];
  if (without.length === 0) return;
  const known = await db
    .select({ id: venues.id, tmId: venues.ticketmasterVenueId, timeZone: venues.timeZone })
    .from(venues)
    .where(and(
      // Ticketmaster has several ids for the rooms of one place.
      resolvedVenueId ? eq(venues.id, resolvedVenueId) : inArray(venues.ticketmasterVenueId, ids),
      isNotNull(venues.timeZone),
    ));
  for (const event of without) {
    event.dates.timezone = known.find((venue) => venue.id === resolvedVenueId || venue.tmId === venueOf(event))?.timeZone ?? undefined;
  }
}

/**
 * Take a flat list of TM events for a single (target, query), normalize and
 * group them, then write the announcements. Returns the number of new
 * announcement rows produced (insert + extend), and adds what each event says
 * about its ticket sales to `sales`, for the caller to store afterwards.
 */
async function ingestTmEvents(
  events: TMEvent[],
  existingSourceIds: Set<string>,
  sales: TicketSales,
  resolvedVenueId?: string,
): Promise<number> {
  await addKnownTimeZones(events, resolvedVenueId);
  sales.read(events);
  const movedDates = new MovedDates(sales.left);
  const normalized: NormalizedEvent[] = [];
  // (venueId, productionName) pairs for every festival row touched by this
  // ingest — written to by both the refresh path and the run/single insert
  // paths so a single consolidation pass at the end can merge any
  // duplicates that surfaced (re-classification of an old kind='unknown'
  // single, or a fresh ingest of a previously-missed pass tier).
  const touchedFestivals = new Map<string, { venueId: string; productionName: string }>();
  const touchFestival = (venueId: string, productionName: string) => {
    const key = `${venueId}::${productionName}`;
    if (!touchedFestivals.has(key)) {
      touchedFestivals.set(key, { venueId, productionName });
    }
  };

  for (const event of events) {
    if (existingSourceIds.has(event.id)) {
      try {
        const touched = await refreshExistingFromTmEvent(event, movedDates);
        if (touched) touchFestival(touched.venueId, touched.productionName);
      } catch (err) {
        log.error(
          { err, event: 'tm.refresh.failed', tmEventId: event.id, name: event.name },
          'Failed to refresh existing announcement',
        );
      }
      continue;
    }
    try {
      const ne = await normalizeTmEvent(event, resolvedVenueId);
      if (ne) normalized.push(ne);
    } catch (err) {
      log.error(
        { err, event: 'tm.normalize.failed', tmEventId: event.id, name: event.name },
        'Failed to normalize TM event',
      );
    }
  }

  const deduped = dedupeTierVariants(normalized);
  const eventsById = new Map(events.map((e) => [e.id, e]));
  const grouped = groupEventsIntoRuns(deduped);
  const { rest: singles, runs: leftovers } = await nightsOfStoredRuns(grouped.singles, eventsById);
  const runs = [...grouped.runs, ...leftovers];

  let count = 0;
  for (const run of runs) {
    try {
      const { changed, extendedId } = await upsertRun(run, existingSourceIds, eventsById, movedDates);
      count += changed;
      sales.inRun(run);
      await pruneDuplicateFestivalSinglesForRun(run, extendedId);
      if (run.kind === 'festival') {
        touchFestival(run.venueId, run.productionName);
      }
    } catch (err) {
      log.error(
        { err, event: 'run.upsert.failed', productionName: run.productionName, venueId: run.venueId },
        'Failed to upsert run',
      );
    }
  }
  for (const event of singles) {
    try {
      const created = await insertSingleEvent(event, existingSourceIds);
      if (created) count++;
      if (event.kind === 'festival') {
        touchFestival(event.venueId, event.headliner);
      }
    } catch (err) {
      log.error(
        { err, event: 'event.insert.failed', sourceEventId: event.sourceEventId },
        'Failed to insert event',
      );
    }
  }

  // Before festival rows are merged, which adds their nights together.
  await movedDates.apply();

  for (const { venueId, productionName } of touchedFestivals.values()) {
    try {
      await consolidateFestivalDuplicates(venueId, productionName);
    } catch (err) {
      log.error(
        { err, event: 'festival.consolidate.failed', venueId, productionName },
        'Failed to consolidate festival duplicates',
      );
    }
  }

  return count;
}

// ---------------------------------------------------------------------------
// Existing-source-id loader (shared dedup state)
// ---------------------------------------------------------------------------

async function loadExistingSourceIds(): Promise<Set<string>> {
  const rows = await db
    .select({
      sourceEventId: announcements.sourceEventId,
      extraSourceEventIds: announcements.extraSourceEventIds,
    })
    .from(announcements)
    .where(eq(announcements.source, 'ticketmaster'));
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.sourceEventId) ids.add(row.sourceEventId);
    for (const id of row.extraSourceEventIds ?? []) ids.add(id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Targeted ingestion (used by on-follow trigger and refreshNow)
// ---------------------------------------------------------------------------

const INGEST_HORIZON_MONTHS = 12;

/** Shows whose tickets went on sale this recently, or haven't yet, were just announced. */
const FRESH_SALE_DAYS = 7;
/** Big tours are announced more than a year ahead. */
const FRESH_HORIZON_MONTHS = 24;

export type TargetedIngestResult = {
  events: number;
  /** Ticketmaster refused the fetch, so nothing was ingested this run. */
  rateLimited?: true;
};

/**
 * The Ticketmaster fetch for one targeted ingest. Returns null when
 * Ticketmaster is rate limited, either the key itself (the call spent its 429
 * retries) or the daily share of the user the job runs as (`runAsUserId` in
 * the registry). The caller then ends the job with nothing ingested.
 *
 * It must not throw for that: these queues retry a thrown job three times,
 * and a retry spends more calls against a limit that has not lifted. The
 * nightly discover run, which runs as the system, picks the target up.
 */
async function fetchTargetedEvents(
  params: Parameters<typeof searchEvents>[0],
  target: { venueId: string } | { performerId: string } | { regionId: string },
): Promise<TMEvent[] | null> {
  try {
    return await fetchAllEvents({
      ...params,
      startDateTime: nowISO(),
      endDateTime: futureISO(INGEST_HORIZON_MONTHS),
    });
  } catch (err) {
    if (!isTmRateLimited(err)) throw err;
    // A user at their share is the cap doing its job, and a large import can
    // queue hundreds of these, so it logs at info. The key's own 429 is the
    // same warn the nightly run logs.
    const dailyShare = err instanceof TmDailyShareError;
    log[dailyShare ? 'info' : 'warn'](
      {
        event: 'discover.ingest.targeted.rate_limited',
        reason: dailyShare ? 'daily_share' : 'tm_429',
        ...target,
      },
      dailyShare
        ? 'Triggering user is out of Ticketmaster share for today; targeted ingest skipped'
        : 'Ticketmaster rate limit exhausted; targeted ingest skipped',
    );
    return null;
  }
}

/**
 * Run Phase 1 for a single venue (when a user follows a venue). The TM
 * venue id is required — venues without one yield no announcements.
 */
export async function ingestVenue(venueId: string): Promise<TargetedIngestResult> {
  const [venue] = await db
    .select({ id: venues.id, tmVenueId: venues.ticketmasterVenueId })
    .from(venues)
    .where(eq(venues.id, venueId))
    .limit(1);

  if (!venue || !venue.tmVenueId) return { events: 0 };

  const sales = new TicketSales();
  const events = await fetchTargetedEvents({ venueId: venue.tmVenueId }, { venueId });
  if (!events) return { events: 0, rateLimited: true };
  const existingSourceIds = await loadExistingSourceIds();
  const created = await ingestTmEvents(events, existingSourceIds, sales, venue.id);
  // Heal any scattered single-night rows at this venue (e.g. a comedian's
  // multi-night stand whose nights were ingested across separate passes) into
  // one run, so following a comedy club immediately collapses its residencies.
  try {
    await consolidateGroupableSingles({ venueId: venue.id });
  } catch (err) {
    log.error(
      { err, event: 'discover.ingest.targeted.venue_consolidate_failed', venueId },
      'Targeted venue consolidation failed',
    );
  }
  await sales.store();
  log.info(
    {
      event: 'discover.ingest.targeted.venue',
      venueId,
      fetched: events.length,
      inserted: created,
      skipped: events.length - created,
    },
    'Targeted venue ingest complete',
  );
  return { events: created };
}

/** Rounded, because regions saved before 2026-12-30 can hold an exact position. */
function regionLatLong(region: { latitude: number; longitude: number }): string {
  return `${roundRegionCoordinate(region.latitude)},${roundRegionCoordinate(region.longitude)}`;
}

/**
 * Run Phase 2 for a single region (when a user adds or re-activates one).
 * Uses TM's native latlong+radius query and skips events at venues the user
 * already follows so Phase 1 stays the source of truth for those.
 */
export async function ingestRegion(regionId: string): Promise<TargetedIngestResult> {
  const [region] = await db
    .select({
      id: userRegions.id,
      latitude: userRegions.latitude,
      longitude: userRegions.longitude,
      radiusMiles: userRegions.radiusMiles,
      active: userRegions.active,
    })
    .from(userRegions)
    .where(eq(userRegions.id, regionId))
    .limit(1);

  if (!region || !region.active) return { events: 0 };

  const sales = new TicketSales();
  const events = await fetchTargetedEvents(
    {
      latlong: regionLatLong(region),
      radius: region.radiusMiles,
      unit: 'miles',
    },
    { regionId },
  );
  if (!events) return { events: 0, rateLimited: true };

  const followedVenueRows = await db
    .selectDistinctOn([userVenueFollows.venueId], {
      tmVenueId: venues.ticketmasterVenueId,
    })
    .from(userVenueFollows)
    .innerJoin(venues, eq(userVenueFollows.venueId, venues.id))
    .where(isNotNull(venues.ticketmasterVenueId));
  const followedTmVenueIds = new Set(
    followedVenueRows
      .map((v) => v.tmVenueId)
      .filter((id): id is string => !!id),
  );

  const existingSourceIds = await loadExistingSourceIds();
  const filtered = events.filter((e) => {
    const tmVenue = e._embedded?.venues?.[0];
    return !(tmVenue?.id && followedTmVenueIds.has(tmVenue.id));
  });
  const created = await ingestTmEvents(filtered, existingSourceIds, sales);
  await sales.store();
  log.info(
    {
      event: 'discover.ingest.targeted.region',
      regionId,
      fetched: events.length,
      filtered: filtered.length,
      inserted: created,
      skipped: filtered.length - created,
    },
    'Targeted region ingest complete',
  );
  return { events: created };
}

/**
 * Run Phase 3 for a single performer (when a user follows an artist). The TM
 * attraction id is required.
 */
export async function ingestPerformer(
  performerId: string,
): Promise<TargetedIngestResult> {
  const [performer] = await db
    .select({ id: performers.id, tmAttractionId: performers.ticketmasterAttractionId })
    .from(performers)
    .where(eq(performers.id, performerId))
    .limit(1);

  if (!performer || !performer.tmAttractionId) return { events: 0 };

  const sales = new TicketSales();
  const events = await fetchTargetedEvents(
    { attractionId: performer.tmAttractionId },
    { performerId },
  );
  if (!events) return { events: 0, rateLimited: true };
  const existingSourceIds = await loadExistingSourceIds();
  const created = await ingestTmEvents(events, existingSourceIds, sales);
  await sales.store();
  log.info(
    {
      event: 'discover.ingest.targeted.performer',
      performerId,
      fetched: events.length,
      inserted: created,
      skipped: events.length - created,
    },
    'Targeted performer ingest complete',
  );
  return { events: created };
}

// ---------------------------------------------------------------------------
// Main weekly ingestion pipeline (Phases 0–4)
// ---------------------------------------------------------------------------

export async function runDiscoverIngest(): Promise<{
  phase1Events: number;
  phase2Events: number;
  phase3Events: number;
  pruned: number;
  ingestionRunStart: Date;
}> {
  const ingestionRunStart = new Date();
  const sales = new TicketSales();
  const start = nowISO();
  const end = futureISO(INGEST_HORIZON_MONTHS);

  const existingSourceIds = await loadExistingSourceIds();

  // ==========================================================================
  // Phase 0: Collect unique targets
  // ==========================================================================

  const followedVenueRows = await db
    .selectDistinctOn([userVenueFollows.venueId], {
      venueId: userVenueFollows.venueId,
      tmVenueId: venues.ticketmasterVenueId,
    })
    .from(userVenueFollows)
    .innerJoin(venues, eq(userVenueFollows.venueId, venues.id))
    .where(isNotNull(venues.ticketmasterVenueId));

  const followedVenues = followedVenueRows.filter(
    (v): v is typeof v & { tmVenueId: string } => v.tmVenueId !== null,
  );

  const regionRows = await db
    .selectDistinct({
      latitude: userRegions.latitude,
      longitude: userRegions.longitude,
      radiusMiles: userRegions.radiusMiles,
    })
    .from(userRegions)
    .where(eq(userRegions.active, true));

  const followedPerformerRows = await db
    .selectDistinctOn([userPerformerFollows.performerId], {
      performerId: userPerformerFollows.performerId,
      tmAttractionId: performers.ticketmasterAttractionId,
    })
    .from(userPerformerFollows)
    .innerJoin(performers, eq(userPerformerFollows.performerId, performers.id))
    .where(isNotNull(performers.ticketmasterAttractionId));

  const followedPerformers = followedPerformerRows.filter(
    (p): p is typeof p & { tmAttractionId: string } => p.tmAttractionId !== null,
  );

  log.info(
    {
      event: 'discover.ingest.phase0',
      venues: followedVenues.length,
      regions: regionRows.length,
      performers: followedPerformers.length,
    },
    'Phase 0: collected targets',
  );

  // ==========================================================================
  // Phase 1: Followed venue events (per-venue, grouped to runs as needed)
  // ==========================================================================

  let phase1Events = 0;
  for (const { venueId, tmVenueId } of followedVenues) {
    try {
      const events = await fetchAllEvents({
        venueId: tmVenueId,
        startDateTime: start,
        endDateTime: end,
      });
      phase1Events += await ingestTmEvents(events, existingSourceIds, sales, venueId);
    } catch (err) {
      if (isTmRateLimited(err)) {
        log.warn(
          { event: 'discover.ingest.phase1.rate_limited' },
          'Ticketmaster rate limit exhausted; stopping run',
        );
        break;
      }
      log.error(
        { err, event: 'discover.ingest.phase1.venue_failed', tmVenueId },
        'Phase 1 venue error',
      );
    }
  }
  log.info(
    { event: 'discover.ingest.phase1', inserted: phase1Events },
    'Phase 1 complete',
  );

  // ==========================================================================
  // Phase 2: Near-you events (per-region, excluding followed venues)
  // ==========================================================================

  const followedTmVenueIds = new Set(followedVenues.map((v) => v.tmVenueId));
  let phase2Events = 0;
  let freshEvents = 0;
  for (const region of regionRows) {
    try {
      const around = { latlong: regionLatLong(region), radius: region.radiusMiles, unit: 'miles', startDateTime: start };
      // Ticketmaster gives at most 1,000 shows for one question, and a big city
      // has more, so a new one can stay out of that for months. What was just
      // announced is asked for by itself, and first.
      const fresh = await fetchAllEvents({
        ...around,
        endDateTime: futureISO(FRESH_HORIZON_MONTHS),
        onsaleStartDateTime: new Date(Date.now() - FRESH_SALE_DAYS * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      }).catch((err: unknown) => {
        if (isTmRateLimited(err)) throw err;
        log.warn({ err, event: 'discover.ingest.fresh_failed' }, 'Could not ask for just-announced shows');
        return [];
      });
      freshEvents += fresh.length;
      const known = new Set(fresh.map((e) => e.id));
      // What was just announced is kept also when this one fails. They are
      // stored together, so the nights of one run can be joined.
      let failure: unknown;
      const usual = await fetchAllEvents({ ...around, endDateTime: end }).catch((err: unknown) => {
        failure = err;
        return [];
      });
      const others = usual.filter((e) => {
        const tmVenue = e._embedded?.venues?.[0];
        return !known.has(e.id) && !(tmVenue?.id && followedTmVenueIds.has(tmVenue.id));
      });
      // Not without the followed venues: their own question stops a year ahead.
      phase2Events += await ingestTmEvents([...fresh, ...others], existingSourceIds, sales);
      if (failure !== undefined) throw failure;
    } catch (err) {
      if (isTmRateLimited(err)) {
        log.warn(
          { event: 'discover.ingest.phase2.rate_limited' },
          'Ticketmaster rate limit exhausted; stopping run',
        );
        break;
      }
      log.error(
        {
          err,
          event: 'discover.ingest.phase2.region_failed',
          latlong: regionLatLong(region),
        },
        'Phase 2 region error',
      );
    }
  }
  log.info(
    { event: 'discover.ingest.phase2', inserted: phase2Events, freshEvents },
    'Phase 2 complete',
  );

  // ==========================================================================
  // Phase 3: Tracked-performer events (per-attraction, filtered to user
  // regions or followed venues so we don't pull the entire global tour).
  // ==========================================================================

  // Collect user-relevant venue IDs (followed) and bounding boxes (regions)
  // once for filtering all performer events.
  const followedVenueIdSet = new Set(followedVenues.map((v) => v.venueId));
  const regionBoxes = regionRows.map((r) => {
    const latDelta = r.radiusMiles / 69.0;
    const lngDelta =
      r.radiusMiles / (69.0 * Math.cos((r.latitude * Math.PI) / 180));
    return {
      minLat: r.latitude - latDelta,
      maxLat: r.latitude + latDelta,
      minLng: r.longitude - lngDelta,
      maxLng: r.longitude + lngDelta,
    };
  });

  let phase3Events = 0;
  for (const { tmAttractionId } of followedPerformers) {
    try {
      const events = await fetchAllEvents({
        attractionId: tmAttractionId,
        startDateTime: start,
        endDateTime: end,
      });
      const relevant = events.filter((e) => {
        const tmVenue = e._embedded?.venues?.[0];
        if (!tmVenue) return false;
        // Always keep if at a venue someone follows.
        if (tmVenue.id && followedTmVenueIds.has(tmVenue.id)) return true;
        // Else require the venue to fall in some user's region bounding box.
        const latStr = tmVenue.location?.latitude;
        const lngStr = tmVenue.location?.longitude;
        if (!latStr || !lngStr) return false;
        const lat = parseFloat(latStr);
        const lng = parseFloat(lngStr);
        return regionBoxes.some(
          (b) =>
            lat >= b.minLat &&
            lat <= b.maxLat &&
            lng >= b.minLng &&
            lng <= b.maxLng,
        );
      });
      phase3Events += await ingestTmEvents(relevant, existingSourceIds, sales);
    } catch (err) {
      if (isTmRateLimited(err)) {
        log.warn(
          { event: 'discover.ingest.phase3.rate_limited' },
          'Ticketmaster rate limit exhausted; stopping run',
        );
        break;
      }
      log.error(
        { err, event: 'discover.ingest.phase3.performer_failed', tmAttractionId },
        'Phase 3 performer error',
      );
    }
  }
  log.info(
    { event: 'discover.ingest.phase3', inserted: phase3Events },
    'Phase 3 complete',
  );

  // Quiet "unused import" — followedVenueIdSet is referenced for clarity.
  void followedVenueIdSet;
  void inArray;

  // ==========================================================================
  // Phase 3.5: Heal scattered single-night rows into runs (comedy residencies,
  // late-arriving concert/theatre nights). Runs before cleanup so a freshly
  // consolidated run's runEndDate is what Phase 4 measures against.
  // ==========================================================================

  let consolidated = 0;
  try {
    consolidated = await consolidateGroupableSingles();
  } catch (err) {
    log.error(
      { err, event: 'discover.ingest.consolidate_singles.failed' },
      'Single-night consolidation pass failed',
    );
  }
  log.info(
    { event: 'discover.ingest.consolidate_singles', consolidated },
    'Phase 3.5 (single-night consolidation) complete',
  );

  // After the healing above, so each performance points at the row that stays.
  await sales.store();

  // ==========================================================================
  // Phase 4: Cleanup — delete old announcements
  // ==========================================================================

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const cutoffDate = sevenDaysAgo.toISOString().split('T')[0]; // YYYY-MM-DD

  // For multi-night runs, `showDate` is pinned to `runStartDate` at insert
  // time and never advances. Comparing only `showDate` against the cutoff
  // would delete an in-progress run as soon as its first night was 7 days
  // past — vaporising theatre productions and festivals mid-engagement.
  // Use coalesce(runEndDate, showDate) so a single-night event (no runEnd)
  // still gets cleaned up after its date passes.
  const deleted = await db
    .delete(announcements)
    .where(
      sql`coalesce(${announcements.runEndDate}, ${announcements.showDate}) < ${cutoffDate}
        AND NOT ${isWaitingForDate(announcements.id)}`,
    )
    .returning({ id: announcements.id });
  const pruned = deleted.length;
  log.info(
    { event: 'discover.ingest.phase4', pruned },
    'Phase 4 (cleanup) complete',
  );

  return {
    phase1Events,
    phase2Events,
    phase3Events,
    pruned,
    ingestionRunStart,
  };
}

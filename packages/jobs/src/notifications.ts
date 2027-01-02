import { Resend } from 'resend';
import { createHash } from 'node:crypto';
import { db, performances, performanceSales, showSchedules } from '@showbook/db';
import {
  users,
  userPreferences,
  userRegions,
  shows,
  showPerformers,
  performers,
  announcements,
  userVenueFollows,
  userPerformerFollows,
  venues,
  userDigestEntries,
} from '@showbook/db';
import { and, eq, gt, gte, lte, inArray, isNotNull, asc, sql, type SQL } from 'drizzle-orm';
import { leadStory, renderDailyDigest, type DailyDigestProps } from '@showbook/emails';
import {
  predictedSetlistCached,
  signUnsubscribeToken,
  loadVenueNameOverrides,
  loadPerformerNameOverrides,
  recordEmailsSent,
  canUseApp,
  isListed,
  isOfShow,
  isOnePerformance,
  noticesSince,
  paidWork,
  placesOf,
  planIncludesShow,
  showAlertsOn,
  wasThere,
} from '@showbook/api';
import { child } from '@showbook/observability';
import {
  addDays,
  isPointInAnyRegion,
  isTimeZone,
  todayInTimeZone,
  type RegionBbox,
} from '@showbook/shared';
import {
  MAX_FOLLOWED,
  followedStories,
  nearStories,
  newByArea,
  openingStory,
  type Listing,
  type NearReader,
  type Opening,
  type Sale,
} from './digest-content';

const log = child({ component: 'notifications' });

// Placeholder value — every prod deploy MUST override via EMAIL_FROM.
// CAN-SPAM requires a valid sender address; shipping with this default
// would put the digest in spam folders and trigger ESP rate-limits.
const DEFAULT_FROM_ADDRESS = 'Showbook <digest@example.com>';

// Regex anchored on `@example.com` followed by a word boundary or end-
// of-address. Matches the placeholder forms (`digest@example.com`,
// `Showbook <digest@example.com>`) without false-positiving on
// otherwise-legitimate hostnames that happen to contain the string
// "example.com" as a substring (CodeQL js/incomplete-url-substring-sanitization).
const PLACEHOLDER_SENDER_RE = /@example\.com\b/i;

/** A cancelled or postponed show keeps its date, and isn't on that day. */
const isStillOn = (): SQL => sql`(
  ${shows.ticketStatus} IS DISTINCT FROM 'cancelled'
  AND NOT EXISTS (
    SELECT 1 FROM ${showSchedules} put_off
    WHERE put_off.show_id = ${shows.id} AND put_off.for_date = ${shows.date} AND put_off.status = 'postponed'))`;

export function getFromAddress(): string {
  const candidate = process.env.EMAIL_FROM ?? DEFAULT_FROM_ADDRESS;
  // Fail loudly if a prod deploy was misconfigured with the placeholder.
  // Dev / test (NODE_ENV !== 'production') keeps the placeholder so
  // `pnpm email:smoke` and unit tests don't need the env var set.
  if (
    process.env.NODE_ENV === 'production' &&
    PLACEHOLDER_SENDER_RE.test(candidate)
  ) {
    throw new Error(
      'EMAIL_FROM is unset (or still points at example.com) — refusing to send with a non-routable sender. Set EMAIL_FROM in .env.prod (e.g. "Showbook <digest@showbook.app>").',
    );
  }
  return candidate;
}

function getPhysicalAddress(): string {
  // CAN-SPAM §7 requires a valid physical postal address in every
  // commercial-shaped email (the digest qualifies). The default is
  // deliberately obvious-looking so a misconfigured prod boot is
  // caught in the first test send.
  return (
    process.env.EMAIL_PHYSICAL_ADDRESS ??
    '123 Example St, City, State 00000 — set EMAIL_PHYSICAL_ADDRESS in .env.prod'
  );
}
const FALLBACK_CUTOFF_DAYS = 7;
const ANNOUNCEMENT_CAP = 50;

/**
 * Minimal subset of the Resend SDK that `runDailyDigest` calls into.
 * Defined as an interface so tests can inject a fake without leaning on
 * Node's experimental `mock.module` for the `resend` specifier — that
 * mock doesn't intercept reliably once another test file has already
 * imported the real SDK in the same `node --test` invocation (the module
 * cache wins).
 */
export interface ResendDigestClient {
  emails: {
    send(
      payload: {
        from: string;
        to: string;
        subject: string;
        html: string;
        headers?: Record<string, string>;
      },
      options?: { idempotencyKey?: string },
    ): Promise<{
      data: { id: string } | null;
      error: { name?: string; message: string } | null;
    }>;
  };
}

function getResend(): ResendDigestClient | null {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    log.warn(
      { event: 'notifications.digest.no_resend_key' },
      'RESEND_API_KEY not set — emails will be skipped',
    );
    return null;
  }
  return new Resend(key) as unknown as ResendDigestClient;
}

function getAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? 'https://showbook.local';
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

const ET = 'America/New_York';
const DAY_MS = 24 * 3_600_000;

/** Sent at 8 in the morning by the reader's own clock. A run that was missed is made up for until noon. */
const MORNING = { from: 8, to: 12 } as const;

function isMorning(now: Date, timeZone: string): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour >= MORNING.from && hour < MORNING.to;
}

export function whenLabel(row: {
  showDate: string;
  runStartDate: string | null;
  runEndDate: string | null;
  performanceDates: string[] | null;
}): string {
  const start = row.runStartDate ?? row.showDate;
  const end = row.runEndDate ?? row.showDate;
  if (start === end) return formatDate(start);
  const range = `${formatDate(start)} – ${formatDate(end)}`;
  // A scraped run comes with its first and last night only.
  const count = row.performanceDates?.length ?? 0;
  return count > 0 ? `${range} (${count} dates)` : range;
}

/**
 * Resolve the headliner label for a batch of shows in two queries total
 * (one for show kind/productionName, one for the headliner performer rows).
 * The previous per-show variant fanned out 2 queries per show inside a
 * Promise.all; for a user with 50 shows that's 100 unbounded parallel
 * queries that starve the connection pool.
 */
async function getHeadlinersForShows(
  showIds: string[],
  userId?: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (showIds.length === 0) return out;

  const showRows = await db
    .select({
      id: shows.id,
      kind: shows.kind,
      productionName: shows.productionName,
    })
    .from(shows)
    .where(inArray(shows.id, showIds));

  const performerLookupIds: string[] = [];
  for (const row of showRows) {
    // Theatre + festival both carry their display title on
    // production_name (the play title / festival name). For festivals
    // we previously read a synthetic headliner performer row instead,
    // which was retired in migration 0052.
    if (
      (row.kind === 'theatre' || row.kind === 'festival') &&
      row.productionName
    ) {
      out.set(row.id, row.productionName);
    } else {
      performerLookupIds.push(row.id);
    }
  }

  if (performerLookupIds.length === 0) return out;

  const performerRows = await db
    .select({
      showId: showPerformers.showId,
      performerId: performers.id,
      name: performers.name,
    })
    .from(showPerformers)
    .innerJoin(performers, eq(showPerformers.performerId, performers.id))
    .where(
      and(
        inArray(showPerformers.showId, performerLookupIds),
        eq(showPerformers.role, 'headliner'),
      ),
    );

  // Resolve this user's per-performer name aliases so the digest shows the
  // same renamed headliner the app does (mirrors the venue-name overrides
  // applied at the call sites). Canonical name when the user has no alias.
  const performerOverrides = userId
    ? await loadPerformerNameOverrides(
        db,
        userId,
        performerRows.map((r) => r.performerId),
      )
    : new Map<string, string>();

  // First headliner wins, matching the prior limit(1) behaviour. Festivals
  // without a production_name fall through here too (legacy data).
  for (const row of performerRows) {
    if (!out.has(row.showId)) {
      out.set(row.showId, performerOverrides.get(row.performerId) ?? row.name);
    }
  }

  return out;
}

// ── Pure helper exposed for tests ──────────────────────────────────────

export interface AnnouncementInput {
  id: string;
  headliner: string;
  venueId: string;
  venueName: string;
  /** Venue coordinates, used for the region-filter step. Null when the
   *  venue has no geocoded location — those announcements can only enter
   *  the digest via an explicit venue follow. */
  venueLat: number | null;
  venueLng: number | null;
  headlinerPerformerId: string | null;
  showDate: string;
  runStartDate: string | null;
  runEndDate: string | null;
  performanceDates: string[] | null;
  onSaleDate: Date | null;
}

export interface BucketedAnnouncement {
  /**
   * Announcement UUID. Carried through so `runDailyDigest` can persist the
   * bucketed set into `user_digest_entries` (the Discover "New for you" tab
   * snapshot); the email renderer ignores it.
   */
  announcementId: string;
  headliner: string;
  venueName: string;
  whenLabel: string;
  /**
   * Why this announcement made the digest:
   *   - `venue`: headliner is playing a venue the user follows.
   *   - `artist`: headliner is an artist the user follows (the venue
   *     also has to fall inside an active region when one is set).
   *   - `region`: neither follow matched, but the venue sits inside one
   *     of the user's active regions — this is what surfaces "what's
   *     happening near me" content for region-only opt-ins.
   */
  reason: 'venue' | 'artist' | 'region';
  onSaleSoon: boolean;
}

export interface BucketCounts {
  droppedArtistMatches: number;
  droppedOnSale: number;
}

/**
 * Bucket new announcements for a single user, given their follows.
 * Match precedence is `venue` > `artist` > `region` — the most specific
 * follow wins so the dedupe keeps the right reason on the row.
 * - Venue follow: always kept (an explicit venue follow is itself a
 *   geographic signal we respect, so it overrides region filtering).
 * - Artist follow: kept; when `activeRegions` is non-empty the venue
 *   lat/lng must fall inside one of the bboxes, otherwise the row is
 *   dropped and counted as `droppedArtistMatches`.
 * - Region-only: when `activeRegions` is non-empty, any announcement at
 *   a venue inside an active region is kept with reason `region`, even
 *   if neither follow set matches. This is what lets region-only
 *   opt-ins receive a digest — without it the empty-follows branch
 *   above would skip them entirely.
 * - Sort: by (reason priority, just announced or not, show date asc), so
 *   when the caller applies a cap the most specific matches survive, and of
 *   those the shows whose tickets are new.
 * - Dedupe: by (headliner, venue, whenLabel) after the priority sort,
 *   so an announcement that hit multiple buckets keeps its strongest
 *   reason.
 */
export function bucketAnnouncementsForUser(
  newAnnouncements: ReadonlyArray<AnnouncementInput>,
  followedVenueIds: ReadonlySet<string>,
  followedPerformerIds: ReadonlySet<string>,
  todayStr: string,
  sevenDaysOutStr: string,
  activeRegions: ReadonlyArray<RegionBbox> = [],
  counts?: BucketCounts,
): BucketedAnnouncement[] {
  const matched: Array<BucketedAnnouncement & { showDateMs: number; priority: number; fresh: number }> = [];
  const filterByRegion = activeRegions.length > 0;

  function venueInAnyRegion(a: AnnouncementInput): boolean {
    if (a.venueLat == null || a.venueLng == null) return false;
    return isPointInAnyRegion(a.venueLat, a.venueLng, activeRegions);
  }

  for (const a of newAnnouncements) {
    const matchVenue = followedVenueIds.has(a.venueId);
    const matchArtist =
      a.headlinerPerformerId !== null &&
      followedPerformerIds.has(a.headlinerPerformerId);
    const inRegion = filterByRegion && venueInAnyRegion(a);

    // Artist-only matches still respect the region filter — without an
    // active region the artist hit is kept verbatim, but with one set
    // it must fall inside the user's geography.
    if (filterByRegion && !matchVenue && matchArtist && !inRegion) {
      if (counts) counts.droppedArtistMatches += 1;
      continue;
    }

    if (!matchVenue && !matchArtist && !inRegion) continue;

    const reason: BucketedAnnouncement['reason'] = matchVenue
      ? 'venue'
      : matchArtist
        ? 'artist'
        : 'region';
    const priority = reason === 'venue' ? 0 : reason === 'artist' ? 1 : 2;

    const showDateMs = new Date(a.showDate + 'T00:00:00').getTime();
    const onSaleSoon =
      a.onSaleDate !== null &&
      a.onSaleDate >= new Date(todayStr + 'T00:00:00') &&
      a.onSaleDate <= new Date(sevenDaysOutStr + 'T23:59:59');

    matched.push({
      announcementId: a.id,
      headliner: a.headliner,
      venueName: a.venueName,
      whenLabel: whenLabel(a),
      reason,
      showDateMs,
      onSaleSoon,
      priority,
      fresh: a.onSaleDate !== null && a.onSaleDate >= new Date(`${addDays(todayStr, -7)}T00:00:00Z`) ? 0 : 1,
    });
  }

  const seen = new Set<string>();
  return matched
    .sort((a, b) => a.priority - b.priority || a.fresh - b.fresh || a.showDateMs - b.showDateMs)
    .filter((a) => {
      const key = `${a.headliner}::${a.venueName}::${a.whenLabel}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ showDateMs: _, priority: __, fresh: ___, ...rest }) => rest);
}

// ── Main runner ────────────────────────────────────────────────────────

export interface RunDailyDigestOptions {
  /** Override the Resend client for tests. When unset the runner
   *  constructs one from `RESEND_API_KEY`; when null is supplied, email
   *  sending falls back to the dry-run branch. */
  resend?: ResendDigestClient | null;
  now?: Date;
  /** With the alerts on it runs every hour, for those whose morning it is, and
   *  leads with what is new about who they follow. */
  alerts?: boolean;
  /** For tests, which share a database. */
  userIds?: string[];
}

export async function runDailyDigest(
  opts: RunDailyDigestOptions = {},
): Promise<{
  sent: number;
  skipped: number;
}> {
  const resend = opts.resend !== undefined ? opts.resend : getResend();
  const appUrl = getAppUrl();
  let sent = 0;
  let skipped = 0;

  const now = opts.now ?? new Date();
  const alerts = opts.alerts ?? showAlertsOn();

  // Nothing to read in the hours that are nobody's morning.
  if (alerts) {
    const zones = await db.selectDistinct({ timeZone: userPreferences.timeZone }).from(userPreferences);
    if (!zones.some(({ timeZone }) => isMorning(now, isTimeZone(timeZone) ? timeZone : ET))) return { sent, skipped };
  }

  // Fetch all current announcements once; per-user filtering happens in memory.
  // This stays cheap because the daily ingest caps inserts and old rows are pruned.
  const allRecentAnnouncements = await db
    .select({
      id: announcements.id,
      kind: announcements.kind,
      headliner: announcements.headliner,
      venueId: announcements.venueId,
      venueName: venues.name,
      city: venues.city,
      timeZone: venues.timeZone,
      onSaleStatus: announcements.onSaleStatus,
      imageUrl: performers.imageUrl,
      upcomingEvents: performers.upcomingEvents,
      venueLat: venues.latitude,
      venueLng: venues.longitude,
      headlinerPerformerId: announcements.headlinerPerformerId,
      showDate: announcements.showDate,
      runStartDate: announcements.runStartDate,
      runEndDate: announcements.runEndDate,
      performanceDates: announcements.performanceDates,
      onSaleDate: announcements.onSaleDate,
      discoveredAt: announcements.discoveredAt,
    })
    .from(announcements)
    .innerJoin(venues, eq(announcements.venueId, venues.id))
    .leftJoin(performers, eq(performers.id, announcements.headlinerPerformerId))
    .orderBy(asc(announcements.showDate));

  const sales = allRecentAnnouncements.length > 0 ? await salesAhead(now) : new Map<string, SaleAhead>();

  // All users with a preferences row — NOT just email-notification opt-ins.
  // The per-user "New for you" snapshot is built for everyone (the
  // `emailNotifications` preference now gates only the email send below), so
  // the Discover tab stays populated regardless of email settings.
  const paid = await paidWork(db);
  const allUsers = await db
    .select({
      userId: userPreferences.userId,
      email: users.email,
      emailNotifications: userPreferences.emailNotifications,
      lastDigestSentAt: userPreferences.lastDigestSentAt,
      lastDigestDay: userPreferences.lastDigestDay,
      lastDigestComputedAt: userPreferences.lastDigestComputedAt,
      // Phase 11 §15o — spoiler-blur preference applied to the
      // PredictedSetlistTile in the "Tonight" section.
      setlistSpoilers: userPreferences.setlistSpoilers,
      timeZone: userPreferences.timeZone,
      followAlerts: userPreferences.followAlerts,
    })
    .from(userPreferences)
    .innerJoin(users, eq(userPreferences.userId, users.id))
    // The daily email is part of Pro. A show pass doesn't include it.
    .where(paid ? inArray(users.id, paid.userIds) : undefined);

  for (const user of allUsers) {
    if (opts.userIds && !opts.userIds.includes(user.userId)) continue;
    const timeZone = alerts && isTimeZone(user.timeZone) ? user.timeZone : ET;
    if (alerts && !isMorning(now, timeZone)) continue;
    try {
      const todayStr = todayInTimeZone(timeZone, now);
      const nextWeekStr = addDays(todayStr, 7);
      // Snapshot idempotency: a pg-boss retry must not re-clear a snapshot
      // that was already built today (the cutoff would have advanced, so the
      // recompute would find nothing and DELETE a good snapshot). Guard on
      // `lastDigestComputedAt`, which advances for every user once their
      // snapshot persists below.
      const computedToday =
        user.lastDigestComputedAt != null &&
        todayInTimeZone(timeZone, user.lastDigestComputedAt) === todayStr;

      // "New since the user last received their digest." Prefer
      // `lastDigestSentAt` over `lastDigestComputedAt` so the window survives a
      // hard-kill retry: the snapshot step below advances `lastDigestComputedAt`
      // (and is guarded by `computedToday`), but the email body is rebuilt from
      // `newAnnouncements` recomputed off THIS cutoff. If we anchored on
      // `lastDigestComputedAt`, a process kill after a user's snapshot persisted
      // but before their email sent would make the retry see an empty window
      // and ship a digest with no "new for you" section. Anchoring on
      // `lastDigestSentAt` (which only advances after a successful send) keeps
      // the retry's email == the persisted snapshot. Email-off users have no
      // `lastDigestSentAt`, so they fall back to `lastDigestComputedAt` (their
      // per-everyone anchor); brand-new users fall back to a fixed window. If
      // that anchor moved today, a first email that failed is being tried
      // again, and a day back is what it was about.
      const cutoff =
        user.lastDigestSentAt ??
        (computedToday ? new Date(now.getTime() - DAY_MS) : user.lastDigestComputedAt) ??
        new Date(now.getTime() - FALLBACK_CUTOFF_DAYS * 24 * 60 * 60 * 1000);

      // ── New announcements bucketed for this user ──────────────────────
      // Drives BOTH the persisted "New for you" snapshot and the email body.
      const venueRows = await db
        .select({ venueId: userVenueFollows.venueId })
        .from(userVenueFollows)
        .where(eq(userVenueFollows.userId, user.userId));
      const performerRows = await db
        .select({ performerId: userPerformerFollows.performerId })
        .from(userPerformerFollows)
        .where(eq(userPerformerFollows.userId, user.userId));

      // Active regions narrow the artist-follow and on-sale buckets to the
      // user's geographic interests, mirroring the Discover near-you feed.
      // Zero active regions = filter is a no-op so existing users without
      // regions keep getting today's global digest.
      const activeRegionRows = await db
        .select({
          id: userRegions.id,
          cityName: userRegions.cityName,
          latitude: userRegions.latitude,
          longitude: userRegions.longitude,
          radiusMiles: userRegions.radiusMiles,
        })
        .from(userRegions)
        .where(
          and(
            eq(userRegions.userId, user.userId),
            eq(userRegions.active, true),
          ),
        );

      const followedVenueIds = new Set(venueRows.map((r) => r.venueId));
      const followedPerformerIds = new Set(
        performerRows.map((r) => r.performerId),
      );

      // Last night's shows are kept until the morning, and aren't news.
      const isNew = (a: { discoveredAt: Date | null }) => a.discoveredAt !== null && a.discoveredAt >= cutoff;
      const news = await withOwnNames(user.userId, allRecentAnnouncements.filter(
        (a) =>
          (a.runEndDate ?? a.showDate) >= todayStr &&
          // Or we knew it, and only now when its tickets open.
          (isNew(a) || (sales.get(a.id)?.knownAt ?? cutoff) > cutoff),
      ));
      const newSinceCutoff = news.filter(isNew);

      const filterCounts: BucketCounts = {
        droppedArtistMatches: 0,
        droppedOnSale: 0,
      };
      // Bucket if the user has at least one signal we can match against:
      // a followed venue, a followed performer, or an active region. The
      // region path is what lets users who've drawn a region but haven't
      // followed anything yet still receive a "what's happening near
      // you" digest — without it the empty-content skip below would
      // silently drop them every day.
      const hasFollowSignal =
        followedVenueIds.size > 0 ||
        followedPerformerIds.size > 0 ||
        activeRegionRows.length > 0;
      const newAnnouncements = hasFollowSignal
        ? bucketAnnouncementsForUser(
            newSinceCutoff,
            followedVenueIds,
            followedPerformerIds,
            todayStr,
            nextWeekStr,
            activeRegionRows,
            filterCounts,
          ).slice(0, ANNOUNCEMENT_CAP)
        : [];

      if (
        activeRegionRows.length > 0 &&
        filterCounts.droppedArtistMatches > 0
      ) {
        log.info(
          {
            event: 'notifications.digest.region_filtered',
            userId: user.userId,
            droppedArtistMatches: filterCounts.droppedArtistMatches,
            activeRegionCount: activeRegionRows.length,
          },
          'Region filter dropped artist-only announcements outside active regions',
        );
      }

      // ── Persist the "New for you" snapshot (replace-on-write) ─────────
      // Runs for EVERY user regardless of email setting. Guarded so a retry
      // mid-run is a no-op. Empty result still DELETEs (clears a stale
      // snapshot). Delete + insert + timestamp update are one transaction so
      // a rollback can't leave the guard set with no rows.
      if (!computedToday) {
        await db.transaction(async (tx) => {
          await tx
            .delete(userDigestEntries)
            .where(eq(userDigestEntries.userId, user.userId));
          if (newAnnouncements.length > 0) {
            await tx.insert(userDigestEntries).values(
              newAnnouncements.map((a, index) => ({
                userId: user.userId,
                announcementId: a.announcementId,
                reason: a.reason,
                onSaleSoon: a.onSaleSoon,
                position: index,
              })),
            );
          }
          await tx
            .update(userPreferences)
            .set({ lastDigestComputedAt: now })
            .where(eq(userPreferences.userId, user.userId));
        });
        log.info(
          {
            event:
              newAnnouncements.length > 0
                ? 'notifications.digest.snapshot_persisted'
                : 'notifications.digest.snapshot_cleared',
            userId: user.userId,
            entryCount: newAnnouncements.length,
          },
          'Persisted New-for-you snapshot',
        );
      }

      // ── Email path ───────────────────────────────────────────────────
      // Gated by the email preference + per-day idempotency. The snapshot
      // above is already persisted, so an early skip here only forgoes email.
      const alreadySentToday =
        user.lastDigestSentAt != null &&
        (todayInTimeZone(timeZone, user.lastDigestSentAt) === todayStr ||
          // Somebody who flew west has the same morning twice.
          (user.lastDigestDay != null && user.lastDigestDay >= todayStr));
      // Narrows `user.email` to string for the send below.
      if (user.emailNotifications !== true || user.email == null) {
        skipped++;
        continue;
      }
      if (!(await canUseApp(db, user.userId))) {
        skipped++;
        continue;
      }
      if (alreadySentToday) {
        // pg-boss retries (retryLimit) a failed run; without this the
        // already-emailed users would get a duplicate. Resend's
        // idempotencyKey also dedupes at the ESP as a backstop.
        log.info(
          {
            event: 'notifications.digest.already_sent_today',
            userId: user.userId,
          },
          'Skipping email: already received today\'s digest',
        );
        skipped++;
        continue;
      }

      // Today's ticketed shows
      const todayRows = await db
        .select({
          id: shows.id,
          venueId: shows.venueId,
          venueName: venues.name,
          seat: shows.seat,
        })
        .from(shows)
        .innerJoin(venues, eq(shows.venueId, venues.id))
        .where(
          and(
            eq(shows.userId, user.userId),
            eq(shows.state, 'ticketed'),
            isStillOn(),
            eq(shows.date, todayStr),
          ),
        );

      const todayHeadliners = await getHeadlinersForShows(
        todayRows.map((r) => r.id),
        user.userId,
      );

      // Per-user venue-name overrides so the digest shows the user's
      // alias rather than the canonical name.
      const todayVenueOverrides = await loadVenueNameOverrides(
        db,
        user.userId,
        todayRows.map((r) => r.venueId),
      );

      // Phase 11 §15o — prefetch the predicted setlist for each
      // today show so the PredictedSetlistTile can render top-5 (or
      // blur with count + "tap to reveal") respecting the user's
      // setlistSpoilers preference. Falls through silently on
      // prediction failure so the digest still ships.
      const todayPredictions = await buildTodayPredictions({
        userId: user.userId,
        showIds: todayRows.map((r) => r.id),
        targetDate: todayStr,
      });

      const todayPlaces = await placesOf(db, todayRows.map((r) => r.id));
      const todayShows = todayRows.map((row) => {
        const prediction = todayPredictions.get(row.id);
        const tile = prediction
          ? renderPredictedSetlistTile({
              prediction,
              setlistSpoilers: user.setlistSpoilers ?? 'style_default',
            })
          : null;
        return {
          headliner: todayHeadliners.get(row.id) ?? 'Unknown Artist',
          venueName: todayPlaces.get(row.id)?.name ?? todayVenueOverrides.get(row.venueId) ?? row.venueName,
          seat: row.seat,
          predictedSetlistTile: tile,
        };
      });

      // Upcoming ticketed shows (next 7 days, excluding today)
      const upcomingRows = await db
        .select({
          id: shows.id,
          date: shows.date,
          venueId: shows.venueId,
          venueName: venues.name,
        })
        .from(shows)
        .innerJoin(venues, eq(shows.venueId, venues.id))
        .where(
          and(
            eq(shows.userId, user.userId),
            eq(shows.state, 'ticketed'),
            isStillOn(),
            gte(shows.date, todayStr),
            lte(shows.date, nextWeekStr),
          ),
        )
        .orderBy(shows.date);

      const upcomingFiltered = upcomingRows.filter(
        (row) => row.date !== null && row.date !== todayStr,
      );
      const upcomingHeadliners = await getHeadlinersForShows(
        upcomingFiltered.map((r) => r.id),
        user.userId,
      );
      const upcomingVenueOverrides = await loadVenueNameOverrides(
        db,
        user.userId,
        upcomingFiltered.map((r) => r.venueId),
      );
      const upcomingPlaces = await placesOf(db, upcomingFiltered.map((r) => r.id));
      const upcomingShows = upcomingFiltered.map((row) => {
        const showDate = new Date(row.date! + 'T00:00:00');
        const daysUntil = Math.round(
          (showDate.getTime() - new Date(todayStr + 'T00:00:00').getTime()) /
            (1000 * 60 * 60 * 24),
        );
        return {
          headliner: upcomingHeadliners.get(row.id) ?? 'Unknown Artist',
          venueName: upcomingPlaces.get(row.id)?.name ?? upcomingVenueOverrides.get(row.venueId) ?? row.venueName,
          date: row.date!,
          daysUntil,
        };
      });

      // All of it is read, because the one to lead with can be months away.
      const { notices, more: unreadNotices } = alerts
        ? await noticesSince(db, user.userId, cutoff, now, 20)
        : { notices: [], more: false };
      // A notice can be about several listings of the same act.
      const inNotices = new Set(
        allRecentAnnouncements
          .filter((a) => notices.some((notice) =>
            notice.announcementId === a.id ||
            (notice.venueId === a.venueId && notice.title === a.headliner &&
              (a.performanceDates?.length ? a.performanceDates : [a.showDate]).every((date) => notice.dates.includes(date)))))
          .map((a) => a.id),
      );
      const reasonOf = new Map(newAnnouncements.map((a) => [a.announcementId, a.reason]));
      // What Discover lists as new: these, and what the notices are about.
      const inDiscover = allRecentAnnouncements.filter((a) => reasonOf.has(a.id) || inNotices.has(a.id));
      const saved = news.length > 0 ? await savedListings(user.userId) : new Set<string>();
      const unsaved = news.filter((a) => a.onSaleStatus !== 'cancelled' && !inNotices.has(a.id) && !saved.has(a.id));
      // Said once, and not at all to somebody who turned it off.
      const listed = unsaved.flatMap((a) => {
        const reason = reasonOf.get(a.id);
        return reason && reason !== 'region' && (!alerts || user.followAlerts) ? [{ ...a, reason }] : [];
      });
      // Every one, not only those that fit in Discover's list of what is new.
      const nearby = unsaved.filter((a) =>
        !followedVenueIds.has(a.venueId) && !(a.headlinerPerformerId && followedPerformerIds.has(a.headlinerPerformerId)) &&
        a.venueLat !== null && a.venueLng !== null && isPointInAnyRegion(a.venueLat, a.venueLng, activeRegionRows));

      const openings = alerts ? await openingsFor(user.userId, now, allRecentAnnouncements) : [];
      const reader: NearReader = {
        today: todayStr,
        now,
        nextSale: sales,
        regions: activeRegionRows,
        ...(await tasteOf(user.userId, activeRegionRows)),
      };
      const noticed = new Set(notices.map((notice) => notice.announcementId));
      const noticeListings = await withOwnNames(user.userId, allRecentAnnouncements.filter((a) => noticed.has(a.id)));
      const listingOf = (id: string | null) => noticeListings.find((a) => a.id === id) ?? null;
      const allFollowed = followedStories(
        notices.map(({ announcementId, words, ...notice }) => ({ ...notice, words: words!, listing: listingOf(announcementId) })),
        listed,
        reader,
      );
      const content = {
        opening: openings.map((opening) => openingStory(opening, reader)),
        followed: allFollowed.slice(0, MAX_FOLLOWED),
        moreFollowed: unreadNotices || allFollowed.length > MAX_FOLLOWED,
        near: nearStories(nearby, reader),
        areas: newByArea(inDiscover, reader),
      } satisfies Partial<DailyDigestProps>;
      const counts = {
        todayShows: todayShows.length,
        upcomingShows: upcomingShows.length,
        opening: content.opening.length,
        followed: content.followed.length,
        near: content.near.length,
        newAnnouncements: newAnnouncements.length,
      };

      // What is only new to Discover isn't worth an email of its own.
      const lead = leadStory(content);
      if (todayShows.length === 0 && upcomingShows.length === 0 && !lead) {
        skipped++;
        continue;
      }

      // Pre-mint the signed token so both the in-body unsubscribe
      // link and the List-Unsubscribe header point at the same URL.
      // Token is an HMAC over userId (see packages/api/src/unsubscribe-token.ts).
      const unsubscribeToken = signUnsubscribeToken(user.userId);
      const unsubscribeUrl = `${appUrl}/api/unsubscribe?t=${encodeURIComponent(unsubscribeToken)}`;
      const physicalAddress = getPhysicalAddress();

      const html = await renderDailyDigest({
        ...content,
        todayShows,
        upcomingShows,
        today: todayStr,
        appUrl,
        noRegionNudge: activeRegionRows.length === 0,
        unsubscribeUrl,
        physicalAddress,
      });

      const subject =
        todayShows.length > 0
          ? `Show day! ${todayShows.map((s) => s.headliner).join(', ')}`
          : lead
            ? `${lead === content.near[0] ? 'Just announced: ' : ''}${lead.title}`
            : `${upcomingShows.length} ${upcomingShows.length === 1 ? 'show' : 'shows'} this week`;

      const idempotencyKey = createHash('sha256')
        .update(`${user.userId}:${todayStr}`)
        .digest('hex')
        .slice(0, 32);

      if (!resend) {
        log.info(
          {
            event: 'notifications.digest.dry_run',
            userId: user.userId,
            ...counts,
          },
          'Would send digest (no Resend key)',
        );
        skipped++;
        continue;
      }

      // Resend's SDK resolves successfully even when the API rejects the
      // send (bounce, unverified domain, rate limit, …) — failure is signalled
      // via `result.error`, not by throwing. Without this guard we'd count
      // rejects as sent, update lastDigestSentAt, and the per-user
      // idempotency check above would then block tomorrow's send too.
      //
      // `idempotencyKey` is the second-arg option that Resend honours
      // for cross-request dedup (the prior `X-Entity-Ref-ID` header
      // was ignored — see `packages/jobs/src/health-check.ts:261` for
      // the same pattern). With it placed correctly, Resend dedupes
      // within a 24 h window even if pg-boss retries the digest job.
      //
      // List-Unsubscribe + List-Unsubscribe-Post is CAN-SPAM and
      // RFC 8058 one-click: Gmail / Apple Mail / Outlook surface the
      // "Unsubscribe" chip above the email body and POST the URL on
      // tap. See `apps/web/app/api/unsubscribe/route.ts`.
      const sendResult = await resend.emails.send(
        {
          from: getFromAddress(),
          to: user.email,
          subject,
          html,
          headers: {
            'List-Unsubscribe': `<mailto:unsubscribe@${(getFromAddress().match(/@([^>]+)/) ?? [undefined, 'showbook.app'])[1]}?subject=unsubscribe>, <${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        },
        { idempotencyKey },
      );

      if (sendResult.error) {
        log.error(
          {
            event: 'notifications.digest.send_failed',
            userId: user.userId,
            resendErrorName: sendResult.error.name,
            resendErrorMessage: sendResult.error.message,
          },
          'Resend rejected the digest send',
        );
        skipped++;
        continue;
      }

      await db
        .update(userPreferences)
        .set({ lastDigestSentAt: now, lastDigestDay: todayStr })
        .where(eq(userPreferences.userId, user.userId));

      await recordEmailsSent(1);
      sent++;
      log.info(
        {
          event: 'notifications.digest.sent',
          userId: user.userId,
          ...counts,
          resendId: sendResult.data?.id ?? null,
        },
        'Digest sent',
      );
    } catch (err) {
      log.error(
        { err, event: 'notifications.digest.failed', userId: user.userId },
        'Digest failed for user',
      );
      skipped++;
    }
  }

  return { sent, skipped };
}

// ── What the content rules need to know ────────────────────────────────

interface SaleAhead extends Sale {
  /** When we first knew a time for any of its sales. */
  knownAt: Date;
}

/** The next sale to open for each listing that has one ahead. */
async function salesAhead(now: Date): Promise<Map<string, SaleAhead>> {
  const rows = await db
    .select({ announcementId: performances.announcementId, kind: performanceSales.kind, name: performanceSales.name, startsAt: performanceSales.startsAt })
    .from(performanceSales)
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .where(and(isListed(), isNotNull(performances.announcementId), gt(performanceSales.startsAt, now)))
    .orderBy(asc(performanceSales.startsAt));
  const ids = [...new Set(rows.flatMap((row) => row.announcementId ?? []))];
  const known = ids.length === 0 ? [] : await db
    .select({
      announcementId: performances.announcementId,
      // A sale that got its time later has moved from nothing.
      at: sql<Date>`min(CASE WHEN ${performanceSales.movedAt} IS NOT NULL AND ${performanceSales.movedFrom} IS NULL
        THEN ${performanceSales.movedAt} ELSE ${performanceSales.firstSeenAt} END)`.mapWith(performanceSales.firstSeenAt),
    })
    .from(performanceSales)
    .innerJoin(performances, eq(performances.id, performanceSales.performanceId))
    .where(and(inArray(performances.announcementId, ids), isNotNull(performanceSales.startsAt)))
    .groupBy(performances.announcementId);
  const knownAt = new Map(known.map((row) => [row.announcementId, row.at]));
  const next = new Map<string, SaleAhead>();
  for (const { announcementId, startsAt, ...sale } of rows) {
    if (announcementId && startsAt && !next.has(announcementId)) {
      next.set(announcementId, { ...sale, startsAt, knownAt: knownAt.get(announcementId) ?? now });
    }
  }
  return next;
}

/** The listings with their own names for the venues and artists. The rows are shared by everyone, so these are copies. */
async function withOwnNames<L extends Listing>(userId: string, listings: readonly L[]): Promise<L[]> {
  if (listings.length === 0) return [];
  const venueNames = await loadVenueNameOverrides(db, userId, listings.map((a) => a.venueId));
  const artistNames = await loadPerformerNameOverrides(db, userId, [...new Set(listings.flatMap((a) => a.headlinerPerformerId ?? []))]);
  return listings.map((a) => ({
    ...a,
    venueName: venueNames.get(a.venueId) ?? a.venueName,
    headliner: (a.kind === 'concert' && a.headlinerPerformerId && artistNames.get(a.headlinerPerformerId)) || a.headliner,
  }));
}

/** What they watch or have tickets for already. */
async function savedListings(userId: string): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ id: performances.announcementId })
    .from(shows)
    .innerJoin(performances, isOfShow())
    .where(and(eq(shows.userId, userId), inArray(shows.state, ['watching', 'ticketed'])));
  return new Set(rows.flatMap((row) => row.id ?? []));
}

/** Shows they watch whose tickets open before tomorrow's email. */
async function openingsFor(userId: string, now: Date, listings: ReadonlyArray<Listing>): Promise<Opening[]> {
  const rows = await db
    .select({
      showId: shows.id, date: performances.localDate, announcementId: performances.announcementId,
      kind: performanceSales.kind, name: performanceSales.name, startsAt: performanceSales.startsAt,
    })
    .from(shows)
    .innerJoin(performances, isOnePerformance())
    .innerJoin(performanceSales, eq(performanceSales.performanceId, performances.id))
    .where(
      and(
        eq(shows.userId, userId), eq(shows.state, 'watching'), eq(shows.alertsMuted, false), isListed(),
        gt(performanceSales.startsAt, now), lte(performanceSales.startsAt, new Date(now.getTime() + DAY_MS)),
      ),
    )
    .orderBy(asc(performanceSales.startsAt));
  const waiting = new Set(rows.map((row) => row.announcementId));
  const named = await withOwnNames(userId, listings.filter((a) => waiting.has(a.id)));
  const first = new Map<string, Opening>();
  for (const { showId, date, announcementId, kind, name, startsAt } of rows) {
    const listing = named.find((a) => a.id === announcementId);
    if (listing && startsAt && !first.has(showId)) first.set(showId, { showId, date, listing, sale: { kind, name, startsAt } });
  }
  return [...first.values()];
}

/** Who they have seen, and the area most of their own shows are in. */
async function tasteOf(
  userId: string,
  regions: ReadonlyArray<RegionBbox & { id: string }>,
): Promise<Pick<NearReader, 'homeRegionId' | 'seenPerformerIds'>> {
  if (regions.length === 0) return { homeRegionId: null, seenPerformerIds: new Set() };
  const places = await db
    .select({ latitude: venues.latitude, longitude: venues.longitude })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .where(and(eq(shows.userId, userId), inArray(shows.state, ['past', 'ticketed'])));
  const seen = await db
    .selectDistinct({ performerId: showPerformers.performerId })
    .from(showPerformers)
    .innerJoin(shows, eq(shows.id, showPerformers.showId))
    .where(and(eq(shows.userId, userId), eq(shows.state, 'past'), wasThere()));
  const inRegion = (region: RegionBbox) =>
    places.filter((p) => p.latitude !== null && p.longitude !== null && isPointInAnyRegion(p.latitude, p.longitude, [region])).length;
  const [home] = regions.map((region) => ({ id: region.id, count: inRegion(region) })).sort((a, b) => b.count - a.count);
  return { homeRegionId: home && home.count > 0 ? home.id : null, seenPerformerIds: new Set(seen.map((row) => row.performerId)) };
}

// ── Phase 11 §15o — PredictedSetlistTile prefetch + spoiler-aware shape ──

interface DigestPrediction {
  /** Total predicted song count surfaced in the tile summary line. */
  songCount: number;
  /** 0-1 confidence — rendered as a percentage in the summary. */
  confidence: number;
  /** First 5 predicted song titles for the reveal path. */
  topTitles: string[];
  /** True when the algorithm flags the style as spoiler-prone (stable
   *  + theatrical). Honored when `setlistSpoilers === 'style_default'`. */
  spoilerBlurDefault: boolean;
}

export type SetlistSpoilersPref = 'always_blur' | 'never_blur' | 'style_default';

export interface PredictedSetlistTile {
  /** Summary line: "{N} song setlist predicted ({P}%)". Always shown. */
  summary: string;
  /** Reveal payload — empty when blur is on. */
  topTitles: string[];
  /** True when the tile shows the blur curtain instead of titles. */
  blurred: boolean;
}

/**
 * For each of today's shows, prefetch the stable predicted setlist so
 * the PredictedSetlistTile in the digest can render counts + top-5
 * (or blur the titles per the user's preference). Failures are
 * silent — the digest still ships with the standard headliner row.
 */
async function buildTodayPredictions(opts: {
  userId: string;
  showIds: string[];
  targetDate: string;
}): Promise<Map<string, DigestPrediction>> {
  const out = new Map<string, DigestPrediction>();
  if (opts.showIds.length === 0) return out;

  const headlinerRows = await db
    .select({
      showId: showPerformers.showId,
      performerId: showPerformers.performerId,
    })
    .from(showPerformers)
    .where(
      and(
        inArray(showPerformers.showId, opts.showIds),
        eq(showPerformers.role, 'headliner'),
      ),
    );
  const headlinerByShow = new Map<string, string>();
  for (const row of headlinerRows) {
    if (!headlinerByShow.has(row.showId)) {
      headlinerByShow.set(row.showId, row.performerId);
    }
  }

  for (const [showId, performerId] of headlinerByShow) {
    try {
      if (!(await planIncludesShow(db, opts.userId, showId))) continue;
      const result = await predictedSetlistCached({
        performerId,
        targetDate: opts.targetDate,
      });
      if (result.style === 'cold') continue;
      const top = result.core.slice(0, 5).map((s) => s.title);
      out.set(showId, {
        songCount: result.core.length + result.likely.length,
        confidence: result.confidence,
        topTitles: top,
        spoilerBlurDefault: result.spoilerBlurDefault,
      });
    } catch (err) {
      log.warn(
        {
          event: 'notifications.digest.prediction_failed',
          err,
          showId,
          performerId,
        },
        'prediction prefetch failed; digest tile skipped for this show',
      );
    }
  }
  return out;
}

/**
 * Apply the user's `setlistSpoilers` preference to a prediction and
 * produce the tile payload that renders in the digest. The renderer
 * always shows the summary line; only the title list is conditional.
 */
export function renderPredictedSetlistTile(opts: {
  prediction: DigestPrediction;
  setlistSpoilers: SetlistSpoilersPref;
}): PredictedSetlistTile {
  const { prediction, setlistSpoilers } = opts;
  const pct = Math.round(prediction.confidence * 100);
  const summary = `${prediction.songCount} song setlist predicted (${pct}%)`;
  const blurred =
    setlistSpoilers === 'always_blur' ||
    (setlistSpoilers === 'style_default' && prediction.spoilerBlurDefault);
  return {
    summary,
    topTitles: blurred ? [] : prediction.topTitles,
    blurred,
  };
}

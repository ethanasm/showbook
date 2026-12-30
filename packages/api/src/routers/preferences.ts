import { z } from 'zod';
import { eq, and, not, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from '../trpc';
import { userPreferences, userRegions } from '@showbook/db';
import { child } from '@showbook/observability';
import { enqueueIngestRegion } from '../job-queue';
import {
  isPointInRegion as sharedIsPointInRegion,
  type RegionBbox as SharedRegionBbox,
  entityLimit,
  entityLimitExceededError,
  InputMaxLength,
  RegionRadiusMiles,
  roundRegionCoordinate,
} from '@showbook/shared';

const log = child({ component: 'api.preferences' });

// ---------------------------------------------------------------------------
// Pure cleanup helper — unit-testable without DB
// ---------------------------------------------------------------------------

export interface AnnouncementCandidate {
  id: string;
  venueId: string;
  headlinerPerformerId: string | null;
  supportPerformerIds: string[] | null;
  venueLat: number | null;
  venueLng: number | null;
}

export type RegionBbox = SharedRegionBbox;

export function isVenueInBbox(lat: number, lng: number, region: RegionBbox): boolean {
  return sharedIsPointInRegion(lat, lng, region);
}

export function computePerformerAnnouncementsToDelete(
  candidates: AnnouncementCandidate[],
  allActiveRegions: RegionBbox[],
  allFollowedVenueIds: string[],
  unfollowedPerformerId: string,
  allFollowedPerformerIds: string[] = [],
): string[] {
  const followedVenueSet = new Set(allFollowedVenueIds);
  // Other performers (not the just-unfollowed one) that some user still
  // follows. If an announcement names any of them as headliner OR
  // support, it stays alive.
  const otherFollowedPerformers = new Set(
    allFollowedPerformerIds.filter((id) => id !== unfollowedPerformerId),
  );

  return candidates
    .filter((a) => {
      if (a.venueLat == null || a.venueLng == null) return false;
      if (followedVenueSet.has(a.venueId)) return false;
      if (allActiveRegions.some((r) => isVenueInBbox(a.venueLat!, a.venueLng!, r))) return false;
      if (a.headlinerPerformerId && otherFollowedPerformers.has(a.headlinerPerformerId)) return false;
      if (a.supportPerformerIds?.some((id) => otherFollowedPerformers.has(id))) return false;
      return true;
    })
    .map((a) => a.id);
}

/**
 * When the last user unfollows a venue, decide which of its announcements
 * to drop. Caller must have already confirmed nobody else follows the
 * venue. An announcement is preserved if its venue is inside any user's
 * active region, OR if its headliner is followed by any user.
 * Announcements whose venue has no coordinates are also preserved
 * (we can't tell whether they're inside any region).
 */
export function computeVenueUnfollowAnnouncementsToDelete(
  candidates: AnnouncementCandidate[],
  allActiveRegions: RegionBbox[],
  allFollowedPerformerIds: string[],
): string[] {
  const followedPerformerSet = new Set(allFollowedPerformerIds);

  return candidates
    .filter((a) => {
      if (a.venueLat == null || a.venueLng == null) return false;
      if (allActiveRegions.some((r) => isVenueInBbox(a.venueLat!, a.venueLng!, r))) return false;
      if (a.headlinerPerformerId && followedPerformerSet.has(a.headlinerPerformerId)) return false;
      if (a.supportPerformerIds?.some((id) => followedPerformerSet.has(id))) return false;
      return true;
    })
    .map((a) => a.id);
}

// ---------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------

const updatePreferencesSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  compactMode: z.boolean().optional(),
  emailNotifications: z.boolean().optional(),
  pushNotifications: z.boolean().optional(),
  // Phase 11 §15o — spoiler-blur preference applied across the
  // predicted-setlist tab AND the daily digest's PredictedSetlistTile.
  setlistSpoilers: z
    .enum(['always_blur', 'never_blur', 'style_default'])
    .optional(),
});

const addRegionSchema = z.object({
  cityName: z.string().min(1).max(InputMaxLength.regionCity),
  // Rounded here as well as on the phone, so that app versions that send the
  // exact position don't get it stored.
  latitude: z.number().min(-90).max(90).transform(roundRegionCoordinate),
  longitude: z.number().min(-180).max(180).transform(roundRegionCoordinate),
  radiusMiles: z.number().int().min(RegionRadiusMiles.min).max(RegionRadiusMiles.max),
});

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export const preferencesRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;

    // Fetch preferences, creating defaults if none exist
    let [preferences] = await ctx.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1);

    if (!preferences) {
      [preferences] = await ctx.db
        .insert(userPreferences)
        .values({ userId })
        .returning();
    }

    // Fetch all regions for this user
    const regions = await ctx.db
      .select()
      .from(userRegions)
      .where(eq(userRegions.userId, userId));

    return { preferences, regions };
  }),

  update: protectedProcedure
    .input(updatePreferencesSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const [preferences] = await ctx.db
        .insert(userPreferences)
        .values({ userId, ...input })
        .onConflictDoUpdate({
          target: userPreferences.userId,
          set: input,
        })
        .returning();

      return preferences;
    }),

  /**
   * Idempotent consent ack for the Gmail → Groq scan flow. The UI
   * gates the scan on a non-null `acceptedGmailScanAt`; first scan
   * shows a disclosure modal that fires this mutation on accept.
   * Subsequent scans skip the modal because the column is already
   * set. Repeat calls just refresh the timestamp.
   */
  acceptGmailScan: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const now = new Date();
    const [preferences] = await ctx.db
      .insert(userPreferences)
      .values({ userId, acceptedGmailScanAt: now })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { acceptedGmailScanAt: now },
      })
      .returning();
    return preferences;
  }),

  /**
   * The answer to "OK to use AI for this?", and the AI help switch in
   * Settings. No clears it, so the next use of an AI feature asks again.
   */
  setAiConsent: protectedProcedure
    .input(z.object({ accepted: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const acceptedAiAt = input.accepted ? new Date() : null;
      const [preferences] = await ctx.db
        .insert(userPreferences)
        .values({ userId, acceptedAiAt })
        .onConflictDoUpdate({ target: userPreferences.userId, set: { acceptedAiAt } })
        .returning();
      log.info(
        { event: 'ai.consent', userId, accepted: input.accepted },
        'User answered whether their data may go to the AI service',
      );
      return preferences;
    }),

  /**
   * Record that the user finished the mobile first-run wizard. The app
   * reads `completedOnboardingAt` back from `get` to skip the wizard
   * after a sign-out or reinstall. Keeps the first timestamp on repeat
   * calls.
   */
  completeOnboarding: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const now = new Date();
    const [preferences] = await ctx.db
      .insert(userPreferences)
      .values({ userId, completedOnboardingAt: now })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        // `excluded` rather than a bound `now`: postgres-js can't take a
        // Date param inside a raw `sql` template.
        set: {
          completedOnboardingAt: sql`coalesce(${userPreferences.completedOnboardingAt}, excluded.completed_onboarding_at)`,
        },
      })
      .returning();
    return preferences;
  }),

  addRegion: protectedProcedure
    .input(addRegionSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Enforce the cap under a per-user advisory lock so concurrent adds
      // can't each pass a stale count and land the user over the limit (a
      // plain SELECT-then-INSERT lets parallel calls race past it). Unlike a
      // follow (soft cap, deduped, no side effect), each region add enqueues a
      // Ticketmaster ingest job, so the burst is worth serializing. The xact
      // lock releases on commit or rollback. The key is a `user_regions:`-
      // prefixed hashtext, so at worst it shares a 32-bit slot with an
      // unrelated lock and serializes briefly — never a correctness issue.
      const region = await ctx.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${'user_regions:' + userId}))`,
        );

        const existing = await tx
          .select({ id: userRegions.id })
          .from(userRegions)
          .where(eq(userRegions.userId, userId));

        if (existing.length >= entityLimit('regions')) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: entityLimitExceededError('regions'),
          });
        }

        const [row] = await tx
          .insert(userRegions)
          .values({
            userId,
            cityName: input.cityName,
            latitude: input.latitude,
            longitude: input.longitude,
            radiusMiles: input.radiusMiles,
          })
          .returning();
        return row;
      });

      // Enqueue after commit so the ingest job never references a region that
      // a rolled-back transaction didn't actually create.
      const ingestJobId = await enqueueIngestRegion(region.id, { userId });

      return { ...region, ingestJobId };
    }),

  removeRegion: protectedProcedure
    .input(z.object({ regionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Verify ownership
      const [existing] = await ctx.db
        .select()
        .from(userRegions)
        .where(
          and(
            eq(userRegions.id, input.regionId),
            eq(userRegions.userId, userId)
          )
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Region not found',
        });
      }

      // Announcements are shared between users, so the database decides which
      // ones nobody needs any more: the user_regions delete trigger keeps any
      // that a show, a follow or an active region still uses
      // (announcement_has_preserver, migration 0026).
      await ctx.db
        .delete(userRegions)
        .where(eq(userRegions.id, input.regionId));

      return { success: true as const };
    }),

  toggleRegion: protectedProcedure
    .input(z.object({ regionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      // Verify ownership
      const [existing] = await ctx.db
        .select()
        .from(userRegions)
        .where(
          and(
            eq(userRegions.id, input.regionId),
            eq(userRegions.userId, userId)
          )
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Region not found',
        });
      }

      const [updated] = await ctx.db
        .update(userRegions)
        .set({ active: not(userRegions.active) })
        .where(eq(userRegions.id, input.regionId))
        .returning();

      // Re-activating a region should backfill announcements just like adding.
      if (updated.active && !existing.active) {
        await enqueueIngestRegion(updated.id, { userId });
      }

      return updated;
    }),
});

/**
 * Apple Music, for every account. The user's token arrives through the
 * connect page (`apps/web/app/connect/apple-music`), never from a client that
 * already has a session, except as the sealed claim the mobile app returns.
 */

import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { userAppleMusicSkippedArtists } from '@showbook/db';
import { child } from '@showbook/observability';
import { AppleMusicError } from '../apple-music';
import {
  appleMusicArtistsToFollow,
  appleMusicSetlistForShow,
  followArtistByName,
  listAppleMusicArtistsForImport,
  saveSongToAppleMusic,
} from '../apple-music-library';
import {
  createAppleMusicPlaylist,
  getExistingAppleMusicPlaylist,
} from '../apple-music-playlist';
import {
  disconnectAppleMusic,
  isAppleMusicConnected,
  persistAppleMusicToken,
} from '../apple-music-tokens';
import { mintConnectTicket, readConnectClaim } from '../connect-ticket';
import { importSelectedArtists } from '../import-shared';
import { enforceRateLimit } from '../rate-limit';
import { appleMusicProcedure, protectedProcedure, router } from '../trpc';

const log = child({ component: 'api.apple-music.router', provider: 'apple_music' });

const MINUTE_MS = 60_000;

const showInput = z.object({ showId: z.string().uuid() });
const playlistInput = z.object({
  showId: z.string().uuid(),
  kind: z.enum(['hype', 'heard']),
  performerId: z.string().uuid().optional(),
});

export const appleMusicRouter = router({
  /** `enabled` is false when the server has no Apple key or the user switched it off. */
  connectionStatus: protectedProcedure.query(async ({ ctx }) => {
    const enabled = ctx.access.appleMusic;
    return {
      enabled,
      connected: enabled && (await isAppleMusicConnected(ctx.session.user.id)),
    };
  }),

  /** A ticket for the connect page, which has no Showbook session on mobile. */
  startMobileConnect: appleMusicProcedure.mutation(({ ctx }) => {
    enforceRateLimit(`connect.ticket:${ctx.session.user.id}`, {
      max: 10,
      windowMs: MINUTE_MS,
    });
    return { ticket: mintConnectTicket('apple_music', ctx.session.user.id) };
  }),

  /** The other half: store what the connect page sent back to the app. */
  finishMobileConnect: appleMusicProcedure
    .input(z.object({ claim: z.string().min(1).max(8192) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`connect.finish:${userId}`, { max: 10, windowMs: MINUTE_MS });
      const userToken = readConnectClaim('apple_music', userId, input.claim);
      if (!userToken) {
        log.warn(
          { event: 'apple_music.connect.failed', reason: 'bad_claim', userId },
          'Apple Music connect claim refused',
        );
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'connect_expired' });
      }
      try {
        await persistAppleMusicToken(userId, userToken);
      } catch (err) {
        if (!(err instanceof AppleMusicError)) throw err;
        log.warn(
          { event: 'apple_music.connect.failed', reason: 'refused', userId, status: err.status },
          'Apple refused the Music User Token',
        );
        throw new TRPCError({ code: 'BAD_GATEWAY', message: 'apple_music_unavailable' });
      }
      return { ok: true as const };
    }),

  /** Not gated on the switch: someone who turned it off may still disconnect. */
  disconnect: protectedProcedure.mutation(async ({ ctx }) => {
    await disconnectAppleMusic(ctx.session.user.id);
    return { ok: true as const };
  }),

  existingPlaylist: protectedProcedure
    .input(playlistInput)
    .query(({ ctx, input }) =>
      getExistingAppleMusicPlaylist({ ...input, userId: ctx.session.user.id }),
    ),

  createPlaylist: appleMusicProcedure
    .input(playlistInput.extend({ replay: z.boolean().optional() }))
    .mutation(({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`apple-music.playlist:${userId}`, { max: 10, windowMs: MINUTE_MS });
      return createAppleMusicPlaylist({ ...input, userId });
    }),

  /** Backs both the library ring and the "discovered live" rail. */
  setlistInLibrary: appleMusicProcedure.input(showInput).query(({ ctx, input }) => {
    const userId = ctx.session.user.id;
    enforceRateLimit(`apple-music.library:${userId}`, { max: 30, windowMs: MINUTE_MS });
    return appleMusicSetlistForShow({ db: ctx.db, userId, showId: input.showId });
  }),

  saveSong: appleMusicProcedure
    .input(z.object({ songId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`apple-music.save:${userId}`, { max: 60, windowMs: MINUTE_MS });
      const result = await saveSongToAppleMusic({ db: ctx.db, userId, songId: input.songId });
      if (result !== 'ok') {
        throw new TRPCError({ code: 'NOT_FOUND', message: result });
      }
      return { ok: true as const };
    }),

  /** Library artists the user doesn't follow here yet, for the Discover rail. */
  artistsToFollow: appleMusicProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    enforceRateLimit(`apple-music.artists:${userId}`, { max: 20, windowMs: MINUTE_MS });
    return appleMusicArtistsToFollow(ctx.db, userId);
  }),

  /** `followed` is false only when Ticketmaster has no such artist. */
  followArtist: appleMusicProcedure
    .input(z.object({ name: z.string().trim().min(1).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`apple-music.follow:${userId}`, { max: 30, windowMs: MINUTE_MS });
      return { followed: await followArtistByName(ctx.db, userId, input.name) };
    }),

  skipArtist: appleMusicProcedure
    .input(z.object({ name: z.string().trim().min(1).max(300) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`apple-music.skip:${userId}`, { max: 60, windowMs: MINUTE_MS });
      await ctx.db
        .insert(userAppleMusicSkippedArtists)
        .values({ userId, artistName: input.name.toLowerCase() })
        .onConflictDoNothing();
      return { ok: true as const };
    }),

  /** A mutation because it makes many outside calls and must not refetch by itself. */
  listArtists: appleMusicProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    enforceRateLimit(`apple-music.list:${userId}`, { max: 5, windowMs: MINUTE_MS });
    const list = await listAppleMusicArtistsForImport(ctx.db, userId);
    log.info(
      {
        event: 'apple_music_import.list.success',
        userId,
        total: list.totalCount,
        resolved: list.resolvedCount,
        matched: list.artists.filter((a) => a.tmMatch).length,
      },
      'Apple Music artists listed',
    );
    return list;
  }),

  importArtists: appleMusicProcedure
    .input(
      z.object({
        artists: z
          .array(
            z.object({
              tmAttractionId: z.string().min(1),
              name: z.string().min(1).max(200),
              imageUrl: z.string().url().optional(),
              musicbrainzId: z.string().optional(),
            }),
          )
          .min(1)
          .max(500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      enforceRateLimit(`apple-music.import:${userId}`, { max: 3, windowMs: MINUTE_MS });
      const result = await importSelectedArtists(
        ctx.db,
        userId,
        input.artists,
        'apple_music',
      );
      log.info(
        {
          event: 'apple_music_import.import.success',
          userId,
          imported: result.imported.length,
          skipped: result.skipped.length,
        },
        'Apple Music import complete',
      );
      return result;
    }),
});

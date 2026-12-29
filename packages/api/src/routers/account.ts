import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import { accounts, users } from '@showbook/db';
import { revokeAppleAccount } from '../apple-auth';
import { router, protectedProcedure } from '../trpc';

const log = child({ component: 'api.account' });

/**
 * Account router.
 *
 * Today the only surface is `delete()` — GDPR-shaped self-service
 * account erasure. Cascade is owned by the `users` table FK chain
 * (migration 0022 declared ON DELETE CASCADE for every owning
 * relation), so the mutation just drops the user row and trusts
 * Postgres to wipe the dependent rows in one transaction.
 *
 * Sign-out is the caller's responsibility — the tRPC mutation can't
 * mutate cookies on the NextAuth session from this layer. The UI on
 * /preferences calls `signOut({ redirect: false })` immediately
 * after the mutation resolves and routes the browser to /signin.
 */
export const accountRouter = router({
  /**
   * The per-user feature switches (user-access.ts), for the clients to hide
   * the Gmail-import and Spotify entry points on an account that does not
   * have them. The server-side checks do not depend on this query.
   */
  access: protectedProcedure.query(async ({ ctx }) => {
    const [user] = await ctx.db
      .select({ playlistsPublic: users.appleMusicPlaylistsPublic })
      .from(users)
      .where(eq(users.id, ctx.session.user.id))
      .limit(1);
    return {
      gmail: ctx.access.gmail,
      spotify: ctx.access.spotify,
      appleMusic: ctx.access.appleMusic,
      // For the settings switches: a service that is off can be turned on.
      music: ctx.access.music,
      appleMusicPlaylistsPublic: user?.playlistsPublic === true,
    };
  }),

  /** The user's own switch for a music service. Off keeps the connection. */
  setMusicService: protectedProcedure
    .input(
      z.object({ service: z.enum(['spotify', 'appleMusic']), on: z.boolean() }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await ctx.db
        .update(users)
        .set(
          input.service === 'spotify'
            ? { spotifyOn: input.on }
            : { appleMusicOn: input.on },
        )
        .where(eq(users.id, userId));
      log.info(
        { event: 'account.music_service', userId, service: input.service, on: input.on },
        'Music service switched',
      );
      return { ok: true as const };
    }),

  /** Whether new Apple Music playlists are public. Ones already made don't change. */
  setAppleMusicPlaylistsPublic: protectedProcedure
    .input(z.object({ on: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await ctx.db
        .update(users)
        .set({ appleMusicPlaylistsPublic: input.on })
        .where(eq(users.id, userId));
      log.info(
        { event: 'account.apple_music_playlists_public', userId, on: input.on },
        'Apple Music playlist visibility switched',
      );
      return { ok: true as const };
    }),

  /**
   * Permanently delete the calling user's account and all owned data
   * (shows, setlists, media metadata, follows, integrations).
   *
   * The `confirmation` input is a literal "DELETE" string that the UI
   * collects via a typed-confirm modal. Validating it here is
   * defence-in-depth — a misclick from a future automation can't
   * trigger a delete just by hitting the endpoint with no payload.
   */
  delete: protectedProcedure
    .input(
      z.object({
        confirmation: z.literal('DELETE'),
      }),
    )
    .mutation(async ({ ctx }) => {
      const userId = ctx.session.user.id;

      // Best-effort existence check so the audit log can distinguish
      // a real delete from a no-op against a stale session.
      const existing = await ctx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (existing.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Account no longer exists',
        });
      }

      // Read before the cascade takes them.
      const appleAccounts = await ctx.db
        .select({ tokens: accounts.refresh_token })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.provider, 'apple')));

      // Cascade is owned by the FK chain — see migration 0022.
      const result = await ctx.db
        .delete(users)
        .where(eq(users.id, userId))
        .returning({ id: users.id });

      if (result.length === 0) {
        // Treat a missed delete as the same shape as "already gone"
        // so the client UX collapses both paths into one toast.
        log.warn(
          { event: 'account.delete.no_op', userId },
          'Delete returned zero rows — race with another delete?',
        );
        return { deleted: false } as const;
      }

      log.info(
        {
          event: 'auth.user_deleted',
          userId,
        },
        'User account deleted',
      );

      // Apple requires the sign-in itself to be revoked with the account.
      // After the delete, so a slow or failing call can't block it.
      await Promise.all(appleAccounts.map((a) => revokeAppleAccount(a.tokens, userId)));

      return { deleted: true } as const;
    }),
});

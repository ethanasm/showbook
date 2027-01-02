import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import { accounts, users } from '@showbook/db';
import { revokeAppleAccount } from '../apple-auth';
import { closeBilling } from '../billing/sync';
import { closeCostActor, reopenCostActor } from '../cost-actor';
import { enqueueCloseBilling } from '../job-queue';
import { keepLimitsOfDeletedUser } from '../limit-carryover';
import { keepUsedPass } from '../used-passes';
import { webBilling } from '../subscription';
import { router, protectedProcedure } from '../trpc';

const log = child({ component: 'api.account' });

/** So nobody pays for an account that no longer exists. Throws when it can't make sure. */
async function stopPaying(userId: string, stripeCustomer: string | null): Promise<void> {
  if (!webBilling()) {
    if (!stripeCustomer) return;
    log.error({ event: 'billing.close.not_configured', userId }, 'Deletion refused: Stripe is not set up here');
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: "We couldn't cancel your subscription, so the account wasn't deleted. Try again later.",
    });
  }
  try {
    await closeBilling(userId, stripeCustomer);
  } catch (err) {
    log.warn({ event: 'billing.close.deferred', userId, err }, 'Could not cancel now; queued');
    await enqueueCloseBilling(userId, stripeCustomer);
  }
}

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
 * after the mutation resolves and routes the browser to /.
 */
export const accountRouter = router({
  /**
   * The per-user feature switches (user-access.ts), for the clients to hide
   * the Gmail-import and Spotify entry points on an account that does not
   * have them. The server-side checks do not depend on this query.
   */
  access: protectedProcedure.query(({ ctx }) => {
    return {
      gmail: ctx.access.gmail,
      spotify: ctx.access.spotify,
      appleMusic: ctx.access.appleMusic,
      // For the settings switches: a service that is off can be turned on.
      music: ctx.access.music,
      // For apps from 2026-12-29 that still show a switch for this: always on.
      appleMusicPlaylistsPublic: true,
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

  /**
   * The removed "Make my playlists public" switch, for apps from 2026-12-29
   * that still show it. Turning it off fails, so the switch goes back to on
   * instead of promising private playlists. The website shows the message.
   */
  setAppleMusicPlaylistsPublic: protectedProcedure
    .input(z.object({ on: z.boolean() }))
    .mutation(({ input }) => {
      if (input.on) return { ok: true as const };
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'New Apple Music playlists are always public now. Reload the page.',
      });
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
        .select({ id: users.id, stripeCustomer: users.stripeCustomerId })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (existing.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Account no longer exists',
        });
      }

      await stopPaying(userId, existing[0]!.stripeCustomer);

      // Read before the cascade takes them.
      const appleAccounts = await ctx.db
        .select({ tokens: accounts.refresh_token })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.provider, 'apple')));

      // Cascade is owned by the FK chain — see migration 0022.
      closeCostActor(userId);
      const result = await ctx.db
        .transaction(async (tx) => {
          await keepLimitsOfDeletedUser(tx, userId);
          await keepUsedPass(tx, userId);
          return tx
            .delete(users)
            .where(eq(users.id, userId))
            .returning({ id: users.id, stripeCustomer: users.stripeCustomerId });
        })
        .catch((err: unknown) => {
          reopenCostActor(userId);
          throw err;
        });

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

      // Again, for a checkout started in another tab meanwhile. One paid after
      // this is cancelled when Stripe reports it (completeCheckout).
      const { stripeCustomer } = result[0]!;
      if (stripeCustomer) {
        await stopPaying(userId, stripeCustomer).catch((err: unknown) =>
          log.error({ event: 'billing.close.failed', userId, err }, 'Could not check for a late checkout'),
        );
      }

      // Apple requires the sign-in itself to be revoked with the account.
      // After the delete, so a slow or failing call can't block it.
      await Promise.all(appleAccounts.map((a) => revokeAppleAccount(a.tokens, userId)));

      return { deleted: true } as const;
    }),
});

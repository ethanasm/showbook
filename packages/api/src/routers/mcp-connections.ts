import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import { mcpOauthClients, mcpOauthGrants } from '@showbook/db';
import { router, protectedProcedure } from '../trpc';

const log = child({ component: 'api.mcp_connections' });

/**
 * "Connected apps" on Preferences: the MCP clients (Claude, Claude Code,
 * ...) the user has approved through the OAuth consent page. Revoking a
 * grant cuts off its access and refresh tokens at once, since token
 * authentication checks `mcp_oauth_grants.revoked_at`.
 */
export const mcpConnectionsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        id: mcpOauthGrants.id,
        clientName: mcpOauthClients.name,
        createdAt: mcpOauthGrants.createdAt,
        lastUsedAt: mcpOauthGrants.lastUsedAt,
      })
      .from(mcpOauthGrants)
      .innerJoin(mcpOauthClients, eq(mcpOauthClients.id, mcpOauthGrants.clientId))
      .where(and(eq(mcpOauthGrants.userId, ctx.session.user.id), isNull(mcpOauthGrants.revokedAt)))
      .orderBy(desc(mcpOauthGrants.createdAt));
    return rows;
  }),

  revoke: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const updated = await ctx.db
        .update(mcpOauthGrants)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(mcpOauthGrants.id, input.id),
            eq(mcpOauthGrants.userId, userId),
            isNull(mcpOauthGrants.revokedAt),
          ),
        )
        .returning({ id: mcpOauthGrants.id });
      if (updated.length === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Connection not found' });
      }
      log.info(
        { event: 'oauth.grant.revoked', userId, grantId: input.id, reason: 'user_disconnect' },
        'MCP connection revoked by user',
      );
      return { revoked: true } as const;
    }),
});

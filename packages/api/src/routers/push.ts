import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { pushConfigured } from '../push/apns';
import { registerDevice, revokeDevice } from '../push/devices';
import { protectedProcedure, router } from '../trpc';

const installationId = z.string().uuid();

export const pushRouter = router({
  register: protectedProcedure
    .input(z.object({ installationId, token: z.string().regex(/^[0-9a-f]{64,200}$/i).nullable(), sandbox: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      // The app asks this before it asks the person for permission.
      if (!pushConfigured()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
      await registerDevice(ctx.db, ctx.session.user.id, { ...input, timeZone: ctx.timeZone });
    }),

  /** Always there, so a phone can sign out after push was switched off. */
  revoke: protectedProcedure
    .input(z.object({ installationId }))
    .mutation(({ ctx, input }) => revokeDevice(ctx.db, ctx.session.user.id, input.installationId)),
});

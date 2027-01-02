/** Everything somebody follows, and which of them count on Free Logbook (`../active-follows.ts`). */

import { z } from 'zod';
import { listFollows, setActiveFollows } from '../active-follows';
import { protectedProcedure, router } from '../trpc';

const ids = z.array(z.string().uuid()).max(500);

export const followsRouter = router({
  list: protectedProcedure.query(({ ctx }) => listFollows(ctx.db, ctx.session.user.id)),

  setActive: protectedProcedure
    .input(z.object({ artistIds: ids, venueIds: ids }))
    .mutation(({ ctx, input }) => setActiveFollows(ctx.db, ctx.session.user.id, input)),
});

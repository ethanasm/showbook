/** News about who somebody follows (`../show-notices.ts`), one page each. Null while the screens are off. */

import { z } from 'zod';
import { showAlertsOn } from '../show-alerts';
import { getNotice } from '../show-notices';
import { protectedProcedure, router } from '../trpc';

export const noticesRouter = router({
  get: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(({ ctx, input }) => (showAlertsOn() ? getNotice(ctx.db, ctx.session.user.id, input.id) : null)),
});

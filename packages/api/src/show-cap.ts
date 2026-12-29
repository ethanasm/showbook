import { TRPCError } from '@trpc/server';
import { eq, sql } from 'drizzle-orm';
import { shows, type Database } from '@showbook/db';
import { InputMaxCount } from '@showbook/shared';

/** Refuse a new show once the user is at the (very generous) cap. Every path that
 * inserts a user's show calls it. */
export async function assertUnderShowCap(db: Pick<Database, 'select'>, userId: string): Promise<void> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(shows)
    .where(eq(shows.userId, userId));
  if ((row?.count ?? 0) >= InputMaxCount.shows) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `You can have at most ${InputMaxCount.shows} shows.`,
    });
  }
}

import { and, eq, isNull } from 'drizzle-orm';
import { showChanges, shows, showSchedules, type Database } from '@showbook/db';

/**
 * After a show is given another performance, or none: what was said about the
 * one it had isn't about it any more, also when both are on the same day.
 * Refund and delivery dates belong to a ticket and stay.
 */
export async function leavePerformance(tx: Pick<Database, 'update'>, showId: string): Promise<void> {
  await tx.update(shows).set({ ticketStatus: null }).where(and(eq(shows.id, showId), eq(shows.ticketStatus, 'cancelled')));
  await tx.update(showSchedules).set({ forDate: null, status: 'scheduled', startTime: null }).where(eq(showSchedules.showId, showId));
  await tx.update(showChanges).set({ seenAt: new Date() }).where(and(eq(showChanges.showId, showId), isNull(showChanges.seenAt)));
}

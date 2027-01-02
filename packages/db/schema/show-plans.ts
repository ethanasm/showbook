import { date, pgTable, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';
import { shows } from './shows';

/**
 * What somebody wrote down about the evening itself, which wins over what a
 * listing says. Whose it is, the show says. A start time that came from a
 * ticket stays in `shows.source_refs`.
 */
export const showPlans = pgTable('show_plans', {
  showId: uuid('show_id')
    .primaryKey()
    .references(() => shows.id, { onDelete: 'cascade' }),
  /** The day the times were given for: they don't carry over when the show moves. */
  forDate: date('for_date'),
  /** Times on the venue's clock. */
  doorsTime: time('doors_time'),
  /** A time earlier than the start is in the early hours of the next day. */
  endsTime: time('ends_time'),
  entrance: text('entrance'),
  entryNotes: text('entry_notes'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

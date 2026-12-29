import { date, index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { users } from './users';

// The UTC days a user was active: the source of the active-user counts in the
// `users.stats` log line. A date and nothing else, because the privacy page
// says so. Written by `noteUserActive` in packages/api/src/user-activity.ts.
export const userActivityDays = pgTable(
  'user_activity_days',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
  },
  (table) => [
    primaryKey({ name: 'user_activity_days_pkey', columns: [table.userId, table.day] }),
    index('user_activity_days_day_idx').on(table.day),
  ],
);

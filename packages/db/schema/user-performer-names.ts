import { index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';
import { performers } from './performers';

/**
 * Per-user performer name overrides ("aliases"). A user editing an artist's
 * name writes a row here instead of mutating the shared `performers.name`, so
 * the rename is visible only to them. Read paths COALESCE the override over
 * the canonical name (see `packages/api/src/performer-names.ts`).
 *
 * Mirrors `user_venue_names` exactly: before this table, `performers.rename`
 * wrote the shared `performers.name`, so any user with a stake in a performer
 * (a follow or a show) could rename that artist for everyone else who had the
 * same performer — cross-user vandalism of a shared catalog row.
 *
 * Both FKs cascade on delete: deleting a user drops their aliases, and the
 * `cleanup_orphaned_performer` path that removes an unreferenced performer
 * takes its aliases with it. The composite PK `(userId, performerId)` serves
 * every lookup (`WHERE user_id = ? AND performer_id IN (...)`); the index on
 * `performer_id` is there for the cascade when a performer is deleted.
 */
export const userPerformerNames = pgTable(
  'user_performer_names',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    performerId: uuid('performer_id')
      .notNull()
      .references(() => performers.id, { onDelete: 'cascade' }),
    customName: text('custom_name').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.performerId] }),
    index('user_performer_names_performer_idx').on(table.performerId),
  ]
);

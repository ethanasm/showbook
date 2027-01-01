import { index, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { performanceSales } from './performances';
import { shows } from './shows';

/** A sale somebody asked to be reminded of, on a show they watch. Whose it is, the show says. */
export const saleReminders = pgTable(
  'sale_reminders',
  {
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => performanceSales.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ name: 'sale_reminders_pkey', columns: [table.showId, table.saleId] }),
    index('sale_reminders_sale_idx').on(table.saleId),
  ],
);

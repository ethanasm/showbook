import { boolean, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { showNotices } from './notices';
import { performances } from './performances';
import { shows } from './shows';
import { users } from './users';

/**
 * A phone with the app on it, and whose it is now. One row per installation,
 * so signing in as somebody else on the same phone moves the row.
 */
export const pushDevices = pgTable(
  'push_devices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Made up by the app when it is installed. */
    installationId: uuid('installation_id').notNull(),
    /** Apple's address for it. Null when notifications are refused or the address died. */
    token: text('token'),
    /** Apple keeps development builds apart. */
    sandbox: boolean('sandbox').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('push_devices_installation_uq').on(table.installationId),
    uniqueIndex('push_devices_token_uq').on(table.token),
    index('push_devices_user_idx').on(table.userId),
  ],
);

/**
 * Something to tell one person, once: about a show they saved, or a notice
 * about one they haven't. Neither of the two: several notices at once. `dedupe_key` says what it
 * is about, so the same news queued twice is one row. Everything is checked
 * again when it is due; see packages/api/src/push/deliver.ts.
 */
export const pushNotifications = pgTable(
  'push_notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    showId: uuid('show_id').references(() => shows.id, { onDelete: 'cascade' }),
    noticeId: uuid('notice_id').references(() => showNotices.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['sale_soon', 'show_changed', 'show_cancelled', 'notice', 'notices', 'refund_soon', 'delivery_check'] }).notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    /** The performance and the revision of its schedule this was written for. */
    performanceId: uuid('performance_id').references(() => performances.id, { onDelete: 'cascade' }),
    performanceRevision: integer('performance_revision'),
    sendAt: timestamp('send_at', { withTimezone: true }).notNull(),
    /** Too late to be of use after this. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    status: text('status', { enum: ['pending', 'done', 'skipped'] }).notNull().default('pending'),
    /** Why it was skipped. */
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('push_notifications_dedupe_uq').on(table.userId, table.dedupeKey),
    index('push_notifications_due_idx').on(table.sendAt).where(sql`${table.status} = 'pending'`),
    index('push_notifications_show_idx').on(table.showId),
    index('push_notifications_notice_idx').on(table.noticeId),
    index('push_notifications_performance_idx').on(table.performanceId),
  ],
);

/** One notification to one phone. `accepted` means Apple took it, not that it was seen. */
export const pushDeliveries = pgTable(
  'push_deliveries',
  {
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => pushNotifications.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => pushDevices.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['sending', 'retry', 'accepted', 'failed'] }).notNull(),
    attempts: integer('attempts').notNull().default(1),
    /** While `sending`, when to give up on whoever is sending it. */
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull(),
    reason: text('reason'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ name: 'push_deliveries_pkey', columns: [table.notificationId, table.deviceId] }),
    index('push_deliveries_device_idx').on(table.deviceId),
  ],
);

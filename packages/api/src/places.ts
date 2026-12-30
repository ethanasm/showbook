import { sql, type SQL } from 'drizzle-orm';
import { users, userSubscriptions } from '@showbook/db';
import { billingMode } from './billing/mode';

/**
 * Whether an account takes one of the `SHOWBOOK_MAX_USERS` places, which are there to
 * limit what the app can cost. One the operator un-approved can't cost anything. Nor can
 * one without a subscription once it is sold for real, and people who only looked
 * mustn't keep out the ones who would pay. The few accounts that are free for good
 * aren't counted then either. A renewal has a day to arrive.
 */
export function takesPlace(): SQL<boolean> {
  if (billingMode() !== 'live') return sql<boolean>`${users.approved}`;
  return sql<boolean>`(${users.approved} AND EXISTS (
    SELECT 1 FROM ${userSubscriptions}
    WHERE ${userSubscriptions.userId} = ${users.id}
      AND ${userSubscriptions.expiresAt} > now() - interval '1 day'))`;
}

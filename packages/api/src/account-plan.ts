import { db } from '@showbook/db';
import { isDemoUserId } from '@showbook/shared';
import { billingMode } from './billing/mode';
import { getSubscriptionAccess } from './subscription';

export type AccountPlan = 'trial' | 'paid' | 'free' | 'demo';

/**
 * What kind of account a paid call was for, for the cost dashboard. `free` is
 * an account that never pays, which is every one while nothing is sold.
 * Undefined when it has no plan or can't be read: a log line must not fail the call.
 */
export async function accountPlan(userId: string): Promise<AccountPlan | undefined> {
  if (isDemoUserId(userId)) return 'demo';
  try {
    const access = await getSubscriptionAccess(db, userId);
    if (!access || access.state === 'included') return 'free';
    if (access.running.length === 0) return undefined;
    // Apple's test purchases on the live server.
    if (billingMode() === 'live' && access.running.every((sub) => sub.sandbox)) return 'free';
    return access.running.every((sub) => sub.isTrial) ? 'trial' : 'paid';
  } catch {
    return undefined;
  }
}

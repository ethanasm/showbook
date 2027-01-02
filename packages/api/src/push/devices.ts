/**
 * Which phones an account gets notifications on. The app registers after
 * sign-in and whenever Apple gives it a new address, and revokes at sign-out.
 */

import { and, eq, ne } from 'drizzle-orm';
import { pushDevices, userPreferences, type Database } from '@showbook/db';
import { isTimeZone } from '@showbook/shared';

export interface DeviceInput {
  installationId: string;
  /** Null when the person said no to notifications. */
  token: string | null;
  sandbox: boolean;
  /** Where the phone is, for quiet hours. */
  timeZone?: string | null;
}

/**
 * Says this phone belongs to this account now. Another account's claim on it
 * ends here, so nothing meant for them reaches whoever holds it.
 */
export async function registerDevice(db: Database, userId: string, { timeZone, ...device }: DeviceInput): Promise<void> {
  await db.transaction(async (tx) => {
    // Reinstalled: Apple can hand the same address to the new installation.
    if (device.token) {
      await tx
        .delete(pushDevices)
        .where(and(eq(pushDevices.token, device.token), ne(pushDevices.installationId, device.installationId)));
    }
    const [known] = await tx
      .select({ id: pushDevices.id, userId: pushDevices.userId })
      .from(pushDevices)
      .where(eq(pushDevices.installationId, device.installationId))
      .for('update');
    // A new row and not an update, so what was queued for the last account's
    // phone goes with it.
    if (known && known.userId !== userId) await tx.delete(pushDevices).where(eq(pushDevices.id, known.id));
    await tx
      .insert(pushDevices)
      .values({ userId, ...device })
      .onConflictDoUpdate({
        target: pushDevices.installationId,
        set: { userId, token: device.token, sandbox: device.sandbox, updatedAt: new Date() },
      });
    if (isTimeZone(timeZone)) {
      await tx
        .insert(userPreferences)
        .values({ userId, timeZone })
        .onConflictDoUpdate({ target: userPreferences.userId, set: { timeZone } });
    }
  });
}

/** Only its own account can revoke it. */
export async function revokeDevice(db: Database, userId: string, installationId: string): Promise<void> {
  await db
    .delete(pushDevices)
    .where(and(eq(pushDevices.userId, userId), eq(pushDevices.installationId, installationId)));
}

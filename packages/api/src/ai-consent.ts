/**
 * Whether a user agreed to their data going to the AI service (Groq, with
 * Langfuse recording the requests). Apple's guideline 5.1.2(i) requires
 * asking first. The clients ask; this is the check that holds when they
 * don't. Two separate answers, both on `user_preferences`:
 *
 * - `ai`: what they type, upload and save, and their daily email's opening.
 * - `gmail`: the ticket emails a Gmail scan reads.
 *
 * Email forwarding is its own yes: no address exists until it is turned on.
 */

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { userPreferences, type Database } from '@showbook/db';
import { AI_CONSENT_REQUIRED_MESSAGE, isDemoUserId } from '@showbook/shared';

export type AiConsentKind = 'ai' | 'gmail';

export async function hasAiConsent(
  db: Pick<Database, 'select'>,
  userId: string,
  kind: AiConsentKind = 'ai',
): Promise<boolean> {
  const [row] = await db
    .select({
      ai: userPreferences.acceptedAiAt,
      gmail: userPreferences.acceptedGmailScanAt,
    })
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1);
  return row?.[kind] != null;
}

export function aiConsentRequired(): TRPCError {
  return new TRPCError({ code: 'PRECONDITION_FAILED', message: AI_CONSENT_REQUIRED_MESSAGE });
}

/**
 * The demo account is shared and read-only, so a visitor's answer can't be
 * saved on it. The clients ask each visitor, keep the answer themselves and
 * send it with `parseChat`, the only AI call the demo may make.
 */
export async function assertAiConsent(
  db: Pick<Database, 'select'>,
  userId: string,
  kind: AiConsentKind,
): Promise<void> {
  if (isDemoUserId(userId) || (await hasAiConsent(db, userId, kind))) return;
  throw aiConsentRequired();
}

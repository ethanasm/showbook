import { NextResponse } from "next/server";
import { canUseApp } from "@showbook/api";
import { db } from "@showbook/db";

/**
 * The paywall for the plain API routes; tRPC has its own check in
 * `enforceAuth`. Call it once the user is known and return what it answers.
 * Null means carry on, which is always the case while the subscription is off.
 */
export async function subscriptionRefusal(userId: string): Promise<NextResponse | null> {
  if (await canUseApp(db, userId)) return null;
  return NextResponse.json({ error: "subscription_required" }, { status: 403 });
}

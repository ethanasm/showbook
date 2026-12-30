import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { needsSubscription } from "@showbook/shared";
import { auth } from "@/auth";
import { SubscriptionView } from "@/components/SubscriptionView";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Subscribe" };

/**
 * Where the app's layout sends an account that has to subscribe. It sits
 * outside the app so nothing else has to load, and keeps the ways out:
 * signing out, downloading your data and deleting the account.
 */
export default async function SubscribePage() {
  const session = await auth();
  if (!session) redirect("/signin");
  const caller = await getServerCaller();
  const status = await caller.subscription.status();
  if (!needsSubscription(status)) redirect("/home");
  await prefetch("subscription.status", undefined, async () => status);

  return (
    <Hydrate state={dehydrateState()}>
      <SubscriptionView paywall />
    </Hydrate>
  );
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SubscriptionView } from "@/components/SubscriptionView";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Subscription" };

export default async function SubscriptionPage() {
  const caller = await getServerCaller();
  const status = await caller.subscription.status();
  // Switched off, or doesn't apply to this account.
  if (!status) redirect("/preferences");
  await prefetch("subscription.status", undefined, async () => status);

  return (
    <Hydrate state={dehydrateState()}>
      <SubscriptionView />
    </Hydrate>
  );
}

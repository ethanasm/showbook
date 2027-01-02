import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { SubscriptionView } from "@/components/SubscriptionView";
import { refreshSubscription } from "@/lib/billing-return";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Subscription" };

export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<{
    updated?: string;
    show?: string | string[];
    checkout?: string | string[];
    compare?: string;
  }>;
}) {
  const { updated, show, checkout, compare } = await searchParams;
  // Back from Stripe's page, maybe having cancelled.
  if (updated) await refreshSubscription((await auth())?.user?.id);
  const caller = await getServerCaller();
  const status = await caller.subscription.status();
  const plan = status ? null : await caller.pass.status();
  // Switched off, or doesn't apply to this account.
  if (!status && !plan) redirect("/preferences");
  await prefetch("pass.status", undefined, async () => plan);
  await prefetch("subscription.status", undefined, async () => status);

  return (
    <Hydrate state={dehydrateState()}>
      <SubscriptionView
        showId={typeof show === "string" ? show : undefined}
        left={checkout === "cancelled" || checkout === "interrupted" ? checkout : undefined}
        compare={compare !== undefined}
      />
    </Hydrate>
  );
}

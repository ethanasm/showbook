import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SubscriptionReview } from "@/components/SubscriptionReview";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Review subscription" };

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  const { plan: period } = await searchParams;
  const caller = await getServerCaller();
  const plan = await caller.pass.status();
  // Switched off, or doesn't apply to this account.
  if (!plan) redirect("/preferences");
  await prefetch("subscription.status", undefined, async () => null);
  await prefetch("pass.status", undefined, async () => plan);

  return (
    <Hydrate state={dehydrateState()}>
      <SubscriptionReview period={period === "monthly" ? "monthly" : "yearly"} />
    </Hydrate>
  );
}

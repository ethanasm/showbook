import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RestorePurchases } from "@/components/PlanSubscription";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Restore purchases" };

export default async function Page() {
  const caller = await getServerCaller();
  const plan = await caller.pass.status();
  // Switched off, or doesn't apply to this account.
  if (!plan) redirect("/preferences");
  await prefetch("subscription.status", undefined, async () => null);
  await prefetch("pass.status", undefined, async () => plan);

  return (
    <Hydrate state={dehydrateState()}>
      <RestorePurchases />
    </Hydrate>
  );
}

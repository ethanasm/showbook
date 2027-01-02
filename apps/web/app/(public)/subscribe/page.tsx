import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { accessPolicyOn, getSubscriptionStatus } from "@showbook/api";
import { db } from "@showbook/db";
import { needsSubscription } from "@showbook/shared";
import { auth } from "@/auth";
import { ConfirmingPurchase } from "@/components/PlanSubscription";
import { SubscriptionView } from "@/components/SubscriptionView";
import { finishCheckout, refreshSubscription } from "@/lib/billing-return";
import { visitorCountry } from "@/lib/client-ip";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Subscribe" };

/**
 * Where the app's layout sends an account that has to subscribe. It sits
 * outside the app so nothing else has to load, and keeps the ways out:
 * signing out, downloading your data and deleting the account.
 */
export default async function SubscribePage({
  searchParams,
}: {
  searchParams: Promise<{
    session_id?: string | string[];
    updated?: string | string[];
    checkout?: string | string[];
  }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  // Back from Stripe's payment page.
  const { session_id: checkout, updated, checkout: left } = await searchParams;
  const finished =
    typeof checkout === "string" ? await finishCheckout(session.user.id, checkout) : "done";
  const confirming = finished === "confirming";
  // Back from Stripe's page for the card, maybe having fixed a failed payment.
  if (updated) await refreshSubscription(session.user.id);
  const status = await getSubscriptionStatus(
    db,
    session.user.id,
    visitorCountry(await headers()),
  );
  if (!status && accessPolicyOn()) {
    // With plans nobody is held here. They went to pay from that page, so back to it.
    if (confirming) return <ConfirmingPurchase />;
    const how = finished === "not_paid" ? "interrupted" : left === "cancelled" ? left : null;
    redirect(`/preferences/subscription${how ? `?checkout=${how}` : ""}`);
  } else if (!needsSubscription(status)) redirect("/home");
  await prefetch("subscription.status", undefined, async () => status);

  return (
    <Hydrate state={dehydrateState()}>
      <SubscriptionView paywall confirming={confirming} />
    </Hydrate>
  );
}

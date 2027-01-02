import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShowAlertsView } from "@/components/alerts/ShowAlertsView";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Show alerts" };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function ShowAlertsPage({ searchParams }: { searchParams: Promise<{ show?: string | string[] }> }) {
  const { show } = await searchParams;
  const showId = typeof show === "string" && UUID.test(show) ? show : null;
  const input = showId ? { showId } : undefined;
  const settings = await (await getServerCaller()).alerts.get(input);
  // The screens are off.
  if (!settings) redirect("/preferences");
  await prefetch("alerts.get", input, async () => settings);

  return (
    <Hydrate state={dehydrateState()}>
      <ShowAlertsView showId={showId} />
    </Hydrate>
  );
}

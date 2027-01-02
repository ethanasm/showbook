import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShowPass } from "@/components/ShowPass";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Free Pro Show Pass" };

/** `show` is the one to preview, `check` the saved ticket to look at. */
export default async function PassPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string | string[]; check?: string | string[]; from?: string }>;
}) {
  const { show, check, from } = await searchParams;
  const caller = await getServerCaller();
  const plan = await caller.pass.status();
  // Switched off, or doesn't apply to this account.
  if (!plan) redirect("/preferences");
  await prefetch("subscription.status", undefined, async () => null);
  await prefetch("pass.status", undefined, async () => plan);

  return (
    <Hydrate state={dehydrateState()}>
      <ShowPass
        show={typeof show === "string" ? show : undefined}
        check={typeof check === "string" ? check : undefined}
        fromShow={from === "show"}
      />
    </Hydrate>
  );
}

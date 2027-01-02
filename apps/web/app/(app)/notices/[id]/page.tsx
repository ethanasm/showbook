import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NoticeView } from "@/components/alerts/NoticeView";
import { Hydrate } from "@/lib/hydrate";
import { dehydrateState, getServerCaller, prefetch } from "@/lib/trpc-server";

export const metadata: Metadata = { title: "Show alert" };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function NoticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const caller = await getServerCaller();
  await prefetch("notices.get", { id }, () => caller.notices.get({ id }));

  return (
    <Hydrate state={dehydrateState()}>
      <NoticeView id={id} />
    </Hydrate>
  );
}

"use client";

import { useParams, useRouter } from "next/navigation";
import { useCatchUp, useReadTogether } from "@showbook/shared/hooks";
import { trpc } from "@/lib/trpc";
import { useOnline } from "@/lib/useOnline";
import { useScheduleRead } from "@/components/schedule";
import { ShowDetailTabsView } from "@/components/show-tabs";
import { Button, CenteredMessage } from "@/components/design-system";

export default function ShowDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const showId = params?.id ?? "";

  const detailQuery = trpc.shows.detail.useQuery(
    { showId },
    // Always read again on opening: the connection may have gone since.
    { enabled: Boolean(showId), staleTime: 0, refetchOnReconnect: false },
  );
  const gone = detailQuery.error?.data?.code === "NOT_FOUND";
  const page = useReadTogether(detailQuery, useScheduleRead(showId));
  const copy = useCatchUp({ id: showId, online: useOnline(), ...page });

  if (detailQuery.isLoading) {
    return <CenteredMessage>Loading show…</CenteredMessage>;
  }

  if (gone || !detailQuery.data) {
    return (
      <CenteredMessage tone="error">
        Couldn&apos;t load show.{" "}
        <Button variant="soft" onClick={() => router.push("/shows")}>
          Back to shows
        </Button>
      </CenteredMessage>
    );
  }

  const show = detailQuery.data;

  return (
    <ShowDetailTabsView
      show={show as Parameters<typeof ShowDetailTabsView>[0]["show"]}
      savedAt={page.savedAt}
      copy={copy}
    />
  );
}

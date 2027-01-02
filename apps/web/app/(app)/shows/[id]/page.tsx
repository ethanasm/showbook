"use client";

import { useParams, useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { ShowDetailTabsView } from "@/components/show-tabs";
import { Button, CenteredMessage } from "@/components/design-system";

export default function ShowDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const showId = params?.id ?? "";

  const detailQuery = trpc.shows.detail.useQuery(
    { showId },
    { enabled: Boolean(showId) },
  );

  if (detailQuery.isLoading) {
    return <CenteredMessage>Loading show…</CenteredMessage>;
  }

  if (detailQuery.error || !detailQuery.data) {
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
      savedAt={detailQuery.dataUpdatedAt}
    />
  );
}

"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { ticketDate } from "@showbook/shared";
import { Button, CenteredMessage } from "@/components/design-system";
import { MemoryForm } from "@/components/show-page";
import { getHeadliner } from "@/lib/show-accessors";
import { trpc } from "@/lib/trpc";
import "@/components/show-tabs/show-tabs.css";

/** Add a memory to a past show. */
export default function MemoryPage() {
  const showId = useParams<{ id: string }>()?.id ?? "";
  const router = useRouter();
  const detail = trpc.shows.detail.useQuery({ showId }, { enabled: Boolean(showId) });

  if (detail.isLoading) return <CenteredMessage>Loading show…</CenteredMessage>;
  if (!detail.data) {
    return (
      <CenteredMessage tone="error">
        Couldn&apos;t load show.{" "}
        <Button variant="soft" onClick={() => router.push("/shows")}>
          Back to shows
        </Button>
      </CenteredMessage>
    );
  }
  const show = detail.data;
  return (
    <div className="sd-page sp-memory-page">
      <Link href={`/shows/${showId}`} className="sd-back">
        <ArrowLeft size={18} aria-hidden="true" />
        Back
      </Link>
      <h1>Add a memory</h1>
      <h2>{getHeadliner(show)}</h2>
      <p className="sp-small">{ticketDate(show, { withYear: true })}</p>
      <MemoryForm
        show={show}
        onDone={() => {
          toast.success("Memory saved");
          router.push(`/shows/${showId}`);
        }}
      />
    </div>
  );
}

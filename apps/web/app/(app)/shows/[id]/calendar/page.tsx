import type { Metadata } from "next";
import { PrivateCalendar } from "@/components/schedule";

export const metadata: Metadata = { title: "Private calendar" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PrivateCalendar showId={(await params).id} />;
}

import type { Metadata } from "next";
import { CheckResale } from "@/components/schedule";

export const metadata: Metadata = { title: "Check resale" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CheckResale showId={(await params).id} />;
}

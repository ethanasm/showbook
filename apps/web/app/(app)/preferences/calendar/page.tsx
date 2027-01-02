import type { Metadata } from "next";
import { PrivateCalendar } from "@/components/schedule";

export const metadata: Metadata = { title: "Private calendar" };

export default function Page() {
  return <PrivateCalendar />;
}

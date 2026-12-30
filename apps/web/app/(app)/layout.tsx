import { redirect } from "next/navigation";
import { canUseApp } from "@showbook/api";
import { db } from "@showbook/db";
import { auth } from "@/auth";
import { AppShell } from "@/components/AppShell";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session) {
    redirect("/signin");
  }
  if (session.user?.id && !(await canUseApp(db, session.user.id))) {
    redirect("/subscribe");
  }

  return <AppShell user={session.user}>{children}</AppShell>;
}

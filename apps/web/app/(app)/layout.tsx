import { redirect } from "next/navigation";
import { canUseApp } from "@showbook/api";
import { db } from "@showbook/db";
import { auth } from "@/auth";
import { AppShell } from "@/components/AppShell";
import { SiteFooter } from "@/components/SiteFooter";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session) {
    redirect("/");
  }
  if (session.user?.id && !(await canUseApp(db, session.user.id))) {
    redirect("/subscribe");
  }

  return (
    <AppShell user={session.user} footer={<SiteFooter />}>
      {children}
    </AppShell>
  );
}

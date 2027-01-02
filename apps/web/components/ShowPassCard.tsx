"use client";

import Link from "next/link";
import { Eye, ShieldCheck, TicketCheck } from "lucide-react";
import { showPassCard } from "@showbook/shared";
import { passHref, PRO } from "@/components/pro-parts";
import { useSubscription } from "@/lib/useSubscription";

/**
 * The free pass on a show's own page. Nothing while Free, Pass and Pro are off,
 * which they are on the live site. Phone twin: `apps/mobile/components/ShowPassCard.tsx`.
 */
export function ShowPassCard({ showId, date, over }: { showId: string; date: string | null; over: boolean }) {
  const { plan } = useSubscription({ enabled: !over });
  const card = showPassCard(plan, { id: showId, date, over });
  if (!card) return null;
  const Icon = card.active ? ShieldCheck : Eye;
  return (
    <section className="pro pro-card" data-testid="show-pass-card">
      <h2 className="pro-card__title">
        {card.title}
        {card.active && <TicketCheck size={22} aria-hidden />}
      </h2>
      <p>{card.text}</p>
      <Link href={card.to === "pass" ? passHref({ show: showId, from: "show" }) : `${PRO}?show=${showId}`} className="pro-link">
        <Icon size={18} aria-hidden />
        {card.link}
      </Link>
    </section>
  );
}

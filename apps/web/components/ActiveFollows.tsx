"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus } from "lucide-react";
import { followsProblem, PLAN_WORDS } from "@showbook/shared";
import { Button } from "@/components/design-system/Button";
import { PRO, ProPage } from "@/components/pro-parts";
import { trpc } from "@/lib/trpc";

const KINDS = [
  { kind: "artists", title: "Artists" },
  { kind: "venues", title: "Venues" },
] as const;

/**
 * Which followed artists and venues Free Logbook keeps active after Pro.
 * Phone twin: `apps/mobile/app/active-follows.tsx`.
 */
export function ActiveFollows() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const follows = trpc.follows.list.useQuery(undefined, { refetchOnMount: "always" });
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const keep = trpc.follows.setActive.useMutation({
    // Said above the button, which a notification would cover.
    meta: { errorToast: false },
    onSuccess: async () => {
      await utils.invalidate();
      router.replace(PRO);
    },
  });
  const list = follows.data;
  const limits = list?.limits;
  // Until they touch it, what counts now.
  const chosen =
    picked ?? new Set(list ? [...list.artists, ...list.venues].filter((each) => each.active).map((each) => each.id) : []);
  const ids = (kind: "artists" | "venues") => (list?.[kind] ?? []).map((each) => each.id).filter((id) => chosen.has(id));
  const problem = limits && followsProblem({ artists: ids("artists").length, venues: ids("venues").length }, limits);
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  return (
    <ProPage
      title={PLAN_WORDS.followsTitle}
      intro={list && !limits ? "With Showbook Pro, everything you follow is active." : PLAN_WORDS.followsIntro}
      back={PRO}
      testId="active-follows"
    >
      {follows.error && !list && (
        <button type="button" className="pro-link" onClick={() => void follows.refetch()}>
          Couldn&apos;t load what you follow. Try again
        </button>
      )}
      {follows.isLoading && <p role="status">Loading…</p>}
      {limits && (
        <>
          {KINDS.filter(({ kind }) => list[kind].length > 0).map(({ kind, title }) => (
            <section key={kind} className="pro-card pro-answer" aria-label={title}>
              <h2 className="pro-card__title">
                {title}
                <span className="pro-count">
                  {ids(kind).length} of {limits[kind]}
                </span>
              </h2>
              {list[kind].map(({ id, name }) => {
                const on = chosen.has(id);
                const Icon = on ? Check : Plus;
                return (
                  <button key={id} type="button" className="pro-toggle" aria-pressed={on} onClick={() => toggle(id)}>
                    <Icon size={18} aria-hidden />
                    {name}
                  </button>
                );
              })}
            </section>
          ))}
          {(problem || keep.error) && (
            <p className="set-error" role="alert">
              {problem ?? "That didn't save. Your follows are as they were. Try again."}
            </p>
          )}
          <Button
            variant="accent"
            className="pro-wide"
            disabled={keep.isPending || !!problem}
            onClick={() => keep.mutate({ artistIds: ids("artists"), venueIds: ids("venues") })}
          >
            {PLAN_WORDS.followsKeep}
          </Button>
          <p className="pro-small">{PLAN_WORDS.followsNote}</p>
        </>
      )}
    </ProPage>
  );
}

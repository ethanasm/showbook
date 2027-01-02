"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, Bell, Settings } from "lucide-react";
import { NOTICE_PAGE } from "@showbook/shared";
import { Button, CenteredMessage } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { AlertNote } from "./AlertNote";
import "./alerts.css";

/** One piece of news about who you follow. Phone twin: `apps/mobile/app/notice/[id].tsx`. */
export function NoticeView({ id }: { id: string }) {
  const router = useRouter();
  const { data: notice, error, refetch } = trpc.notices.get.useQuery({ id });

  if (notice === undefined) {
    return (
      <CenteredMessage tone={error ? "error" : undefined}>
        {error ? (
          <>
            {NOTICE_PAGE.failed}{" "}
            <Button variant="soft" onClick={() => void refetch()}>
              Try again
            </Button>
          </>
        ) : (
          "Loading your alert…"
        )}
      </CenteredMessage>
    );
  }

  const words = notice?.words;
  return (
    <div className="al-page al-page--notice">
      <button
        type="button"
        className="al-link al-link--muted"
        onClick={() => (window.history.length > 1 ? router.back() : router.push("/discover"))}
      >
        <ArrowLeft size={18} aria-hidden="true" />
        Back
      </button>
      <h1>{NOTICE_PAGE.title}</h1>
      <section className="al-card" data-testid="notice">
        {words ? (
          <>
            <p className="al-kicker">{words.kicker}</p>
            <h2>{words.title}</h2>
            {words.text && <p className="al-line">{words.text}</p>}
            <p className={words.text ? "al-small" : "al-line"}>{words.where}</p>
            {words.note && <AlertNote icon={Bell} title={words.note.title} text={words.note.text} />}
            {words.why && <p className="al-small">{words.why}</p>}
          </>
        ) : (
          <>
            <h2>{notice ? notice.title : NOTICE_PAGE.gone}</h2>
            <p className="al-line">{notice ? NOTICE_PAGE.off : NOTICE_PAGE.goneText}</p>
          </>
        )}
        <Button
          variant="accent"
          className="al-main"
          href={
            notice?.showId
              ? `/shows/${notice.showId}`
              : words && notice?.announcementId
                ? `/discover?show=${notice.announcementId}`
                : "/discover"
          }
          data-testid="notice-open"
        >
          {words?.action ?? NOTICE_PAGE.discover}
        </Button>
        <a className="al-link" href="/preferences/alerts">
          <Settings size={18} aria-hidden="true" />
          {NOTICE_PAGE.manage}
        </a>
      </section>
    </div>
  );
}

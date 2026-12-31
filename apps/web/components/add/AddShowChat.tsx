"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { ImagePlus, Sparkles } from "lucide-react";
import { Button } from "@/components/design-system/Button";
import "./add.css";
import type { ChatParsedResult, TMResult } from "@/app/(app)/add/types";
import type { ChatFilledField } from "@/app/(app)/add/useAddShowForm";
import { isUpcomingDateHint, tmDateWindow } from "@/app/(app)/add/chat-tm-match";
import { describeChatFill, localIsoDate } from "@showbook/shared";
import { dailyLimitCopy, getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Set on a reply that reports a daily limit; rendered as the notice. */
  dailyLimit?: DailyLimitInfo;
}

/** An assistant reply for a daily-limit refusal (the notice, in the thread). */
function limitMessage(limit: DailyLimitInfo): ChatMessage {
  return { role: "assistant", content: dailyLimitCopy(limit).body, dailyLimit: limit };
}

// Tappable examples that teach the input format by showing it — same
// set the mobile chat composer uses.
const SUGGESTIONS = [
  "Phoebe Bridgers at the Greek 8/15 GA",
  "Hadestown at Walter Kerr Aug 14 8pm",
  "Tyler the Creator MSG Sep 22 sec 224",
];

const GREETING =
  'Describe a show you saw or have tickets for and I\'ll fill in the form. For example: "Wolf Parade at the Castro Feb 7, GA"';

type ParseChatMutation = ReturnType<typeof trpc.enrichment.parseChat.useMutation>;

interface AddShowChatProps {
  /** Asks before anything goes to the AI service; false means send nothing. */
  askAi: () => Promise<boolean>;
  parseChat: ParseChatMutation;
  festivalFlowPhase: string;
  onFestivalFile: (file: File) => Promise<void> | void;
  /** Imperative Ticketmaster event search keyed on the parsed headliner. */
  searchTMEvents: (args: {
    headliner: string;
    startDate?: string;
    endDate?: string;
  }) => Promise<TMResult[]>;
  /** Hands a picked TM event to the parent so it prefills the form. */
  onTmEventSelected: (result: TMResult, seatHint: string | null) => void;
  /** Writes a parse into the form; returns the fields it filled. */
  onParsed: (result: ChatParsedResult) => ChatFilledField[];
}

/**
 * The assistant's reply after a parse: what went into the form, and
 * what the user still has to do there.
 */
export function describeFill(
  result: ChatParsedResult,
  filled: ChatFilledField[],
  now: Date = new Date(),
): string {
  const has = (f: ChatFilledField) => filled.includes(f);
  return describeChatFill(
    {
      headliner: has("headliner") ? result.headliner ?? undefined : undefined,
      venue: has("venue") ? result.venue_hint ?? undefined : undefined,
      date: has("date") ? result.date_hint ?? undefined : undefined,
      seat: has("seat") ? result.seat_hint ?? undefined : undefined,
    },
    now,
  );
}

/**
 * Chat beside the Add form. It never saves on its own: each message is
 * parsed by `enrichment.parseChat` and written into the form through
 * `onParsed`, so the form stays the single record the user reviews and
 * saves. A 📎 attach button delegates a festival-poster file back to
 * the parent so the lineup picker is shared with the form.
 *
 * For shows the user is going to see, after the parse it searches
 * Ticketmaster for matching events and offers a "did you mean one of
 * these?" picker; choosing a match prefills the form from the event.
 * Past shows skip the lookup: Ticketmaster only lists upcoming events.
 *
 * Layout: on wide screens the page renders it as a full-height side
 * column; below that it docks at the bottom of the screen, collapsed
 * to the composer until the user sends something or opens the thread.
 * The `is-expanded` class drives that; the page's CSS decides whether
 * collapsing applies at the current width.
 */
export function AddShowChat({
  askAi,
  parseChat,
  festivalFlowPhase,
  onFestivalFile,
  searchTMEvents,
  onTmEventSelected,
  onParsed,
}: AddShowChatProps) {
  const chatFestivalFileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    { role: "assistant", content: GREETING },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [lastParsed, setLastParsed] = useState<ChatParsedResult | null>(null);
  const [tmMatches, setTmMatches] = useState<TMResult[] | null>(null);
  const [tmSearching, setTmSearching] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const busy = parseChat.isPending || tmSearching;
  // Each send gets a number; a reply that comes back after a newer send
  // is dropped instead of overwriting the newer fill.
  const sendSeqRef = useRef(0);
  // Read the latest callback when a reply lands, not the one from the
  // render that sent the message: the user may have changed the form
  // (e.g. the kind) while the parse was running.
  const onParsedRef = useRef(onParsed);
  useEffect(() => {
    onParsedRef.current = onParsed;
  }, [onParsed]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView?.({ block: "end" });
  }, [chatMessages, tmMatches, busy]);

  // Auto-grow the composer textarea to fit typed text or inserted
  // suggestion chips (capped at 120px to match add.css max-height).
  const syncInputHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 120;
    const contentHeight = el.scrollHeight;
    if (contentHeight > 0) {
      el.style.height = `${Math.min(contentHeight, maxHeight)}px`;
    }
    el.style.overflowY = contentHeight > maxHeight ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    syncInputHeight();
  }, [chatInput, syncInputHeight]);

  useEffect(() => {
    window.addEventListener("resize", syncInputHeight);
    return () => window.removeEventListener("resize", syncInputHeight);
  }, [syncInputHeight]);

  // iOS Safari doesn't shrink dvh for the on-screen keyboard, so a thread
  // capped in dvh alone pushes the chat header and the form off screen
  // while typing. The visible height feeds the cap in page.tsx instead.
  const [visibleHeight, setVisibleHeight] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setVisibleHeight(Math.round(vv.height));
    update();
    vv.addEventListener("resize", update);
    return () => vv.removeEventListener("resize", update);
  }, []);

  // Under 900 the chat is a sticky dock above the bottom bar. A field
  // moved into view by Tab must land above it, so the scroller's
  // scroll-padding tracks the dock: its height, its sticky offset and
  // the scroller's own bottom padding (sticky offsets count from inside
  // that padding).
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dock = rootRef.current?.closest<HTMLElement>(".add-assist");
    const scroller = dock?.closest<HTMLElement>(".app-shell__content");
    if (!dock || !scroller || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const style = getComputedStyle(dock);
      const scrollerPadding =
        parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
      // Not docked (900 and up, or a short window): only the scroller's
      // own padding, which clears the bottom bar where there is one.
      // Removing the property would leave the CSS fallback in force.
      const space =
        style.position === "sticky"
          ? dock.getBoundingClientRect().height +
            (parseFloat(style.bottom) || 0) +
            scrollerPadding +
            12
          : scrollerPadding + 12;
      scroller.style.setProperty("--add-dock-space", `${Math.ceil(space)}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(dock);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      scroller.style.removeProperty("--add-dock-space");
    };
  }, []);

  const handleChatSend = useCallback(async () => {
    if (busy || !chatInput.trim()) return;
    // On a no, the message stays in the box, unsent.
    if (!(await askAi())) return;
    const seq = ++sendSeqRef.current;

    const userMessage = chatInput.trim();
    setChatMessages((prev) => [...prev, { role: "user", content: userMessage }]);
    // Keep anything typed while the saved answer was loading.
    setChatInput((now) => (now === chatInput ? "" : now));
    setTmMatches(null);
    setExpanded(true);

    let result: ChatParsedResult;
    try {
      result = await parseChat.mutateAsync({ freeText: userMessage, clientToday: localIsoDate(), aiConsent: true });
    } catch (err) {
      if (seq !== sendSeqRef.current) return;
      const limit = getDailyLimit(err);
      setChatMessages((prev) => [
        ...prev,
        limit
          ? limitMessage(limit)
          : {
              role: "assistant",
              content:
                "Sorry, I had trouble understanding that. Could you try again with more details?",
            },
      ]);
      return;
    }

    if (seq !== sendSeqRef.current) return;
    setLastParsed(result);
    const filled = onParsedRef.current(result);
    setChatMessages((prev) => [
      ...prev,
      { role: "assistant", content: describeFill(result, filled) },
    ]);

    // Upcoming shows live in Ticketmaster's catalogue — past shows don't,
    // so the "did you mean one of these?" picker only runs when the
    // parsed date is today or later.
    if (result.headliner && isUpcomingDateHint(result.date_hint)) {
      const { startDate, endDate } = tmDateWindow(result.date_hint);
      setTmSearching(true);
      try {
        const matches = await searchTMEvents({
          headliner: result.headliner,
          startDate,
          endDate,
        });
        if (seq === sendSeqRef.current && matches.length > 0) {
          setTmMatches(matches);
          setChatMessages((prev) => [
            ...prev,
            {
              role: "assistant",
              content:
                "I also found these on Ticketmaster. Pick one to fill in the exact venue and lineup.",
            },
          ]);
        }
      } catch (err) {
        // TM lookup is best-effort; the form is already filled. A daily
        // limit is still worth saying, so the missing picker isn't a
        // silent "no matches".
        const limit = getDailyLimit(err);
        if (limit && seq === sendSeqRef.current) {
          setChatMessages((prev) => [...prev, limitMessage(limit)]);
        }
      } finally {
        setTmSearching(false);
      }
    }
  }, [askAi, busy, chatInput, parseChat, searchTMEvents]);

  const handleSelectMatch = useCallback(
    (match: TMResult) => {
      onTmEventSelected(match, lastParsed?.seat_hint ?? null);
      setTmMatches(null);
      setChatMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Filled in ${match.name}${match.venueName ? ` at ${match.venueName}` : ""}. Check the form, then save.`,
        },
      ]);
    },
    [onTmEventSelected, lastParsed],
  );

  const handleRejectMatches = useCallback(() => {
    setTmMatches(null);
    setChatMessages((prev) => [
      ...prev,
      { role: "assistant", content: "No problem. The form keeps what you told me." },
    ]);
  }, []);

  const handleChatFestivalFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || !(await askAi())) return;
      setExpanded(true);
      setChatMessages((prev) => [
        ...prev,
        { role: "user", content: `📎 ${file.name}` },
        { role: "assistant", content: "Reading poster — pick artists you saw…" },
      ]);
      await onFestivalFile(file);
    },
    [askAi, onFestivalFile],
  );

  const showSuggestions = chatMessages.length === 1 && !parseChat.isPending;

  return (
    <div
      ref={rootRef}
      className={`add-chat${expanded ? " is-expanded" : ""}`}
      data-testid="add-chat"
      style={
        visibleHeight === null
          ? undefined
          : ({ "--add-visible-h": `${visibleHeight}px` } as React.CSSProperties)
      }
    >
      <div className="add-chat__head">
        <h2 className="add-chat__title">
          <Sparkles size={20} aria-hidden="true" />
          Fill it in by chat
        </h2>
        <Button
          variant="soft"
          size="sm"
          className="add-chat__toggle"
          aria-expanded={expanded}
          aria-controls="add-chat-thread"
          data-testid="add-chat-toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Hide" : chatMessages.length > 1 ? "Show chat" : "How it works"}
        </Button>
      </div>

      <div
        className="add-chat__thread"
        id="add-chat-thread"
        role="log"
        aria-live="polite"
        aria-label="Chat"
        data-testid="add-chat-thread"
      >
        {chatMessages.map((msg, i) =>
          msg.dailyLimit ? (
            <DailyLimitNotice
              key={i}
              compact
              limit={msg.dailyLimit}
              hint={
                msg.dailyLimit.limit === "ticketmaster"
                  ? undefined
                  : "You can still fill in the form by hand."
              }
            />
          ) : (
            <div key={i} className={`add-chat__msg add-chat__msg--${msg.role}`}>
              {msg.content.split("\n").map((line, j) => (
                <div key={j}>{line || " "}</div>
              ))}
            </div>
          ),
        )}
        {busy && (
          <div className="add-chat__msg add-chat__msg--assistant add-chat__msg--busy">
            {tmSearching ? "Checking Ticketmaster..." : "Thinking..."}
          </div>
        )}

        {/* Ticketmaster "did you mean one of these?" picker */}
        {tmMatches && tmMatches.length > 0 && (
          <div className="add-chat__matches">
            {tmMatches.map((match) => (
              <button
                key={match.tmEventId}
                type="button"
                className="add-chat__match"
                onClick={() => handleSelectMatch(match)}
              >
                <b>{match.name}</b>
                <span>
                  {[match.venueName, match.venueCity, match.date]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            ))}
            <Button
              variant="soft"
              size="sm"
              onClick={handleRejectMatches}
              style={{ alignSelf: "flex-start" }}
            >
              None of these
            </Button>
          </div>
        )}
        <div ref={threadEndRef} />
      </div>

      {/* Example chips — until the first message goes out, show what a
          parseable sentence looks like. Clicking fills the composer so
          the user can edit before sending. */}
      {showSuggestions && (
        <div className="add-chat__chips">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setChatInput(s)}
              data-testid="chat-suggestion"
              className="add-chat__chip"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="add-chat__composer">
        <input
          ref={chatFestivalFileInputRef}
          type="file"
          accept="image/*,application/pdf"
          onChange={handleChatFestivalFileChange}
          hidden
        />
        <textarea
          ref={inputRef}
          aria-label="Describe your show"
          className="add-chat__input"
          placeholder="Describe your show…"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyDown={(e) => {
            // Enter while an IME is composing confirms the candidate, not the message.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleChatSend();
            }
          }}
          rows={1}
        />
        <button
          type="button"
          className="add-chat__attach"
          title="Attach a festival poster or schedule"
          aria-label="Attach a festival poster or schedule"
          onClick={() => chatFestivalFileInputRef.current?.click()}
          disabled={festivalFlowPhase === "extracting"}
        >
          <ImagePlus size={20} aria-hidden="true" />
        </button>
        <Button
          className="add-chat__send"
          onClick={handleChatSend}
          disabled={busy || !chatInput.trim()}
        >
          Send
        </Button>
      </div>
    </div>
  );
}

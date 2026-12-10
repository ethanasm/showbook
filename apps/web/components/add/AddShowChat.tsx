"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { sans } from "@/app/(app)/add/constants";
import type { ChatParsedResult, TMResult } from "@/app/(app)/add/types";
import type { ChatFilledField } from "@/app/(app)/add/useAddShowForm";
import { isUpcomingDateHint, tmDateWindow } from "@/app/(app)/add/chat-tm-match";
import { classifyShowDate, destinationName, localIsoDate, relativeDayLabel } from "@showbook/shared";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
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
  if (!result.headliner) {
    return "Who's playing? Tell me the artist or show name and I'll fill in the rest.";
  }
  const parts: string[] = [];
  if (filled.includes("headliner")) parts.push(result.headliner);
  if (filled.includes("venue") && result.venue_hint) parts.push(result.venue_hint);
  if (filled.includes("date") && result.date_hint) parts.push(result.date_hint);
  if (filled.includes("seat") && result.seat_hint) parts.push(`seat ${result.seat_hint}`);
  const lines = [`Filled in the form: ${parts.join(" · ")}.`];
  // Say where it lands, so a wrong year ("Feb 7" read as last February)
  // is caught before saving.
  const timing = filled.includes("date") && result.date_hint
    ? classifyShowDate(result.date_hint, now)
    : null;
  if (timing && result.date_hint) {
    const when = relativeDayLabel(result.date_hint, now);
    lines.push(`That's ${when}, so it goes to ${destinationName(timing)}.`);
  }
  if (filled.includes("venue")) lines.push("Pick the matching venue in the form.");
  if (!filled.includes("date")) lines.push("I didn't catch a date, so add that too.");
  lines.push("Check the rest, then save.");
  return lines.join(" ");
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
  parseChat,
  festivalFlowPhase,
  onFestivalFile,
  searchTMEvents,
  onTmEventSelected,
  onParsed,
}: AddShowChatProps) {
  const chatFestivalFileInputRef = useRef<HTMLInputElement>(null);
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

  const handleChatSend = useCallback(async () => {
    if (busy || !chatInput.trim()) return;
    const seq = ++sendSeqRef.current;

    const userMessage = chatInput.trim();
    setChatMessages((prev) => [...prev, { role: "user", content: userMessage }]);
    setChatInput("");
    setTmMatches(null);
    setExpanded(true);

    let result: ChatParsedResult;
    try {
      result = await parseChat.mutateAsync({ freeText: userMessage, clientToday: localIsoDate() });
    } catch {
      if (seq !== sendSeqRef.current) return;
      setChatMessages((prev) => [
        ...prev,
        {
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
      } catch {
        // TM lookup is best-effort; the form is already filled.
      } finally {
        setTmSearching(false);
      }
    }
  }, [busy, chatInput, parseChat, searchTMEvents]);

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
      if (!file) return;
      setExpanded(true);
      setChatMessages((prev) => [
        ...prev,
        { role: "user", content: `📎 ${file.name}` },
        { role: "assistant", content: "Reading poster — pick artists you saw…" },
      ]);
      await onFestivalFile(file);
    },
    [onFestivalFile],
  );

  const showSuggestions = chatMessages.length === 1 && !parseChat.isPending;

  return (
    <div
      className={`add-chat${expanded ? " is-expanded" : ""}`}
      data-testid="add-chat"
      style={
        visibleHeight === null
          ? undefined
          : ({ "--add-visible-h": `${visibleHeight}px` } as React.CSSProperties)
      }
    >
      <div className="add-chat__head">
        <span className="add-chat__title">✦ Fill it in by chat</span>
        <button
          type="button"
          className="add-chat__toggle"
          aria-expanded={expanded}
          aria-controls="add-chat-thread"
          data-testid="add-chat-toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Hide" : chatMessages.length > 1 ? "Show chat" : "How it works"}
        </button>
      </div>

      <div
        className="add-chat__thread"
        id="add-chat-thread"
        role="log"
        aria-live="polite"
        aria-label="Chat"
        data-testid="add-chat-thread"
      >
        {chatMessages.map((msg, i) => (
          <div
            key={i}
            style={{
              maxWidth: "88%",
              alignSelf: msg.role === "user" ? "flex-end" : "flex-start",
              padding: "10px 14px",
              borderRadius: 12,
              background: msg.role === "user" ? "var(--ink)" : "var(--surface)",
              color: msg.role === "user" ? "var(--bg)" : "var(--ink)",
              fontFamily: sans,
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            {msg.content.split("\n").map((line, j) => (
              <div key={j}>{line || " "}</div>
            ))}
          </div>
        ))}
        {busy && (
          <div style={{
            alignSelf: "flex-start",
            padding: "10px 14px",
            borderRadius: 12,
            background: "var(--surface)",
            color: "var(--muted)",
            fontFamily: sans,
            fontSize: 12.5,
          }}>
            {tmSearching ? "Checking Ticketmaster..." : "Thinking..."}
          </div>
        )}

        {/* Example pills — until the first message goes out, show what a
            parseable sentence looks like. Clicking fills the composer so
            the user can edit before sending. */}
        {showSuggestions && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setChatInput(s)}
                data-testid="chat-suggestion"
                className="add-chat__pill"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {/* Ticketmaster "did you mean one of these?" picker */}
        {tmMatches && tmMatches.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {tmMatches.map((match) => (
              <button
                key={match.tmEventId}
                type="button"
                onClick={() => handleSelectMatch(match)}
                style={{
                  padding: "11px 14px",
                  background: "var(--surface)",
                  border: `1px solid var(--rule-strong)`,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <div style={{ fontFamily: sans, fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>
                  {match.name}
                </div>
                <div style={{ fontFamily: sans, fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                  {[match.venueName, match.venueCity, match.date]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </button>
            ))}
            <button
              type="button"
              onClick={handleRejectMatches}
              style={{
                padding: "9px 14px",
                border: `1px solid var(--rule-strong)`,
                background: "transparent",
                color: "var(--ink)",
                fontFamily: sans,
                fontSize: 11.5,
                cursor: "pointer",
                alignSelf: "flex-start",
              }}
            >
              None of these
            </button>
          </div>
        )}
        <div ref={threadEndRef} />
      </div>

      <div className="add-chat__composer">
        <input
          ref={chatFestivalFileInputRef}
          type="file"
          accept="image/*,application/pdf"
          onChange={handleChatFestivalFileChange}
          style={{ display: "none" }}
        />
        <button
          type="button"
          title="Attach a festival poster or schedule"
          aria-label="Attach a festival poster or schedule"
          onClick={() => chatFestivalFileInputRef.current?.click()}
          disabled={festivalFlowPhase === "extracting"}
          style={{
            padding: "0 12px",
            background: "transparent",
            color: "var(--muted)",
            fontFamily: sans,
            fontSize: 15,
            border: `1px solid var(--rule-strong)`,
            cursor: festivalFlowPhase === "extracting" ? "wait" : "pointer",
            opacity: festivalFlowPhase === "extracting" ? 0.6 : 1,
            lineHeight: 1,
          }}
        >
          📎
        </button>
        <textarea
          aria-label="Describe your show"
          className="add-chat__input"
          style={{
            flex: 1,
            minWidth: 0,
            padding: "11px 14px",
            background: "var(--surface)",
            border: `1px solid var(--rule-strong)`,
            color: "var(--ink)",
            fontFamily: sans,
            outline: "none",
            resize: "none",
            minHeight: 44,
          }}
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
          style={{
            padding: "0 16px",
            background: "var(--ink)",
            color: "var(--bg)",
            fontFamily: sans,
            fontSize: 11.5,
            fontWeight: 500,
            border: "none",
            cursor: "pointer",
            opacity: busy || !chatInput.trim() ? 0.4 : 1,
          }}
          onClick={handleChatSend}
          disabled={busy || !chatInput.trim()}
        >
          Send
        </button>
      </div>
    </div>
  );
}

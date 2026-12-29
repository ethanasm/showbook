"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Music } from "lucide-react";
import { Button } from "@/components/design-system/Button";
import {
  APPLE_MUSIC_CONNECTED_KEY,
  forgetMusicKitLogin,
  loadMusicKit,
  type MusicKitInstance,
} from "@/lib/musickit";
import "@/components/preferences/settings.css";

const APP_RETURN_URL = "showbook://apple-music/connected";

const ERROR_COPY: Record<string, string> = {
  session_missing:
    "This link has expired. Go back to Showbook and start again from there.",
  not_enabled: "Apple Music isn't available on this account.",
  refused:
    "Apple didn't accept the sign-in. You need an active Apple Music subscription to connect.",
  unavailable: "Apple Music isn't answering right now. Try again in a moment.",
  canceled: "Apple Music wasn't connected. Try again when you're ready.",
};

type State =
  | { step: "loading" }
  | { step: "ready"; error?: string }
  | { step: "working" }
  | { step: "saving" }
  /** `retry`: Apple allowed it, and only saving the answer failed. */
  | { step: "failed"; error: string; retry?: boolean }
  | { step: "done"; returnUrl: string | null };

async function post(path: string, body: object): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("unavailable");
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "unavailable");
  }
  return data;
}

/**
 * Why Apple's window gave no token. `storefront`: it did, but Apple then
 * refused MusicKit's first call with it, and MusicKit signed out again.
 */
const failureOf = (err: unknown): string =>
  /storefront/i.test(String(err))
    ? "storefront"
    : /unauthorized/i.test(String(err))
      ? "no_answer"
      : "other";

/**
 * What this tab asked Apple for. Apple's window gets a copy of it when it
 * opens, and can come back to this page itself (see the effect below).
 */
const ATTEMPT_KEY = "showbook:apple-music-attempt";
const ATTEMPT_TTL_MS = 15 * 60_000;

function rememberAttempt(ticket: string | null): void {
  try {
    window.sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify({ ticket, at: Date.now() }));
  } catch {
    // Storage is blocked. Only the way back described above needs it.
  }
}

function readAttempt(): { ticket: string | null } | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(ATTEMPT_KEY) ?? "null") as {
      ticket?: unknown;
      at?: unknown;
    } | null;
    if (!saved || !(Date.now() - Number(saved.at) < ATTEMPT_TTL_MS)) return null;
    return { ticket: typeof saved.ticket === "string" ? saved.ticket : null };
  } catch {
    return null;
  }
}

function forgetAttempt(): void {
  try {
    window.sessionStorage.removeItem(ATTEMPT_KEY);
  } catch {
    // Storage is blocked, so nothing was kept.
  }
}

/** Whether another window finished connecting since `since`. */
function connectedElsewhere(since: number): boolean {
  try {
    return Number(window.localStorage.getItem(APPLE_MUSIC_CONNECTED_KEY)) >= since;
  } catch {
    return false;
  }
}

/** The user token in the base64 JSON that Apple's window comes back with. */
function readReturnedToken(hash: string): string | null {
  try {
    const answer = JSON.parse(atob(decodeURIComponent(hash))) as { musicUserToken?: unknown };
    return typeof answer.musicUserToken === "string" ? answer.musicUserToken : null;
  } catch {
    return null;
  }
}

const reasonOf = (err: unknown): string =>
  err instanceof Error && err.message in ERROR_COPY ? err.message : "unavailable";

export function ConnectAppleMusic() {
  const [state, setState] = useState<State>({ step: "loading" });
  const musicRef = useRef<MusicKitInstance | null>(null);
  const ticketRef = useRef<string | null>(null);
  /** One tap on Continue and every "Start again" after it. */
  const runRef = useRef<{ settled: boolean; startedAt: number } | null>(null);
  /** Apple's answer, kept until it is saved. */
  const tokenRef = useRef<string | null>(null);

  const finish = useCallback(async (userToken: string) => {
    const ticket = ticketRef.current;
    tokenRef.current = userToken;
    setState({ step: "saving" });
    try {
      const result = await post("/api/apple-music/connect", {
        ...(ticket ? { ticket } : {}),
        userToken,
      });
      tokenRef.current = null;
      forgetMusicKitLogin();
      forgetAttempt();
      try {
        window.localStorage.setItem(APPLE_MUSIC_CONNECTED_KEY, String(Date.now()));
      } catch {
        // Private mode. The other tab also checks when this window closes.
      }
      if (ticket) {
        const returnUrl = `${APP_RETURN_URL}?claim=${encodeURIComponent(String(result.claim))}`;
        setState({ step: "done", returnUrl });
        window.location.assign(returnUrl);
        return;
      }
      setState({ step: "done", returnUrl: null });
      window.setTimeout(() => window.close(), 400);
    } catch (err) {
      const reason = reasonOf(err);
      const error = ERROR_COPY[reason]!;
      if (reason === "unavailable") {
        setState({ step: "failed", error, retry: true });
        return;
      }
      tokenRef.current = null;
      setState(musicRef.current ? { step: "ready", error } : { step: "failed", error });
    }
  }, []);

  useEffect(() => {
    // Already saving an answer: in development React runs this twice.
    if (tokenRef.current) return;
    let live = true;
    // The ticket comes after the `#`, so it never reaches a server log. Keep it
    // and take it out of the address bar.
    const hash = window.location.hash.slice(1);
    if (hash) window.history.replaceState(null, "", window.location.pathname);
    const fromUrl = new URLSearchParams(hash).get("ticket");
    // Apple's window comes back here itself when it can't reach the page that
    // opened it, with its answer after the `#`. Only taken when this browser
    // tab asked for it: a link must not be able to connect someone else's
    // Apple Music.
    const attempt = fromUrl ? null : readAttempt();
    const returned = attempt && hash ? readReturnedToken(hash) : null;
    if (fromUrl) ticketRef.current = fromUrl;
    else if (returned && attempt) ticketRef.current = attempt.ticket;
    void (async () => {
      if (returned) {
        await finish(returned);
        return;
      }
      try {
        const ticket = ticketRef.current;
        const session = await post("/api/apple-music/session", ticket ? { ticket } : {});
        // A sign-in left by someone else on this browser must not be reused.
        forgetMusicKitLogin();
        musicRef.current = await loadMusicKit(String(session.developerToken));
        if (live) setState({ step: "ready" });
      } catch (err) {
        if (live) setState({ step: "failed", error: ERROR_COPY[reasonOf(err)]! });
      }
    })();
    return () => {
      live = false;
    };
  }, [finish]);

  /** For our logs, which otherwise show nothing when Apple's window fails. */
  const report = useCallback((failure: string) => {
    const ticket = ticketRef.current;
    void post("/api/apple-music/connect", { ...(ticket ? { ticket } : {}), failure }).catch(
      () => {},
    );
  }, []);

  const connect = useCallback(async () => {
    const music = musicRef.current;
    if (!music) return;
    // Starting again reuses Apple's window, and only the first attempt notices
    // it closing. So the first result from any of them settles the run.
    if (!runRef.current || runRef.current.settled) {
      runRef.current = { settled: false, startedAt: Date.now() };
    }
    const run = runRef.current;
    rememberAttempt(ticketRef.current);
    setState({ step: "working" });
    let userToken: string | undefined;
    let failure = "no_answer";
    try {
      // Opens Apple's window, so nothing may be awaited before it: browsers
      // only allow a popup straight from the tap.
      userToken = await music.authorize();
    } catch (err) {
      failure = failureOf(err);
    }
    if (run.settled) return;
    run.settled = true;
    if (!userToken) {
      if (connectedElsewhere(run.startedAt)) {
        setState({ step: "done", returnUrl: null });
        return;
      }
      report(failure);
      forgetAttempt();
      setState({ step: "ready", error: ERROR_COPY.canceled });
      return;
    }
    await finish(userToken);
  }, [finish, report]);

  return (
    <div className="connect-card" data-testid="connect-apple-music" data-step={state.step}>
      <h1 className="connect-card__title">
        {state.step === "done" ? "Apple Music is connected" : "Connect Apple Music"}
      </h1>
      {state.step === "done" ? (
        <>
          <p className="set-note">
            {state.returnUrl
              ? "Open Showbook to finish."
              : "You can close this window and go back to Showbook."}
          </p>
          {state.returnUrl && (
            // A plain link: next/link can't open an app.
            <a className="dbk-btn dbk-btn--ink dbk-btn--md" href={state.returnUrl}>
              Open Showbook
            </a>
          )}
        </>
      ) : (
        <>
          <p className="set-note">
            Apple will ask you to sign in and allow Showbook. That lets us make playlists
            and add songs you pick to your library, and check which artists and songs you
            already have. You need an Apple Music subscription.
          </p>
          {(state.step === "failed" || state.step === "ready") && state.error && (
            <p role="alert" className="set-error">
              {state.error}
            </p>
          )}
          {state.step === "failed" && state.retry && (
            <Button
              onClick={() => {
                if (tokenRef.current) void finish(tokenRef.current);
              }}
            >
              Try again
            </Button>
          )}
          {state.step !== "failed" && (
            <Button
              icon={<Music aria-hidden="true" />}
              onClick={() => void connect()}
              disabled={state.step !== "ready"}
            >
              {state.step === "working"
                ? "Waiting for Apple…"
                : state.step === "saving"
                  ? "Saving…"
                : state.step === "loading"
                  ? "Loading…"
                  : "Continue to Apple"}
            </Button>
          )}
          {state.step === "working" && (
            <>
              <p className="set-note">
                If Apple&apos;s window shows a problem, start again. You may not have to
                sign in a second time.
              </p>
              <Button
                variant="soft"
                onClick={() => {
                  report("restarted");
                  void connect();
                }}
              >
                Start again
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}

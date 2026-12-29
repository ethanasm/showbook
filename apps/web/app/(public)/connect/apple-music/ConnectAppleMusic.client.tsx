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
  | { step: "failed"; error: string }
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

const reasonOf = (err: unknown): string =>
  err instanceof Error && err.message in ERROR_COPY ? err.message : "unavailable";

export function ConnectAppleMusic() {
  const [state, setState] = useState<State>({ step: "loading" });
  const musicRef = useRef<MusicKitInstance | null>(null);
  const ticketRef = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    // The ticket comes after the `#`, so it never reaches a server log. Keep it
    // and take it out of the address bar.
    const fromUrl = new URLSearchParams(window.location.hash.slice(1)).get("ticket");
    if (fromUrl) {
      ticketRef.current = fromUrl;
      window.history.replaceState(null, "", window.location.pathname);
    }
    void (async () => {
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
  }, []);

  const connect = useCallback(async () => {
    const music = musicRef.current;
    if (!music) return;
    setState({ step: "working" });
    const ticket = ticketRef.current;
    const auth = ticket ? { ticket } : {};
    let userToken: string | undefined;
    let failure = "no_answer";
    try {
      // Opens Apple's window, so nothing may be awaited before it: browsers
      // only allow a popup straight from the tap.
      userToken = await music.authorize();
    } catch (err) {
      failure = failureOf(err);
    }
    if (!userToken) {
      // Our logs otherwise show nothing when Apple's window fails.
      void post("/api/apple-music/connect", { ...auth, failure }).catch(() => {});
      setState({ step: "ready", error: ERROR_COPY.canceled });
      return;
    }
    try {
      const result = await post("/api/apple-music/connect", { ...auth, userToken });
      forgetMusicKitLogin();
      if (ticket) {
        const returnUrl = `${APP_RETURN_URL}?claim=${encodeURIComponent(String(result.claim))}`;
        setState({ step: "done", returnUrl });
        window.location.assign(returnUrl);
        return;
      }
      setState({ step: "done", returnUrl: null });
      try {
        window.localStorage.setItem(APPLE_MUSIC_CONNECTED_KEY, String(Date.now()));
      } catch {
        // Private mode. The other tab also checks when this window closes.
      }
      window.setTimeout(() => window.close(), 400);
    } catch (err) {
      setState({ step: "ready", error: ERROR_COPY[reasonOf(err)] });
    }
  }, []);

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
          {state.step !== "failed" && (
            <Button
              icon={<Music aria-hidden="true" />}
              onClick={() => void connect()}
              disabled={state.step !== "ready"}
            >
              {state.step === "working"
                ? "Waiting for Apple…"
                : state.step === "loading"
                  ? "Loading…"
                  : "Continue to Apple"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

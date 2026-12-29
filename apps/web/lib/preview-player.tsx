"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

/**
 * Phase 9 of setlist-intelligence — single-stream preview player.
 *
 * One audio element per page. Tapping ▶ on row B stops row A. The 30-second
 * `previewUrl` plays via the shared `<audio>` element.
 *
 * The contract:
 *   - `play(handle)` — start a new row. If `handle.previewUrl` is null,
 *     calls onUnavailable; the row's
 *     UI should fall back to the disabled "no preview" tooltip state.
 *   - `stop()` — stop whatever's currently playing.
 *   - `currentTrackKey` — the `key` of the row that's playing (or null).
 *     Rows use this to flip the play glyph to the animated waveform.
 *
 * The provider deliberately holds zero React state in fast paths
 * (audio events) so the playback loop doesn't
 * thrash render. The single piece of state is `currentTrackKey`,
 * which fires once per row swap.
 */

export interface PreviewHandle {
  /**
   * Stable id for the row — usually `${showId}:${title.toLowerCase()}`.
   * The provider uses it to drive the active-row indicator and to
   * dedupe a tap on the row that's already playing.
   */
  key: string;
  /** 30s iTunes preview clip URL. Null when there is none. */
  previewUrl: string | null;
  /** Optional friendly label surfaced in logs / observability. */
  label?: string;
}

interface PreviewPlayerContextValue {
  /**
   * Begin playback for the given handle. Stops the previously-playing
   * row first (single-stream contract). When the row has no preview,
   * the optional
   * `onUnavailable` callback fires so the caller can surface a toast.
   */
  play: (
    handle: PreviewHandle,
    onUnavailable?: () => void,
  ) => Promise<void>;
  /** Stop the current row, if any. Idempotent. */
  stop: () => void;
  /**
   * iOS Safari requires `audio.play()` to be called synchronously
   * during a user gesture; once that succeeds, the element is
   * "user-activated" and later `play()` calls (e.g. after an async
   * resolve) are allowed without a fresh gesture. Call this from a
   * tap handler before any `await` when the play URL isn't known yet
   * — it loads a tiny silent source and plays/pauses it to unlock the
   * element. Idempotent; no-op after the first successful unlock.
   */
  prime: () => void;
  /** Currently-playing row's `key`, or null when idle. */
  currentTrackKey: string | null;
  /** True while the active row is loading or playing. */
  isPlaying: boolean;
}

/**
 * 44-byte zero-length PCM WAV. Decodes successfully on iOS Safari but
 * produces no audible output, so we can call `audio.play()` against it
 * during a user gesture purely to user-activate the element.
 */
const SILENT_WAV_DATA_URL =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";

const PreviewPlayerContext = createContext<PreviewPlayerContextValue | null>(
  null,
);

/**
 * Mount once per page (or app) — children render the rows that call
 * `usePreviewPlayer().play(...)`. SSR-safe: the audio element is
 * created on the first client play.
 */
export function PreviewPlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const primedRef = useRef(false);
  const [currentTrackKey, setCurrentTrackKey] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  // Lazy-create the audio element. Browsers throttle creation off the
  // main thread, so we wait until first play().
  const getAudio = useCallback((): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current;
    const el = new Audio();
    el.preload = "auto";
    // Intentionally NO crossOrigin attribute: iTunes preview URLs
    // (`https://audio-ssl.itunes.apple.com/...`) don't return
    // `Access-Control-Allow-Origin`, and a strict `crossOrigin =
    // "anonymous"` makes the browser treat them as tainted and reject
    // `.play()`. We only need to *hear* the audio — not feed it through
    // Web Audio / canvas / captureStream — so the same-origin-only
    // request the audio element makes by default is what we want.
    el.addEventListener("ended", () => {
      setCurrentTrackKey(null);
      setIsPlaying(false);
    });
    el.addEventListener("error", () => {
      setCurrentTrackKey(null);
      setIsPlaying(false);
    });
    el.addEventListener("pause", () => {
      // `pause` fires when we explicitly stop, when src changes, or
      // when playback ends. Drop isPlaying so the row glyph resets.
      setIsPlaying(false);
    });
    audioRef.current = el;
    return el;
  }, []);

  const prime = useCallback(() => {
    if (primedRef.current) return;
    const el = getAudio();
    primedRef.current = true;
    el.src = SILENT_WAV_DATA_URL;
    el.play()
      .then(() => el.pause())
      .catch(() => {
        // Element didn't unlock (autoplay still rejected, e.g. desktop
        // running with strict policy). Re-arm so the next user gesture
        // gets another shot.
        primedRef.current = false;
      });
  }, [getAudio]);

  const stop = useCallback(() => {
    const el = audioRef.current;
    if (el && !el.paused) {
      el.pause();
    }
    setCurrentTrackKey(null);
    setIsPlaying(false);
  }, []);

  const play = useCallback<PreviewPlayerContextValue["play"]>(
    async (handle, onUnavailable) => {
      // Tap on the row that's already playing → stop (toggle).
      if (currentTrackKey === handle.key) {
        stop();
        return;
      }

      // Stop previous playback (single-stream contract).
      stop();

      if (!handle.previewUrl) {
        onUnavailable?.();
        return;
      }

      const el = getAudio();
      el.src = handle.previewUrl;
      try {
        await el.play();
        setCurrentTrackKey(handle.key);
        setIsPlaying(true);
      } catch {
        // Autoplay rejected or src load failed.
        setCurrentTrackKey(null);
        setIsPlaying(false);
        onUnavailable?.();
      }
    },
    [currentTrackKey, getAudio, stop],
  );

  // Tear down audio on unmount so the provider can be remounted in
  // tests / route transitions without leaking the element.
  useEffect(() => {
    return () => {
      const el = audioRef.current;
      if (el) {
        el.pause();
        el.src = "";
      }
      audioRef.current = null;
    };
  }, []);

  const value = useMemo<PreviewPlayerContextValue>(
    () => ({
      play,
      stop,
      prime,
      currentTrackKey,
      isPlaying,
    }),
    [
      play,
      stop,
      prime,
      currentTrackKey,
      isPlaying,
    ],
  );

  return (
    <PreviewPlayerContext.Provider value={value}>
      {children}
    </PreviewPlayerContext.Provider>
  );
}

/**
 * Read-only access to the active row + the `play`/`stop` controls.
 * Throws when the provider isn't mounted so a missed provider in a
 * test or new page is loud rather than silent.
 */
export function usePreviewPlayer(): PreviewPlayerContextValue {
  const ctx = useContext(PreviewPlayerContext);
  if (!ctx) {
    throw new Error(
      "usePreviewPlayer must be used within a <PreviewPlayerProvider>",
    );
  }
  return ctx;
}

/**
 * Optional non-throwing variant for components that can render either
 * inside or outside the provider (e.g. the TrackPreview button is
 * used both on the show-page setlist rows AND on the discover rail).
 */
export function useMaybePreviewPlayer(): PreviewPlayerContextValue | null {
  return useContext(PreviewPlayerContext);
}

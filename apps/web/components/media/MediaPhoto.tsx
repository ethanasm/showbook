"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

/** Gives up on a photo after a minute, so one that hangs can't block the rest. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Photo took too long")), 60_000);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

// Each conversion decodes a full-size photo in memory, so a gallery of HEICs
// takes turns.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(() => withTimeout(task()));
  queue = run.catch(() => undefined);
  return run;
}

/** The original of a photo, converted to JPEG if it is HEIC. */
async function loadOriginal(assetId: string, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const res = await fetch(`/api/media/original/${assetId}`, { signal });
  if (!res.ok) throw new Error(`Photo unavailable (${res.status})`);
  const blob = await res.blob();
  const { heicTo, isHeic } = await import("heic-to");
  if (!(await isHeic(new File([blob], "photo", { type: blob.type })))) return blob;
  signal.throwIfAborted();
  return heicTo({ blob, type: "image/jpeg", quality: 0.85 });
}

const messageStyle: CSSProperties = {
  height: "100%",
  display: "grid",
  placeItems: "center",
  padding: 12,
  textAlign: "center",
  fontSize: "var(--fs-meta)",
  color: "var(--muted)",
};

/**
 * A photo in the gallery. Photos added on the website have ready-made sizes.
 * The phone app stores only the original, which this shows as it is where the
 * browser can (Safari draws HEIC) and converts where it can't.
 */
export function MediaPhoto({
  assetId,
  urls,
  style,
  className,
  alt = "",
  variant = "card",
  refreshing = false,
  onLoadError,
}: {
  assetId: string;
  urls: Record<string, string>;
  style?: CSSProperties;
  className?: string;
  alt?: string;
  variant?: "card" | "full";
  /** New links are on the way, so a failed photo is still loading. */
  refreshing?: boolean;
  /** Called when the browser can't load a photo's link. */
  onLoadError?: () => void;
}) {
  const sized =
    variant === "full"
      ? urls.full
      : (urls.card ?? urls.full ?? urls.thumb);
  const direct =
    variant === "full"
      ? (urls.full ?? urls.source ?? urls.card ?? urls.thumb)
      : (sized ?? urls.source);
  const imgRef = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<"direct" | "loading" | "converted" | "failed">("direct");
  const [converted, setConverted] = useState<string | null>(null);

  // The address that failed. Signed links expire after a few minutes, so a
  // refetch that brings a new one is worth another try.
  const [failedUrl, setFailedUrl] = useState<string>();
  if (state === "failed" && direct && failedUrl && direct !== failedUrl) setState("direct");

  const onError = () => {
    setFailedUrl(direct);
    onLoadError?.();
    setState((now) => {
      if (now === "loading") return now;
      return now === "direct" && !sized ? "loading" : "failed";
    });
  };

  // A server-rendered image can fail before React is listening.
  useEffect(() => {
    const img = imgRef.current;
    if (state === "direct" && img?.src && img.complete && img.naturalWidth === 0) onError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state !== "loading") return;
    const abort = new AbortController();
    inTurn(() => loadOriginal(assetId, abort.signal)).then(
      (blob) => {
        if (abort.signal.aborted) return;
        setConverted(URL.createObjectURL(blob));
        setState("converted");
      },
      () => {
        if (!abort.signal.aborted) setState("failed");
      },
    );
    return () => abort.abort();
  }, [state, assetId]);

  useEffect(() => () => {
    if (converted) URL.revokeObjectURL(converted);
  }, [converted]);

  const messageProps =
    variant === "full" ? { className: "media-lightbox__message" } : { style: messageStyle };
  if (state === "loading" || (state === "failed" && refreshing)) {
    return <div {...messageProps}>Loading photo…</div>;
  }
  const src = state === "converted" ? converted : direct;
  if (state === "failed" || !src) {
    return <div {...messageProps}>This photo can’t be shown</div>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={imgRef}
      src={src}
      alt={alt}
      loading={sized || variant === "full" ? undefined : "lazy"}
      className={className}
      style={style}
      onError={onError}
    />
  );
}

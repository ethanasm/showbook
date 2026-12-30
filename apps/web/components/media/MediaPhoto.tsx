"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

// Each conversion decodes a full-size photo in memory, so a gallery of HEICs
// takes turns.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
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
}: {
  assetId: string;
  urls: Record<string, string>;
  style?: CSSProperties;
}) {
  const sized = urls.card ?? urls.full ?? urls.thumb;
  const imgRef = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<"direct" | "loading" | "converted" | "failed">("direct");
  const [converted, setConverted] = useState<string | null>(null);

  const onError = () =>
    setState((now) => (now === "direct" && !sized && urls.source ? "loading" : "failed"));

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

  if (state === "loading") return <div style={messageStyle}>Loading photo…</div>;
  const src = state === "converted" ? converted : (sized ?? urls.source);
  if (state === "failed" || !src) {
    return <div style={messageStyle}>This photo can’t be shown</div>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={imgRef} src={src} alt="" loading="lazy" style={style} onError={onError} />
  );
}

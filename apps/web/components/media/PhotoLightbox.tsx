"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { MediaPhoto } from "./MediaPhoto";
import "./media.css";

export interface LightboxPhoto {
  id: string;
  urls: Record<string, string>;
  /** Which show the photo is from, where the page doesn't say so already. */
  label?: string;
}

interface PhotoLightboxProps {
  photos: LightboxPhoto[];
  activeIndex: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  /** The gallery is fetching new links for its photos. */
  refreshing?: boolean;
  /** A photo's link failed, most likely because it expired. */
  onLoadError?: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * Full-size photo viewer dialog. Renders in a portal over a dark scrim,
 * locks body scroll, traps keyboard focus, supports Escape to close and
 * ArrowLeft / ArrowRight when viewing a multi-photo gallery, and returns
 * focus to the thumbnail that opened it.
 */
export function PhotoLightbox({
  photos,
  activeIndex,
  onChangeIndex,
  onClose,
  refreshing,
  onLoadError,
}: PhotoLightboxProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const onChangeIndexRef = useRef(onChangeIndex);
  const [mounted, setMounted] = useState(false);
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document === "undefined"
      ? null
      : (document.activeElement as HTMLElement | null),
  );

  useEffect(() => {
    onCloseRef.current = onClose;
    onChangeIndexRef.current = onChangeIndex;
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const total = photos.length;
  const clampedIndex = Math.max(0, Math.min(activeIndex, total - 1));
  const active = photos[clampedIndex];

  useEffect(() => {
    if (!mounted) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dialog = dialogRef.current;
    const closeBtn = dialog?.querySelector<HTMLElement>(
      ".media-lightbox__close",
    );
    (closeBtn ?? dialog)?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, [mounted, opener]);

  // Global key listener as a fallback in case focus drifts outside the dialog.
  useEffect(() => {
    if (!mounted) return;
    function onWindowKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (total > 1 && e.key === "ArrowLeft") {
        e.preventDefault();
        onChangeIndexRef.current((clampedIndex - 1 + total) % total);
      } else if (total > 1 && e.key === "ArrowRight") {
        e.preventDefault();
        onChangeIndexRef.current((clampedIndex + 1) % total);
      }
    }
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [mounted, clampedIndex, total]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (e.key !== "Tab") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const list = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (list.length === 0) {
      e.preventDefault();
      dialog.focus();
      return;
    }
    const first = list[0]!;
    const last = list[list.length - 1]!;
    const current = document.activeElement;
    if (e.shiftKey && (current === first || current === dialog)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && current === last) {
      e.preventDefault();
      first.focus();
    }
  }

  if (!mounted || !active) return null;

  const hasMultiple = total > 1;
  const goPrev = () => onChangeIndex((clampedIndex - 1 + total) % total);
  const goNext = () => onChangeIndex((clampedIndex + 1) % total);

  return createPortal(
    <div
      className="media-lightbox"
      data-testid="photo-lightbox"
      onClick={(e) => {
        e.stopPropagation();
        onCloseRef.current();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={
          (hasMultiple ? `Photo ${clampedIndex + 1} of ${total}` : "Photo") +
          (active.label ? `: ${active.label}` : "")
        }
        tabIndex={-1}
        className="media-lightbox__dialog"
        onClick={(e) => {
          // The dark area beside the photo belongs to the dialog's layout, but
          // a click there means close, like the rest of the backdrop.
          const onBackdrop = (e.target as HTMLElement).matches(
            ".media-lightbox__dialog, .media-lightbox__stage, .media-lightbox__frame",
          );
          if (!onBackdrop) e.stopPropagation();
        }}
        onKeyDown={onKeyDown}
      >
        <div className="media-lightbox__bar">
          <div className="media-lightbox__caption">
            {hasMultiple && (
              <span className="media-lightbox__counter">
                {clampedIndex + 1} / {total}
              </span>
            )}
            {active.label && <span className="media-lightbox__label">{active.label}</span>}
          </div>
          <button
            type="button"
            className="media-lightbox__close"
            aria-label="Close photo viewer"
            data-testid="photo-lightbox-close"
            onClick={() => onCloseRef.current()}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>

        <div className="media-lightbox__stage">
          {hasMultiple && (
            <button
              type="button"
              className="media-lightbox__nav media-lightbox__nav--prev"
              aria-label="Previous photo"
              data-testid="photo-lightbox-prev"
              onClick={goPrev}
            >
              <ChevronLeft size={24} aria-hidden="true" />
            </button>
          )}
          <div className="media-lightbox__frame">
            <MediaPhoto
              key={active.id}
              assetId={active.id}
              urls={active.urls}
              variant="full"
              alt={active.label || "Show photo"}
              refreshing={refreshing}
              onLoadError={onLoadError}
              className="media-lightbox__img"
            />
          </div>
          {hasMultiple && (
            <button
              type="button"
              className="media-lightbox__nav media-lightbox__nav--next"
              aria-label="Next photo"
              data-testid="photo-lightbox-next"
              onClick={goNext}
            >
              <ChevronRight size={24} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

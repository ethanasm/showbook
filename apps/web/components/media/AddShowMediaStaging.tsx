"use client";

import { useEffect, useRef } from "react";
import { ImagePlus, Video } from "lucide-react";
import { Button } from "@/components/design-system/Button";
import "@/components/add/add.css";

export type StagedMediaItem = {
  id: string;
  file: File;
  kind: "photo" | "video";
  previewUrl: string;
  performerNames: string[];
};

const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";
const VIDEO_ACCEPT = "video/mp4";

function classify(file: File): "photo" | "video" | null {
  if (file.type.startsWith("image/")) return "photo";
  if (file.type.startsWith("video/")) return "video";
  const name = file.name.toLowerCase();
  if (name.endsWith(".heic") || name.endsWith(".heif")) return "photo";
  return null;
}

function isHeic(file: File): boolean {
  const type = file.type.toLowerCase();
  if (type === "image/heic" || type === "image/heif") return true;
  const name = file.name.toLowerCase();
  return name.endsWith(".heic") || name.endsWith(".heif");
}

const isHeicPhoto = (item: { kind: string; file: File }) => item.kind === "photo" && isHeic(item.file);

async function heicPreviewUrl(file: File): Promise<string> {
  const { heicTo } = await import("heic-to");
  const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.7 });
  return URL.createObjectURL(blob);
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function AddShowMediaStaging({
  staged,
  onChange,
  disabled,
  lineupNames = [],
}: {
  staged: StagedMediaItem[];
  onChange: (next: StagedMediaItem[]) => void;
  disabled?: boolean;
  lineupNames?: string[];
}) {
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const stagedRef = useRef(staged);
  stagedRef.current = staged;

  // The files outlive this list, which goes away when its section is closed or
  // the page is left and come back to. Their previews are made again.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const goneRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    const kept = stagedRef.current;
    if (kept.length > 0) {
      onChangeRef.current(
        kept.map((item) => ({ ...item, previewUrl: isHeicPhoto(item) ? "" : URL.createObjectURL(item.file) })),
      );
      previewHeics(kept.filter(isHeicPhoto));
    }
    return () => {
      goneRef.current = true;
      for (const item of stagedRef.current) URL.revokeObjectURL(item.previewUrl);
    };
  }, []);

  /** HEIC has to be converted first, so its preview arrives later. */
  function previewHeics(items: StagedMediaItem[]) {
    for (const { id, file } of items) {
      heicPreviewUrl(file)
        .then((url) => {
          const current = stagedRef.current;
          if (goneRef.current || !current.some((s) => s.id === id)) {
            URL.revokeObjectURL(url);
            return;
          }
          onChangeRef.current(current.map((s) => (s.id === id ? { ...s, previewUrl: url } : s)));
        })
        .catch(() => {
          // leave previewUrl empty; img will show broken icon, item still uploads
        });
    }
  }

  function addFiles(files: FileList | File[]) {
    const defaultPerformerNames =
      lineupNames.length === 1 && lineupNames[0] ? [lineupNames[0]] : [];
    const next: StagedMediaItem[] = [];
    for (const file of Array.from(files)) {
      const kind = classify(file);
      if (!kind) continue;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      next.push({
        id,
        file,
        kind,
        previewUrl: isHeicPhoto({ kind, file }) ? "" : URL.createObjectURL(file),
        performerNames: defaultPerformerNames,
      });
    }
    if (next.length === 0) return;
    onChange([...staged, ...next]);

    previewHeics(next.filter(isHeicPhoto));
  }

  function togglePerformer(id: string, name: string) {
    onChange(
      staged.map((s) => {
        if (s.id !== id) return s;
        const has = s.performerNames.includes(name);
        return {
          ...s,
          performerNames: has
            ? s.performerNames.filter((n) => n !== name)
            : [...s.performerNames, name],
        };
      }),
    );
  }

  function removeItem(id: string) {
    const item = staged.find((s) => s.id === id);
    if (item) URL.revokeObjectURL(item.previewUrl);
    onChange(staged.filter((s) => s.id !== id));
  }

  return (
    <div data-testid="add-show-media-staging" className="add-media">
      <div className="add-media__drop">
        <span className="add-media__drop-text">
          <ImagePlus size={20} aria-hidden="true" />
          Optional. Files upload after the show is saved. JPEG/PNG/HEIC photos and MP4 videos.
        </span>
        <div className="add-media__actions">
          <Button
            variant="ink"
            size="sm"
            icon={<ImagePlus size={16} aria-hidden="true" />}
            disabled={disabled}
            onClick={() => photoInputRef.current?.click()}
          >
            Photo
          </Button>
          <Button
            variant="soft"
            size="sm"
            icon={<Video size={16} aria-hidden="true" />}
            disabled={disabled}
            onClick={() => videoInputRef.current?.click()}
          >
            Video
          </Button>
          <input
            ref={photoInputRef}
            data-testid="add-show-photo-input"
            type="file"
            multiple
            accept={PHOTO_ACCEPT}
            hidden
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              if (photoInputRef.current) photoInputRef.current.value = "";
            }}
          />
          <input
            ref={videoInputRef}
            data-testid="add-show-video-input"
            type="file"
            multiple
            accept={VIDEO_ACCEPT}
            hidden
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              if (videoInputRef.current) videoInputRef.current.value = "";
            }}
          />
        </div>
      </div>

      {staged.length > 0 && (
        <div data-testid="add-show-staged-list" className="add-media__list">
          {staged.map((item) => (
            <div key={item.id} className="add-media__item">
              <div className="add-media__item-head">
                <span className="add-media__name" title={item.file.name}>
                  {item.file.name} · {formatBytes(item.file.size)}
                </span>
                <Button
                  variant="soft"
                  size="sm"
                  aria-label={`Remove media ${item.file.name}`}
                  onClick={() => removeItem(item.id)}
                >
                  Remove
                </Button>
              </div>
              {lineupNames.length > 1 && (
                <div
                  data-testid="add-show-staged-tags"
                  className="add-media__tags"
                  role="group"
                  aria-label={`Who is in ${item.file.name}`}
                >
                  {lineupNames.map((name) => {
                    const checked = item.performerNames.includes(name);
                    return (
                      <button
                        key={name}
                        type="button"
                        className="add-media__tag"
                        aria-pressed={checked}
                        onClick={() => togglePerformer(item.id, name)}
                      >
                        {checked ? "✓ " : "+ "}{name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function StagedMediaPreview({ staged }: { staged: StagedMediaItem[] }) {
  return (
    <div className="add-thumbs">
      {staged.slice(0, 6).map((item) => (
        <div key={item.id} className="add-thumb">
          {item.kind === "photo" ? (
            item.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.previewUrl} alt="" />
            ) : (
              <span>Decoding…</span>
            )
          ) : (
            <video src={item.previewUrl} muted preload="metadata" />
          )}
        </div>
      ))}
    </div>
  );
}

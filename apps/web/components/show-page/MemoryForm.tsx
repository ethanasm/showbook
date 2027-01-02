"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ImagePlus, StickyNote, X } from "lucide-react";
import { toast } from "sonner";
import { InputMaxLength, type Memory } from "@showbook/shared";
import { Button, Field } from "@/components/design-system";
import { uploadPhotoForShow } from "@/components/media";
import { trpc } from "@/lib/trpc";

interface Chosen {
  id: number;
  file: File;
  preview: string;
  /** Sent, but not confirmed yet. */
  assetId?: string;
}

/**
 * Photos and a few words for a past show. The note already there stays as it
 * is and the new words go below it. What failed stays in the form, and what was
 * saved isn't sent again.
 */
export function MemoryForm({ show, onDone }: { show: { id: string; notes: string | null }; onDone: () => void }) {
  const utils = trpc.useUtils();
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<Chosen[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  // Kept while the same words are tried again, so they are only added once.
  const memory = useRef<Memory | null>(null);
  // Saving carries on if the person leaves, but nothing pulls them back.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const addMemory = trpc.shows.addMemory.useMutation({ meta: { errorToast: false } });
  const createIntent = trpc.media.createUploadIntent.useMutation({ meta: { errorToast: false } });
  const completeUpload = trpc.media.completeUpload.useMutation({ meta: { errorToast: false } });
  const deleteMedia = trpc.media.delete.useMutation({
    meta: { errorToast: false },
    onSettled: refresh,
    onError: () => toast.error("That photo may still be on your show. Check its photos."),
  });
  const saving = status !== null;
  // The words are in, or there were none: only photos are left to send.
  const retry = failed !== null && photos.length > 0 && !text.trim();

  const previews = useRef(new Set<string>());
  useEffect(() => {
    const made = previews.current;
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function choose(files: FileList | null) {
    const added = [...(files ?? [])].map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { id: nextId.current++, file, preview };
    });
    setPhotos((was) => [...was, ...added]);
    setFailed(null);
    if (input.current) input.current.value = "";
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const words = text.trim();
    if (!words && photos.length === 0) {
      setFailed("Add a photo or a note.");
      return;
    }
    setFailed(null);
    setStatus("Saving…");
    try {
      if (words) {
        const before = memory.current;
        if (before && before.text !== words) {
          const first = await landed(before.id);
          // Keep asking about the first words until somebody can say.
          if (first === null) throw new Error("no answer");
          if (first) {
            memory.current = null;
            setFailed("What you wrote first was saved after all. Save again to add this below it.");
            setStatus(null);
            return;
          }
        }
        if (before?.text !== words) memory.current = { id: crypto.randomUUID(), text: words };
        await addMemory.mutateAsync({ showId: show.id, ...memory.current! }).then(keep, async (err: unknown) => {
          // No answer isn't a refusal: it may have been saved.
          if ((err as { data?: unknown } | null)?.data || !(await landed(memory.current!.id))) throw err;
        });
        memory.current = null;
        setText("");
      }
    } catch (err) {
      const reason = addMemoryProblem(err);
      setFailed(reason ?? "Couldn't save. What you wrote is still here, so try again.");
      setStatus(null);
      if (!here.current) toast.error("Your memory wasn't saved.");
      return;
    }
    for (const photo of photos) {
      try {
        await uploadPhotoForShow({
          showId: show.id,
          file: photo.file,
          createIntent: (args) => createIntent.mutateAsync(args),
          completeUpload: (args) => completeUpload.mutateAsync(args),
          sent: photo.assetId,
          onSent: (assetId) => setPhotos((was) => was.map((p) => (p.id === photo.id ? { ...p, assetId } : p))),
          onStatus: (next) => setStatus(next ?? "Saving…"),
        });
        setPhotos((was) => was.filter((p) => p.id !== photo.id));
      } catch (err) {
        const why = err instanceof Error && /limit|quota|full/i.test(err.message) ? ` ${err.message}` : "";
        setFailed(`${words ? "Your note is saved. " : ""}A photo didn't upload.${why} Try again or remove it.`);
        setStatus(null);
        if (!here.current) toast.error("A photo didn't upload.");
        refresh();
        return;
      }
    }
    refresh();
    if (here.current) onDone();
  }

  function keep({ notes, memoryIds }: { notes: string | null; memoryIds: string[] }) {
    utils.shows.detail.setData({ showId: show.id }, (prev) => (prev ? { ...prev, notes, memoryIds } : prev));
  }

  /** Whether the show has this memory by now. Null when that can't be asked either. */
  async function landed(id: string): Promise<boolean | null> {
    const now = await utils.client.shows.detail.query({ showId: show.id }).catch(() => null);
    if (!now) return null;
    if (!now.memoryIds.includes(id)) return false;
    keep(now);
    return true;
  }

  function remove(photo: Chosen) {
    setPhotos((was) => was.filter((p) => p.id !== photo.id));
    // It may be on the show already, when only the confirmation got lost.
    if (photo.assetId) deleteMedia.mutate({ assetId: photo.assetId });
  }

  function refresh() {
    void utils.shows.invalidate();
    void utils.media.invalidate();
  }

  return (
    <form className="sp-memory" onSubmit={(e) => void submit(e)} data-testid="memory-form">
      <input
        ref={input}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => choose(e.target.files)}
        data-testid="memory-photo-input"
      />
      <Button variant="soft" disabled={saving} onClick={() => input.current?.click()} data-testid="memory-choose">
        <ImagePlus size={20} aria-hidden="true" />
        {photos.length > 0 ? "Choose another photo" : "Choose a photo"}
      </Button>
      {photos.length > 0 && (
        <ul className="sp-memory__photos">
          {photos.map((photo, i) => (
            <li key={photo.id}>
              {/* A browser that can't draw HEIC shows the file's name instead. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.preview} alt={photo.file.name} />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                disabled={saving}
                onClick={() => remove(photo)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {show.notes?.trim() && (
        <div className="sp-memory__old" data-testid="memory-original">
          <StickyNote size={20} aria-hidden="true" />
          <div>
            <b>Your original note</b>
            <p>{show.notes.trim()}</p>
          </div>
        </div>
      )}
      <Field label={show.notes?.trim() ? "Add to your note" : "Your note"}>
        <textarea
          className="dbk-in sp-memory__words"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={InputMaxLength.notes}
          placeholder="What will you remember?"
          rows={3}
          readOnly={saving}
          data-testid="memory-text"
        />
      </Field>
      {failed && (
        <p role="alert" className="dbk-fld__error">
          {failed}
        </p>
      )}
      <Button type="submit" variant="accent" busy={saving} data-testid="memory-save">
        {!saving && <Check size={20} aria-hidden="true" />}
        <span role="status">{status ?? (retry ? `Retry photo${photos.length > 1 ? "s" : ""}` : "Save memory")}</span>
      </Button>
    </form>
  );
}

/** The server's own words, when it says what to do about it. */
function addMemoryProblem(err: unknown): string | null {
  const data = (err as { data?: { code?: string } } | null)?.data;
  return data?.code === "BAD_REQUEST" && err instanceof Error && !err.message.startsWith("[") ? err.message : null;
}

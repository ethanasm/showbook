"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, BellOff } from "lucide-react";
import { toast } from "sonner";
import { ALERT_WORDS, alertDraft, alertPlan, alertProblem, alertSave, alertsLeft, zoneWords, type AlertDraft } from "@showbook/shared";
import { Button, CenteredMessage, Field, FieldInput } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { AlertNote } from "./AlertNote";
import "./alerts.css";

/**
 * What to be told about, and when not. Opened from Settings, or from a show,
 * which can then be muted too. Phone twin: `apps/mobile/app/alerts.tsx`.
 */
export function ShowAlertsView({ showId }: { showId: string | null }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const query = trpc.alerts.get.useQuery(showId ? { showId } : undefined);
  const [changes, setChanges] = useState<Partial<AlertDraft>>({});
  const [failed, setFailed] = useState<string | null>(null);
  // A failure is said over the button, so no toast as well.
  const save = trpc.alerts.save.useMutation({ meta: { errorToast: false } });
  const mute = trpc.alerts.muteShow.useMutation({ meta: { errorToast: false } });
  const saving = save.isPending || mute.isPending;

  const settings = query.data;
  if (!settings) {
    return (
      <CenteredMessage tone={query.error ? "error" : undefined}>
        {query.error ? (
          <>
            Couldn&apos;t load your alert settings.{" "}
            <Button variant="soft" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </>
        ) : (
          "Loading your alert settings…"
        )}
      </CenteredMessage>
    );
  }

  const draft = { ...alertDraft(settings), ...changes };
  const plan = alertPlan(settings);
  const set = (next: Partial<AlertDraft>) => {
    setChanges((before) => ({ ...before, ...next }));
    setFailed(null);
  };
  const back = () => (showId ? router.push(`/shows/${showId}`) : router.push("/preferences"));
  const submit = async () => {
    const problem = alertProblem(draft);
    setFailed(problem);
    if (problem) return;
    // Ticked and unticked again is no change.
    const touched = alertsLeft(changes, alertDraft(settings));
    const input = alertSave(touched, draft);
    const { muted } = touched;
    const query = showId ? { showId } : undefined;
    try {
      if (input) await save.mutateAsync(input);
      // Known at once, so that nothing flips back while it is read again.
      utils.alerts.get.setData(query, (old) => old && { ...old, ...input });
      setChanges((now) => alertsLeft(now, { ...draft, muted: undefined }));
    } catch {
      setFailed(ALERT_WORDS.failed);
      return;
    }
    try {
      if (settings.show && muted !== undefined) {
        await mute.mutateAsync({ showId: settings.show.id, muted });
        utils.alerts.get.setData(query, (old) => old && { ...old, show: old.show && { ...old.show, muted } });
      }
    } catch {
      setFailed(input ? ALERT_WORDS.muteFailed : ALERT_WORDS.failed);
      return;
    } finally {
      void utils.sales.invalidate();
      void utils.preferences.invalidate();
      await utils.alerts.get.invalidate();
    }
    setChanges((now) => alertsLeft(now, { muted: draft.muted }));
    toast.success(ALERT_WORDS.saved);
  };
  const check = (key: "push" | "dailyEmail" | "follows" | "seenArtists" | "presales" | "muted", label: string) => (
    <label className="al-check">
      <input type="checkbox" checked={draft[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <form
      className="al-page"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <button type="button" className="al-link al-link--muted" onClick={back}>
        <ArrowLeft size={18} aria-hidden="true" />
        Back
      </button>
      <h1>{ALERT_WORDS.title}</h1>
      {settings.pushAvailable &&
        (settings.hasPhone ? (
          check("push", "Notifications on my iPhone")
        ) : (
          <AlertNote icon={BellOff} title={ALERT_WORDS.noPhone} text={ALERT_WORDS.noPhoneText} />
        ))}
      <section className="al-card" aria-label={plan.title}>
        <h2>{plan.title}</h2>
        {plan.text && <p className="al-small">{plan.text}</p>}
        {plan.everything && (
          <>
            {check("dailyEmail", ALERT_WORDS.dailyEmail)}
            {check("follows", ALERT_WORDS.follows)}
            {check("seenArtists", ALERT_WORDS.seenArtists)}
            {check("presales", ALERT_WORDS.presales)}
            {draft.presales && (
              <Field label={ALERT_WORDS.programs} hint={ALERT_WORDS.programsHint}>
                <FieldInput
                  value={draft.programs}
                  placeholder={ALERT_WORDS.programsExample}
                  onChange={(e) => set({ programs: e.target.value })}
                />
              </Field>
            )}
          </>
        )}
        {settings.show && check("muted", ALERT_WORDS.mute)}
        <h3>{ALERT_WORDS.quiet}</h3>
        <div className="al-hours">
          <Field label="From">
            <FieldInput type="time" required value={draft.quietStart} onChange={(e) => set({ quietStart: e.target.value })} />
          </Field>
          <Field label="Until">
            <FieldInput type="time" required value={draft.quietEnd} onChange={(e) => set({ quietEnd: e.target.value })} />
          </Field>
        </div>
        <p className="al-small">
          {zoneWords(settings.timeZone)} · {ALERT_WORDS.quietText}
        </p>
      </section>
      {failed && (
        <p className="al-error" role="alert">
          {failed}
        </p>
      )}
      <Button type="submit" variant="accent" className="al-main" disabled={saving}>
        {ALERT_WORDS.save}
      </Button>
    </form>
  );
}

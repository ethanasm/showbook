"use client";

import { useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { toast } from "sonner";
import {
  Download,
  EyeOff,
  Heart,
  List,
  LogOut,
  Mail,
  ShieldCheck,
  Sun,
  Trash2,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { useTheme } from "@/components/design-system/ThemeProvider";
import { SegmentedControl } from "@/components/design-system/SegmentedControl";
import { Button, Modal, Toggle } from "@/components/design-system";
import { SettingRow } from "@/components/PreferencesPrimitives";
import { MusicServiceRows } from "@/components/preferences/MusicServiceRows";
import { ConnectedApps } from "@/components/preferences/ConnectedApps";
import { TicketEmailsRow } from "@/components/preferences/EmailForwarding";
import {
  SettingsExpandLine,
  SettingsGroup,
  SettingsLine,
  SettingsLinkLine,
} from "@/components/preferences/SettingsList";
import { setlistSpoilersConverter, themeConverter } from "@/lib/enum-converters";
import { deriveInitials } from "@/lib/initials";
import "@/components/preferences/settings.css";

/**
 * Settings, on one short page: who you are, what is connected, how the app
 * behaves, and your data. A row says its state in a few words and opens in
 * place for the rest. What you follow is managed in Discover.
 */
export default function PreferencesView() {
  const { theme: currentTheme, setTheme } = useTheme();
  const { data: session } = useSession();
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteShowsModalOpen, setDeleteShowsModalOpen] = useState(false);

  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  // Same procedure and staleTime as AppShell's avatar menu gate.
  const amIAdminQuery = trpc.admin.amIAdmin.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const isAdmin = amIAdminQuery.data?.isAdmin ?? false;

  const updatePrefs = trpc.preferences.update.useMutation({
    onSuccess: () => prefsQuery.refetch(),
  });

  if (prefsQuery.isLoading) return <PreferencesSkeleton />;

  const prefs = prefsQuery.data?.preferences;
  const userEmail = session?.user?.email ?? "";
  const userName = session?.user?.name ?? "";

  return (
    <div className="set-page set-page--capped">
      <h1 className="set-title">Settings</h1>

      <div className="set-profile" data-testid="settings-profile">
        <span className="set-profile__avatar" aria-hidden="true">
          {deriveInitials(userName, userEmail)}
        </span>
        <div className="set-profile__text">
          <div className="set-profile__name">{userName || userEmail}</div>
          {userName && <div className="set-profile__email">{userEmail}</div>}
        </div>
        <Button
          variant="soft"
          size="sm"
          icon={<LogOut aria-hidden="true" />}
          onClick={() => signOut({ callbackUrl: "/signin" })}
        >
          Sign out
        </Button>
      </div>

      <SettingsGroup title="Connections">
        <MusicServiceRows />
        <TicketEmailsRow />
        <ConnectedApps />
      </SettingsGroup>

      <SettingsGroup title="Preferences">
        <SettingsLine icon={Mail} label="Daily email" detail="Sent at 8 AM ET">
          <Toggle
            ariaLabel="Daily email"
            checked={prefs?.emailNotifications ?? false}
            onChange={(value) => updatePrefs.mutate({ emailNotifications: value })}
            disabled={updatePrefs.isPending}
          />
        </SettingsLine>
        <SettingsLine icon={Sun} label="Theme">
          <SegmentedControl
            ariaLabel="Theme"
            options={themeConverter.options}
            selected={themeConverter.toDisplay(currentTheme)}
            onChange={(value) => {
              const t = themeConverter.fromDisplay(value);
              setTheme(t);
              updatePrefs.mutate({ theme: t });
            }}
          />
        </SettingsLine>
        <SettingsLine icon={List} label="Compact lists">
          <Toggle
            ariaLabel="Compact lists"
            checked={prefs?.compactMode ?? false}
            onChange={(value) => updatePrefs.mutate({ compactMode: value })}
            disabled={updatePrefs.isPending}
          />
        </SettingsLine>
        {/* Auto respects the per-prediction blur (stable and theatrical sets
            hidden, rotating and improvised ones shown). Hide and Show force
            it in the predicted setlist and the daily email. */}
        <SettingsLine icon={EyeOff} label="Setlist spoilers">
          <SegmentedControl
            ariaLabel="Setlist spoilers"
            options={setlistSpoilersConverter.options}
            selected={setlistSpoilersConverter.toDisplay(
              prefs?.setlistSpoilers ?? "style_default",
            )}
            onChange={(value) =>
              updatePrefs.mutate({
                setlistSpoilers: setlistSpoilersConverter.fromDisplay(value),
              })
            }
          />
        </SettingsLine>
      </SettingsGroup>

      <SettingsGroup title="Your stuff">
        {/* The id keeps "manage regions" links in older digest emails useful. */}
        <SettingsLinkLine
          id="regions"
          href="/discover?following=artists"
          icon={Heart}
          label="Following"
          detail="Artists, venues and regions"
        />
        <SettingsLine icon={Download} label="Download your data">
          {/* A plain anchor with `download` so the browser saves the
              REST endpoint's Content-Disposition response in place. */}
          <a
            href="/api/account/export"
            download
            className="dbk-btn dbk-btn--soft dbk-btn--sm"
            aria-label="Download your data as a JSON file"
          >
            Download
          </a>
        </SettingsLine>
        {isAdmin && <SettingsLinkLine href="/admin" icon={ShieldCheck} label="Admin" />}
        <SettingsExpandLine id="delete" icon={Trash2} label="Delete shows or account" danger>
          <SettingRow
            label="Delete all shows"
            description="Keeps your account and everything you follow"
          >
            <Button
              variant="danger"
              size="sm"
              onClick={() => setDeleteShowsModalOpen(true)}
              aria-label="Delete all shows"
              data-testid="delete-all-shows"
            >
              Delete shows…
            </Button>
          </SettingRow>
          <SettingRow label="Delete account" description="Erases everything, right away">
            <Button
              variant="danger"
              size="sm"
              onClick={() => setDeleteModalOpen(true)}
              aria-label="Delete account"
            >
              Delete account…
            </Button>
          </SettingRow>
        </SettingsExpandLine>
      </SettingsGroup>

      {deleteShowsModalOpen ? (
        <DeleteAllShowsModal onClose={() => setDeleteShowsModalOpen(false)} />
      ) : null}
      {deleteModalOpen ? (
        <DeleteAccountModal userEmail={userEmail} onClose={() => setDeleteModalOpen(false)} />
      ) : null}
    </div>
  );
}

function PreferencesSkeleton() {
  return (
    <div className="set-page set-page--capped" aria-busy="true">
      <h1 className="set-title">Settings</h1>
      {[80, 260, 260, 190].map((height, i) => (
        <span
          key={i}
          className="set-skel__block"
          style={{ height, borderRadius: "var(--r-lg)" }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/**
 * Typed-confirm modal for the delete actions. The user must type the literal
 * string `DELETE` before the destructive button enables. `onConfirm`
 * throws to keep the modal open (the error message is toasted).
 */
function TypedDeleteModal({
  id,
  title,
  body,
  onConfirm,
  onClose,
}: {
  id: string;
  title: string;
  body: React.ReactNode;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const canDelete = typed === "DELETE" && !submitting;

  async function handleDelete() {
    if (!canDelete) return;
    setSubmitting(true);
    try {
      await onConfirm();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Delete failed — try again";
      toast.error(message);
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={title}
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      <form
        className="set-modal"
        onSubmit={(e) => {
          e.preventDefault();
          void handleDelete();
        }}
      >
        <p className="set-note">{body}</p>
        <div className="dbk-fld">
          <label htmlFor={`${id}-confirm`}>
            Type <strong>DELETE</strong> to confirm
          </label>
          <input
            id={`${id}-confirm`}
            className="dbk-in"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <div className="set-modal__actions">
          <Button variant="soft" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!canDelete}>
            {submitting ? "Deleting…" : "Delete forever"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Account deletion: server requires `z.literal('DELETE')`. */
function DeleteAccountModal({
  userEmail,
  onClose,
}: {
  userEmail: string;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const deleteMutation = trpc.account.delete.useMutation();
  return (
    <TypedDeleteModal
      id="delete-account"
      title="Delete your account?"
      body={
        <>
          This permanently erases every show, setlist, follow, media
          tag, and integration tied to {userEmail ? <strong>{userEmail}</strong> : "this account"}. It cannot be undone.
        </>
      }
      onClose={onClose}
      onConfirm={async () => {
        await deleteMutation.mutateAsync({ confirmation: "DELETE" });
        toast.success("Account deleted");
        // Clear any cached queries so the post-signout shell has no stale
        // user-scoped data to flash before the route redirect lands.
        utils.invalidate();
        await signOut({ callbackUrl: "/signin" });
      }}
    />
  );
}

/**
 * Wipes the user's show history .
 * Follows, regions and integrations stay.
 */
function DeleteAllShowsModal({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const deleteAll = trpc.shows.deleteAll.useMutation();
  return (
    <TypedDeleteModal
      id="delete-all-shows"
      title="Delete all your shows?"
      body="This permanently erases every show in your history, upcoming and past, with their setlists, photos and notes. Follows, regions and integrations stay. It cannot be undone."
      onClose={onClose}
      onConfirm={async () => {
        const { deleted } = await deleteAll.mutateAsync();
        toast.success(deleted === 1 ? "Deleted 1 show" : `Deleted ${deleted} shows`);
        await Promise.all([utils.shows.invalidate(), utils.performers.invalidate()]);
        invalidateSidebarCounts();
        onClose();
      }}
    />
  );
}

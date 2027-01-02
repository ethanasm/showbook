"use client";

import { useState } from "react";
import { useSession, signOut } from "next-auth/react";
import {
  Bell,
  CalendarDays,
  CircleHelp,
  Download,
  EyeOff,
  Heart,
  List,
  LogOut,
  Mail,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trash2,
} from "lucide-react";
import { AI_SETTING, ALERT_WORDS, canSubscribe, planSummary, subscriptionSummary } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { useSubscription } from "@/lib/useSubscription";
import { useTheme } from "@/components/design-system/ThemeProvider";
import { SegmentedControl } from "@/components/design-system/SegmentedControl";
import { Button, Toggle } from "@/components/design-system";
import { useConsent } from "@/components/ai-consent/useConsent";
import { SettingRow } from "@/components/PreferencesPrimitives";
import { DeleteAccountModal, DeleteAllShowsModal } from "@/components/preferences/DeleteModals";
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
  const calendar = trpc.schedule.calendar.useQuery({});
  // Same procedure and staleTime as AppShell's avatar menu gate.
  const amIAdminQuery = trpc.admin.amIAdmin.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  // Null while the subscription is off, which hides the row.
  const { status: subscription, plan } = useSubscription();
  const isAdmin = amIAdminQuery.data?.isAdmin ?? false;

  const updatePrefs = trpc.preferences.update.useMutation({
    onSuccess: () => prefsQuery.refetch(),
  });

  // Null while the alert screens are off; the daily email keeps its own row then.
  const alertsOn = Boolean(trpc.alerts.get.useQuery(undefined, { staleTime: 60_000 }).data);

  const ai = useConsent("ai");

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
          onClick={() => signOut({ callbackUrl: "/" })}
        >
          Sign out
        </Button>
      </div>

      <SettingsGroup title="Connections">
        <MusicServiceRows />
        <TicketEmailsRow />
        {calendar.data && (
          <SettingsLinkLine
            href="/preferences/calendar"
            icon={CalendarDays}
            label="Private calendar"
            detail={calendar.data.url ? "On" : "Off"}
          />
        )}
        <ConnectedApps />
      </SettingsGroup>

      <SettingsGroup title="Preferences">
        {alertsOn ? (
          <SettingsLinkLine href="/preferences/alerts" icon={Bell} label={ALERT_WORDS.title} detail={ALERT_WORDS.rowDetail} />
        ) : (
          <SettingsLine icon={Mail} label="Daily email" detail="Sent every morning">
            <Toggle
              ariaLabel="Daily email"
              checked={prefs?.emailNotifications ?? false}
              onChange={(value) => updatePrefs.mutate({ emailNotifications: value })}
              disabled={updatePrefs.isPending}
            />
          </SettingsLine>
        )}
        {/* Turning it on asks the same question the Add page does. */}
        <SettingsLine icon={Sparkles} label={AI_SETTING.label} detail={AI_SETTING.detail}>
          <Toggle
            ariaLabel={AI_SETTING.label}
            checked={ai.accepted}
            onChange={(on) => {
              if (on) void ai.ask();
              else ai.turnOff();
            }}
            disabled={ai.turningOff}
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
        {/* Auto hides the sets we can predict with confidence. Hide and Show
            force it, on the show page and in the daily email. */}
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
        {subscription && (
          <SettingsLinkLine
            href="/preferences/subscription"
            icon={Star}
            label={plan && plan.tier !== "pro" ? "Showbook Pro" : "Manage subscription"}
            detail={plan && plan.tier !== "pro" && canSubscribe(subscription) ? planSummary(plan) : subscriptionSummary(subscription)}
          />
        )}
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
        <SettingsLinkLine href="/support" icon={CircleHelp} label="Help and support" />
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

      {ai.modal}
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

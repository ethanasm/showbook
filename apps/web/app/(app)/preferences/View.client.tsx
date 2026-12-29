"use client";

import { useState } from "react";
import { useSession, signOut } from "next-auth/react";
import { toast } from "sonner";
import { Download, LogOut, Plus, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { useTheme } from "@/components/design-system/ThemeProvider";
import { SegmentedControl } from "@/components/design-system/SegmentedControl";
import { Button, Modal, Tag, Toggle } from "@/components/design-system";
import { SettingRow, SettingsCard } from "@/components/PreferencesPrimitives";
import {
  AppleMusicImport,
  MusicServicesCard,
  SpotifyImport,
} from "@/components/preferences/MusicImportRows";
import { AddRegionForm } from "@/components/preferences/AddRegionForm";
import { RegionChip } from "@/components/preferences/RegionChip";
import { VenueFollowModal } from "@/components/preferences/VenueFollowModal";
import { ArtistFollowModal } from "@/components/preferences/ArtistFollowModal";
import { ConnectedApps } from "@/components/preferences/ConnectedApps";
import { EmailForwardingCard } from "@/components/preferences/EmailForwarding";
import { setlistSpoilersConverter, themeConverter } from "@/lib/enum-converters";
import { enabledMusicServices, musicServiceList } from "@/lib/account-access";
import { useAccountAccess } from "@/lib/useAccountAccess";
import {
  entityLimit,
  canAddEntity,
  entityLimitReachedHint,
} from "@showbook/shared";
import "@/components/preferences/settings.css";

// Built-in integrations: enrichment data sources Showbook talks to through
// shared, app-wide keys (or no key, for Wikidata / setlist.fm). They aren't
// tied to your account and need no sign-in — every account uses the same ones.
const DATA_SOURCES = [
  { name: "setlist.fm", desc: "Setlists, tour info, song data", connected: true },
  { name: "Ticketmaster", desc: "Venue, date, seat, pricing", connected: true },
  { name: "Google Places", desc: "City & venue search, map photos", connected: true },
  { name: "Wikidata", desc: "Theatre cast IDs, photos & links", connected: true },
  { name: "Playbill", desc: "Theatre cast on the night", connected: true },
] as const;

const VENUES_PER_PAGE = 10;
const ARTISTS_PER_PAGE = 10;

export default function PreferencesView() {
  const { theme: currentTheme, setTheme } = useTheme();
  const { data: session } = useSession();
  const utils = trpc.useUtils();
  const importSources = musicServiceList(enabledMusicServices(useAccountAccess()));
  const [venuePage, setVenuePage] = useState(0);
  const [artistPage, setArtistPage] = useState(0);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteShowsModalOpen, setDeleteShowsModalOpen] = useState(false);
  const [showFollowModal, setShowFollowModal] = useState(false);
  const [showArtistFollowModal, setShowArtistFollowModal] = useState(false);

  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  const venuesQuery = trpc.venues.followed.useQuery(undefined, {
    staleTime: 60_000,
  });
  const followedArtistsQuery = trpc.performers.followed.useQuery(undefined, {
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
  const toggleRegion = trpc.preferences.toggleRegion.useMutation({
    onSuccess: () => prefsQuery.refetch(),
  });
  const removeRegion = trpc.preferences.removeRegion.useMutation({
    onSuccess: () => prefsQuery.refetch(),
  });
  const unfollowVenue = trpc.venues.unfollow.useMutation({
    meta: { successToast: "Unfollowed venue" },
    onSuccess: () => {
      venuesQuery.refetch();
      utils.discover.followedFeed.invalidate();
      utils.discover.nearbyFeed.invalidate();
    },
  });
  const unfollowArtist = trpc.performers.unfollow.useMutation({
    meta: { successToast: "Unfollowed artist" },
    onSuccess: () => {
      followedArtistsQuery.refetch();
      utils.discover.followedArtistsFeed.invalidate();
      utils.performers.followed.invalidate();
    },
  });

  if (prefsQuery.isLoading || venuesQuery.isLoading) {
    return <PreferencesSkeleton />;
  }

  const prefs = prefsQuery.data?.preferences;
  const regions = prefsQuery.data?.regions ?? [];
  const venues = venuesQuery.data ?? [];
  const followedArtists = followedArtistsQuery.data ?? [];
  const userEmail = session?.user?.email ?? "";
  const userName = session?.user?.name ?? "";

  const regionsFull = !canAddEntity("regions", regions.length);
  const venuesFull = !canAddEntity("venues", venues.length);
  const artistsFull = !canAddEntity("artists", followedArtists.length);

  // Clamp: unfollowing the last row of the last page would otherwise leave
  // an empty page with no pager to get back.
  const vPage = clampPage(venuePage, venues.length, VENUES_PER_PAGE);
  const aPage = clampPage(artistPage, followedArtists.length, ARTISTS_PER_PAGE);
  const pageVenues = venues.slice(vPage * VENUES_PER_PAGE, (vPage + 1) * VENUES_PER_PAGE);
  const pageArtists = followedArtists.slice(
    aPage * ARTISTS_PER_PAGE,
    (aPage + 1) * ARTISTS_PER_PAGE,
  );

  return (
    <div className="set-page set-page--capped">
      <header className="set-head">
        <h1 className="set-title">Preferences</h1>
        <p className="set-sub">
          Account, appearance, regions and the things you follow.
        </p>
      </header>

      <div className="set-cols">
        <div className="set-col">
          {/* ── Account ── */}
          <SettingsCard title="Account">
            {userName && (
              <SettingRow label="Name" description="from your Google account">
                <span className="set-row__value">{userName}</span>
              </SettingRow>
            )}
            <SettingRow label="Email" description="for digests and account recovery">
              <span className="set-row__value">{userEmail}</span>
            </SettingRow>
            <div className="set-actions">
              <Button
                variant="soft"
                size="sm"
                icon={<LogOut aria-hidden="true" />}
                onClick={() => signOut({ callbackUrl: "/signin" })}
                aria-label="Sign out"
              >
                Sign out
              </Button>
              {isAdmin && (
                <Button
                  variant="soft"
                  size="sm"
                  href="/admin"
                  icon={<ShieldCheck aria-hidden="true" />}
                  aria-label="Open admin dashboard"
                >
                  Open admin
                </Button>
              )}
            </div>
          </SettingsCard>

          {/* ── Appearance ── */}
          <SettingsCard title="Appearance">
            <SettingRow label="Theme" description="applies to all pages">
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
            </SettingRow>
            <SettingRow label="Compact mode" description="denser rows in list views">
              <Toggle
                ariaLabel="Compact mode"
                checked={prefs?.compactMode ?? false}
                onChange={(value) => updatePrefs.mutate({ compactMode: value })}
                disabled={updatePrefs.isPending}
              />
            </SettingRow>
            {/* Phase 11 §15o — spoiler-blur preference. 'Style default'
                respects the per-prediction blur (stable + theatrical
                default ON; rotating + improvised default OFF).
                'Always blur' / 'Never blur' force the behavior across
                the predicted-setlist tab AND the daily digest tile. */}
            <SettingRow
              label="Setlist spoilers"
              description="blur predicted song titles until you reveal"
            >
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
            </SettingRow>
          </SettingsCard>

          {/* ── Notifications ── */}
          <SettingsCard title="Notifications">
            <SettingRow
              label="Email notifications"
              description="daily digest of your shows and announcements from your followed regions, at 8 AM ET"
            >
              <Toggle
                ariaLabel="Email notifications"
                checked={prefs?.emailNotifications ?? false}
                onChange={(value) => updatePrefs.mutate({ emailNotifications: value })}
                disabled={updatePrefs.isPending}
              />
            </SettingRow>
            <SettingRow label="Push notifications" description="mobile app alerts">
              <Toggle
                ariaLabel="Push notifications"
                checked={prefs?.pushNotifications ?? false}
                onChange={(value) => updatePrefs.mutate({ pushNotifications: value })}
                disabled={updatePrefs.isPending}
              />
            </SettingRow>
          </SettingsCard>

          {/* ── Regions ── */}
          <SettingsCard
            id="regions"
            title="Regions"
            sub="where to look for nearby shows · powers your daily digest"
            aside={
              <span className={`set-note${regionsFull ? " set-foot__over" : ""}`}>
                {regions.length} / {entityLimit("regions")} regions
              </span>
            }
          >
            {regions.length > 0 ? (
              <div className="set-regions">
                {regions.map((region) => (
                  <RegionChip
                    key={region.id}
                    name={region.cityName}
                    radius={region.radiusMiles}
                    active={region.active}
                    onToggle={() => toggleRegion.mutate({ regionId: region.id })}
                    onRemove={() => removeRegion.mutate({ regionId: region.id })}
                    disabled={toggleRegion.isPending || removeRegion.isPending}
                  />
                ))}
              </div>
            ) : (
              <p className="set-empty">No regions configured</p>
            )}
            {regionsFull ? (
              <p className="set-note">{entityLimitReachedHint("regions")}</p>
            ) : (
              <AddRegionForm onAdd={() => prefsQuery.refetch()} />
            )}
            {regions.length > 0 && (
              <p className="set-note">active regions appear in Discover</p>
            )}
          </SettingsCard>

          {/* ── Your data ── */}
          <SettingsCard title="Your data" sub="portable, in your hands">
            <SettingRow
              label="Download your data"
              description="JSON export of every show, follow, region, preference, and media tag"
            >
              {/* A plain anchor with `download` so the browser saves the
                  REST endpoint's Content-Disposition response in place. */}
              <a
                href="/api/account/export"
                download
                className="dbk-btn dbk-btn--soft dbk-btn--sm"
                aria-label="Download a JSON export of your account data"
              >
                <Download aria-hidden="true" />
                Download…
              </a>
            </SettingRow>
          </SettingsCard>
        </div>

        <div className="set-col">
          {/* ── Music services ── */}
          <MusicServicesCard />

          {/* ── Followed artists, with music-service import ── */}
          <SettingsCard
            title="Followed artists"
            sub={
              importSources
                ? `import from ${importSources}, or follow individual artists`
                : "follow individual artists"
            }
          >
            <SpotifyImport />
            <AppleMusicImport />
            {followedArtists.length > 0 ? (
              <ul className="set-list">
                {pageArtists.map((artist) => (
                  <li key={artist.id} className="set-item">
                    <span className="set-item__text">
                      <span className="set-item__name">{artist.name}</span>
                    </span>
                    <Button
                      variant="soft"
                      size="sm"
                      onClick={() => unfollowArtist.mutate({ performerId: artist.id })}
                      disabled={unfollowArtist.isPending}
                      aria-label={`Unfollow ${artist.name}`}
                    >
                      {unfollowArtist.isPending ? "..." : "Unfollow"}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="set-empty">You&apos;re not following any artists yet</p>
            )}
            <Pager
              page={aPage}
              perPage={ARTISTS_PER_PAGE}
              total={followedArtists.length}
              onPage={(f) => setArtistPage(f(aPage))}
              noun="artists"
            />
            <div className="set-foot">
              {artistsFull ? (
                <span>{entityLimitReachedHint("artists")}</span>
              ) : (
                <Button
                  variant="soft"
                  size="sm"
                  icon={<Plus aria-hidden="true" />}
                  onClick={() => setShowArtistFollowModal(true)}
                >
                  Follow an artist
                </Button>
              )}
              <span className={artistsFull ? "set-foot__over" : undefined}>
                {followedArtists.length} / {entityLimit("artists")} artists
              </span>
            </div>
          </SettingsCard>

          {/* ── Followed venues ── */}
          <SettingsCard
            title="Followed venues"
            sub="announcements from these venues appear in Discover"
          >
            {venues.length > 0 ? (
              <ul className="set-list">
                {pageVenues.map((venue: { id: string; name: string; city?: string }) => (
                  <li key={venue.id} className="set-item">
                    <span className="set-item__text">
                      <span className="set-item__name">{venue.name}</span>
                      {venue.city && <span className="set-item__meta">{venue.city}</span>}
                    </span>
                    <Button
                      variant="soft"
                      size="sm"
                      onClick={() => unfollowVenue.mutate({ venueId: venue.id })}
                      disabled={unfollowVenue.isPending}
                      aria-label={`Unfollow ${venue.name}`}
                    >
                      {unfollowVenue.isPending ? "..." : "Unfollow"}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="set-empty">You&apos;re not following any venues yet</p>
            )}
            <Pager
              page={vPage}
              perPage={VENUES_PER_PAGE}
              total={venues.length}
              onPage={(f) => setVenuePage(f(vPage))}
              noun="venues"
            />
            <div className="set-foot">
              {venuesFull ? (
                <span>{entityLimitReachedHint("venues")}</span>
              ) : (
                <Button
                  variant="soft"
                  size="sm"
                  icon={<Plus aria-hidden="true" />}
                  onClick={() => setShowFollowModal(true)}
                >
                  Follow a venue
                </Button>
              )}
              <span className={venuesFull ? "set-foot__over" : undefined}>
                {venues.length} / {entityLimit("venues")} venues
              </span>
            </div>
          </SettingsCard>

          {/* ── Built-in integrations ── */}
          <SettingsCard
            title="Built-in integrations"
            sub="shared, app-wide data sources — not tied to your account"
          >
            {DATA_SOURCES.map((source) => (
              <SettingRow key={source.name} label={source.name} description={source.desc}>
                {source.connected ? (
                  <Tag tone="positive">Connected</Tag>
                ) : (
                  <Tag tone="neutral">Disconnected</Tag>
                )}
              </SettingRow>
            ))}
          </SettingsCard>

          {/* ── Ticket import by email forwarding ── */}
          <EmailForwardingCard />

          {/* ── Connected apps (MCP clients) ── */}
          <SettingsCard
            title="Connected apps"
            sub="AI assistants you've let read and add to your Showbook"
          >
            <ConnectedApps />
          </SettingsCard>

          {/* ── Danger zone ── */}
          <SettingsCard title="Danger zone" sub="permanent, irreversible actions" danger>
            <SettingRow
              label="Delete all shows"
              description="erase your show history, keep your account and follows"
            >
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleteShowsModalOpen(true)}
                aria-label="Delete all shows"
                data-testid="delete-all-shows"
              >
                Delete all shows…
              </Button>
            </SettingRow>
            <SettingRow
              label="Delete account"
              description="erase all shows, follows, integrations, media metadata"
            >
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleteModalOpen(true)}
                aria-label="Delete account"
              >
                Delete account…
              </Button>
            </SettingRow>
          </SettingsCard>
        </div>
      </div>

      {showFollowModal && (
        <VenueFollowModal
          onClose={() => setShowFollowModal(false)}
          onFollowed={() => {
            venuesQuery.refetch();
            utils.discover.followedFeed.invalidate();
            utils.discover.nearbyFeed.invalidate();
            setShowFollowModal(false);
          }}
        />
      )}
      {showArtistFollowModal && (
        <ArtistFollowModal
          onClose={() => setShowArtistFollowModal(false)}
          onFollowed={() => {
            followedArtistsQuery.refetch();
            utils.discover.followedArtistsFeed.invalidate();
            utils.performers.followed.invalidate();
            setShowArtistFollowModal(false);
          }}
        />
      )}
      {deleteShowsModalOpen ? (
        <DeleteAllShowsModal onClose={() => setDeleteShowsModalOpen(false)} />
      ) : null}
      {deleteModalOpen ? (
        <DeleteAccountModal
          userEmail={userEmail}
          onClose={() => setDeleteModalOpen(false)}
        />
      ) : null}
    </div>
  );
}

function clampPage(page: number, total: number, perPage: number): number {
  return Math.min(page, Math.max(0, Math.ceil(total / perPage) - 1));
}

/** Prev / range / Next under a followed list, once it outgrows a page. */
function Pager({
  page,
  perPage,
  total,
  onPage,
  noun,
}: {
  page: number;
  perPage: number;
  total: number;
  onPage: (updater: (p: number) => number) => void;
  noun: string;
}) {
  if (total <= perPage) return null;
  const last = (page + 1) * perPage >= total;
  return (
    <nav className="set-pager" aria-label={`Followed ${noun} pages`}>
      <Button
        variant="soft"
        size="sm"
        onClick={() => onPage((p) => Math.max(0, p - 1))}
        disabled={page === 0}
      >
        &larr; Prev
      </Button>
      <span>
        {page * perPage + 1}–{Math.min((page + 1) * perPage, total)} of {total}
      </span>
      <Button
        variant="soft"
        size="sm"
        onClick={() => onPage((p) => p + 1)}
        disabled={last}
      >
        Next &rarr;
      </Button>
    </nav>
  );
}

function PreferencesSkeleton() {
  return (
    <div className="set-page set-page--capped" aria-busy="true">
      <header className="set-head">
        <h1 className="set-title">Preferences</h1>
      </header>
      <div className="set-cols">
        {[0, 1].map((col) => (
          <div key={col} className="set-col">
            {[0, 1, 2].map((card) => (
              <div key={card} className="dbk-card set-card set-skel-card" aria-hidden="true">
                <span className="set-skel__block" style={{ width: 140, height: 16 }} />
                <span className="set-skel__block" style={{ width: "100%", height: 44 }} />
                <span className="set-skel__block" style={{ width: "100%", height: 44 }} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Typed-confirm modal for the Danger zone. The user must type the literal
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
 * Wipes the user's show history (moved here from the Shows header).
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

"use client";

import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Field, FieldInput } from "@/components/design-system/Field";
import "@/components/preferences/settings.css";

interface BackfillCardProps {
  title: string;
  description: string;
  buttonLabel: string;
  confirmText: string;
  isPending: boolean;
  errorMessage: string | null;
  resultLine: string | null;
  onRun: () => void;
}

function BackfillCard({
  title,
  description,
  buttonLabel,
  confirmText,
  isPending,
  errorMessage,
  resultLine,
  onRun,
}: BackfillCardProps) {
  function handleClick() {
    if (isPending) return;
    if (typeof window !== "undefined" && !window.confirm(confirmText)) return;
    onRun();
  }

  return (
    <AdminCard title={title} description={description}>
      <div className="set-actions">
        <Button
          variant="ink"
          size="sm"
          onClick={handleClick}
          disabled={isPending}
          aria-label={buttonLabel}
        >
          {isPending ? "Running…" : buttonLabel}
        </Button>
      </div>
      {resultLine && <p className="set-note">{resultLine}</p>}
      {errorMessage && <p className="set-error">{errorMessage}</p>}
    </AdminCard>
  );
}

function AdminCard({
  title,
  description,
  children,
}: {
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="dbk-card set-card">
      <div>
        <h3 className="set-card__title">{title}</h3>
        <p className="set-card__sub">{description}</p>
      </div>
      {children}
    </section>
  );
}

function AdminSection({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children: React.ReactNode;
}) {
  return (
    <section className="set-section">
      <div className="set-section__head">
        <h2 className="set-section__title">{title}</h2>
        <p className="set-section__sub">{sub}</p>
      </div>
      <div className="set-grid">{children}</div>
    </section>
  );
}

export default function AdminView() {
  const coordsMutation = trpc.admin.backfillVenueCoordinates.useMutation();
  const tmMutation = trpc.admin.backfillVenueTicketmaster.useMutation();
  const pruneMutation = trpc.admin.enqueuePruneOrphanCatalog.useMutation();
  const setlistMutation = trpc.admin.enqueueSetlistRetry.useMutation();
  const corpusFillMutation = trpc.admin.enqueueSetlistCorpusFill.useMutation();
  const corpusRefreshMutation =
    trpc.admin.enqueueSetlistCorpusFillRefresh.useMutation();
  const performerMbidMutation =
    trpc.admin.enqueueBackfillPerformerMbids.useMutation();
  const performerTmMutation =
    trpc.admin.enqueueBackfillPerformerTicketmasterIds.useMutation();
  const performerSpotifyMutation =
    trpc.admin.enqueueBackfillPerformerSpotifyIds.useMutation();
  const performerWikidataMutation =
    trpc.admin.enqueueBackfillPerformerWikidataIds.useMutation();
  const showTicketUrlsMutation =
    trpc.admin.enqueueBackfillShowTicketUrls.useMutation();

  const [performerQuery, setPerformerQuery] = useState("");

  const coordsResult = coordsMutation.data
    ? `Last run: ${coordsMutation.data.geocoded} geocoded · ${coordsMutation.data.failed} failed · ${coordsMutation.data.total} total`
    : null;
  const tmResult = tmMutation.data
    ? `Last run: ${tmMutation.data.matched} matched · ${tmMutation.data.failed} failed · ${tmMutation.data.total} total`
    : null;
  const pruneResult = pruneMutation.data
    ? pruneMutation.data.jobId
      ? `Enqueued job ${pruneMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;
  const setlistResult = setlistMutation.data
    ? `Last run: ${setlistMutation.data.queued} queued · job ${setlistMutation.data.jobId ?? 'n/a'}`
    : null;
  const corpusFillResult = corpusFillMutation.data
    ? `Enqueued ${corpusFillMutation.data.mode} for ${corpusFillMutation.data.performerName} (${corpusFillMutation.data.performerId})${corpusFillMutation.data.hasMbid ? '' : ' — no MBID, job will short-circuit'} · job ${corpusFillMutation.data.jobId ?? 'n/a'}`
    : null;
  const corpusRefreshResult = corpusRefreshMutation.data
    ? corpusRefreshMutation.data.jobId
      ? `Enqueued job ${corpusRefreshMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;
  const performerMbidResult = performerMbidMutation.data
    ? performerMbidMutation.data.jobId
      ? `Enqueued job ${performerMbidMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;
  const performerTmResult = performerTmMutation.data
    ? performerTmMutation.data.jobId
      ? `Enqueued job ${performerTmMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;
  const performerSpotifyResult = performerSpotifyMutation.data
    ? performerSpotifyMutation.data.jobId
      ? `Enqueued job ${performerSpotifyMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;
  const performerWikidataResult = performerWikidataMutation.data
    ? performerWikidataMutation.data.jobId
      ? `Enqueued job ${performerWikidataMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;
  const showTicketUrlsResult = showTicketUrlsMutation.data
    ? showTicketUrlsMutation.data.jobId
      ? `Enqueued job ${showTicketUrlsMutation.data.jobId}`
      : 'Enqueue returned no job id (likely a duplicate already queued)'
    : null;

  return (
    <div className="set-page">
      <header className="set-head">
        <span className="set-eyebrow">Settings</span>
        <h1 className="set-title">Admin</h1>
        <p className="set-sub">
          Operator-only tools. Each action below mutates global venue rows and
          spends operator API budget — be deliberate.
        </p>
      </header>
      <AdminSection
        title="Venue maintenance"
        sub="Fill in missing data on every venue row"
      >
        <BackfillCard
          title="Backfill venue coordinates"
          description="Geocode every venue with a known city but missing lat/lng or stateRegion. Calls Google Geocoding once per row."
          buttonLabel="Run coordinate backfill"
          confirmText="Run coordinate backfill across all venues? This will call Google Geocoding for every incomplete row."
          isPending={coordsMutation.isPending}
          errorMessage={coordsMutation.error?.message ?? null}
          resultLine={coordsResult}
          onRun={() => coordsMutation.mutate()}
        />

        <BackfillCard
          title="Prune orphaned announcements & venues"
          description="Enqueue the prune-orphan-catalog pg-boss job. Deletes announcements, venues, and performers with no remaining shows, follows, or references. Already runs nightly at 02:30 ET — use this for an on-demand sweep."
          buttonLabel="Enqueue prune job"
          confirmText="Enqueue the prune-orphan-catalog job? It will delete unreferenced announcements, venues, and performers."
          isPending={pruneMutation.isPending}
          errorMessage={pruneMutation.error?.message ?? null}
          resultLine={pruneResult}
          onRun={() => pruneMutation.mutate()}
        />

        <BackfillCard
          title="Backfill Ticketmaster venue IDs"
          description="Look up a Ticketmaster venueId for every venue that doesn't have one. Calls the Ticketmaster Discovery API once per row."
          buttonLabel="Run Ticketmaster backfill"
          confirmText="Run Ticketmaster backfill across all venues? This will call the Ticketmaster Discovery API for every venue without an id."
          isPending={tmMutation.isPending}
          errorMessage={tmMutation.error?.message ?? null}
          resultLine={tmResult}
          onRun={() => tmMutation.mutate()}
        />

        <BackfillCard
          title="Run setlist enrichment"
          description="Queue every past concert that's missing a setlist (skipping ones already queued) and trigger setlist-retry now. Covers Gmail imports and other past shows that bypassed the nightly ticketed→past transition. Calls setlist.fm once per show; respects the 14-attempt give-up marker."
          buttonLabel="Run setlist enrichment"
          confirmText="Queue all past concerts without a setlist and trigger setlist-retry? This will call setlist.fm for each one."
          isPending={setlistMutation.isPending}
          errorMessage={setlistMutation.error?.message ?? null}
          resultLine={setlistResult}
          onRun={() => setlistMutation.mutate()}
        />

        <BackfillCard
          title="Backfill show ticket URLs"
          description="Enqueue the backfill-show-ticket-urls job. Looks up a Ticketmaster event URL for every future watching / ticketed show whose ticket_url is null — Gmail imports land without one. Festivals and past shows are excluded. Already runs daily at 06:45 ET; use this after a bulk import. Results land in Axiom (event backfill.show_ticket_urls.summary)."
          buttonLabel="Enqueue ticket-URL backfill"
          confirmText="Enqueue the show-ticket-URL backfill? It calls TM Discovery once per future show without a ticket URL."
          isPending={showTicketUrlsMutation.isPending}
          errorMessage={showTicketUrlsMutation.error?.message ?? null}
          resultLine={showTicketUrlsResult}
          onRun={() => showTicketUrlsMutation.mutate()}
        />
      </AdminSection>

      <AdminSection
        title="Performer enrichment"
        sub="Backfill external IDs on performers that are missing them"
      >
        <BackfillCard
          title="Backfill performer MBIDs"
          description="Enqueue the backfill-performer-mbids job. Looks up MusicBrainz IDs via setlist.fm artist search for every performer without one — never overwrites an existing MBID. Already runs daily at 04:30 ET; use this after a bulk import to fill the gap before the next cron. Results land in Axiom (event backfill.performer_mbids.summary)."
          buttonLabel="Enqueue MBID backfill"
          confirmText="Enqueue the performer-MBID backfill? It calls setlist.fm once per performer with no MBID."
          isPending={performerMbidMutation.isPending}
          errorMessage={performerMbidMutation.error?.message ?? null}
          resultLine={performerMbidResult}
          onRun={() => performerMbidMutation.mutate()}
        />

        <BackfillCard
          title="Backfill performer Ticketmaster IDs"
          description="Enqueue the backfill-performer-ticketmaster-ids job. Looks up TM attraction IDs for every performer without one, and fills any missing MBID exposed by TM's external links as a side effect — never overwrites existing IDs. Already runs daily at 06:00 ET. Results land in Axiom (event backfill.performer_ticketmaster_ids.summary)."
          buttonLabel="Enqueue TM-id backfill"
          confirmText="Enqueue the performer-Ticketmaster-id backfill? It calls TM Discovery once per performer with no attraction id."
          isPending={performerTmMutation.isPending}
          errorMessage={performerTmMutation.error?.message ?? null}
          resultLine={performerTmResult}
          onRun={() => performerTmMutation.mutate()}
        />

        <BackfillCard
          title="Backfill performer Spotify IDs"
          description="Enqueue the backfill-performer-spotify-ids job. Looks up Spotify catalog IDs via /v1/search?type=artist for every performer without one — never overwrites an existing ID. Already runs daily at 06:30 ET; use this after a bulk import or to catch up the pre-existing backlog. Results land in Axiom (event backfill.performer_spotify_ids.summary)."
          buttonLabel="Enqueue Spotify-id backfill"
          confirmText="Enqueue the performer-Spotify-id backfill? It calls Spotify search once per performer with no Spotify id."
          isPending={performerSpotifyMutation.isPending}
          errorMessage={performerSpotifyMutation.error?.message ?? null}
          resultLine={performerSpotifyResult}
          onRun={() => performerSpotifyMutation.mutate()}
        />

        <BackfillCard
          title="Backfill performer Wikidata IDs"
          description="Enqueue the backfill-performer-wikidata-ids job. Resolves a Wikidata QID (plus a headshot and MusicBrainz id when present) for every theatre cast / non-Ticketmaster performer without one — never overwrites an existing value. Already runs daily at 07:15 ET; use this after adding theatre shows to catch up the cast backlog. Results land in Axiom (event backfill.performer_wikidata_qids.summary)."
          buttonLabel="Enqueue Wikidata-id backfill"
          confirmText="Enqueue the performer-Wikidata-id backfill? It calls Wikidata search once per non-TM performer with no QID."
          isPending={performerWikidataMutation.isPending}
          errorMessage={performerWikidataMutation.error?.message ?? null}
          resultLine={performerWikidataResult}
          onRun={() => performerWikidataMutation.mutate()}
        />
      </AdminSection>

      <AdminSection
        title="Setlist corpus"
        sub="Pre-show setlist.fm fetches that warm up the predicted-setlist tab"
      >
        <AdminCard
          title="Refresh setlist corpus for performer"
          description={
            <>
              Enqueue an enrichment/setlist-corpus-fill job (mode: predict, ~3
              pages / 60 setlists) for a specific performer. Use this when a
              show is approaching and the Setlist tab is stuck on
              &ldquo;We&rsquo;re pulling recent setlists&rdquo;. Accepts a
              performer UUID or a name substring; ambiguous matches return the
              candidate list.
            </>
          }
        >
          <form
            className="set-form-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (corpusFillMutation.isPending) return;
              const q = performerQuery.trim();
              if (q.length === 0) return;
              corpusFillMutation.mutate({ performerQuery: q });
            }}
          >
            <div className="set-fld--grow">
              <Field label="Performer name or UUID">
                <FieldInput
                  type="text"
                  value={performerQuery}
                  onChange={(e) => setPerformerQuery(e.target.value)}
                  placeholder="Performer name or UUID"
                  disabled={corpusFillMutation.isPending}
                />
              </Field>
            </div>
            <div className="set-actions">
              <Button
                type="submit"
                variant="ink"
                size="sm"
                disabled={
                  corpusFillMutation.isPending ||
                  performerQuery.trim().length === 0
                }
                aria-label="Enqueue corpus fill"
              >
                {corpusFillMutation.isPending ? "Enqueuing…" : "Enqueue"}
              </Button>
            </div>
          </form>
          {corpusFillResult && <p className="set-note">{corpusFillResult}</p>}
          {corpusFillMutation.error && (
            <p className="set-error">{corpusFillMutation.error.message}</p>
          )}
        </AdminCard>

        <BackfillCard
          title="Refresh setlist corpus (all upcoming)"
          description="Trigger the enrichment/setlist-corpus-fill-refresh job — the same one that runs daily at 04:45 ET. Refreshes corpus for the top-500 followed performers plus everyone with a watching / ticketed show in the next 30 days. Use this if the cron missed or you can't wait until tomorrow morning."
          buttonLabel="Enqueue corpus refresh"
          confirmText="Enqueue the setlist-corpus-fill-refresh sweep? It calls setlist.fm once per qualifying performer (~500+ calls)."
          isPending={corpusRefreshMutation.isPending}
          errorMessage={corpusRefreshMutation.error?.message ?? null}
          resultLine={corpusRefreshResult}
          onRun={() => corpusRefreshMutation.mutate()}
        />
      </AdminSection>
    </div>
  );
}

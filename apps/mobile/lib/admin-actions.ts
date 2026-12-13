/**
 * Pure presentation helpers for the Me-tab admin section
 * (`components/AdminSection.tsx`).
 *
 * The admin tRPC mutations return small typed result objects; these
 * helpers turn them into the one-line summary shown in the success
 * toast after an action runs. They live here — not inline in the
 * component — so the wording is unit-tested: the component itself is
 * outside the `apps/mobile/lib/**` coverage gate, these functions are
 * inside it.
 *
 * No React, no react-native imports: safe to load in node:test.
 */

/**
 * Toast summary for an admin action that enqueues a pg-boss job.
 *
 * pg-boss singleton queues dedup an identical pending job, in which
 * case the server returns a null `jobId`. Surface that case distinctly
 * so the operator doesn't assume a fresh run was kicked off.
 */
export function formatJobEnqueued(jobId: string | null | undefined): string {
  return jobId
    ? 'Job enqueued — it runs in the background'
    : 'Already queued — no new job was created';
}

/**
 * Toast summary for a venue backfill that reports per-row counts.
 * `verb` is the past-tense success verb for matched rows, e.g.
 * "Geocoded" or "Matched".
 */
export function formatVenueBackfill(
  verb: string,
  succeeded: number,
  failed: number,
  total: number,
): string {
  if (total === 0) {
    return 'Nothing to backfill — every venue is already complete';
  }
  const parts = [`${verb} ${succeeded}`];
  if (failed > 0) parts.push(`${failed} failed`);
  parts.push(`${total} total`);
  return parts.join(' · ');
}

/** Toast summary for the "Run setlist enrichment" action. */
export function formatSetlistRetry(
  queued: number,
  jobId: string | null | undefined,
): string {
  const head =
    queued === 0
      ? 'No new shows needed queueing'
      : `Queued ${queued} ${queued === 1 ? 'show' : 'shows'}`;
  return jobId ? `${head} · retry job started` : head;
}

/** Toast summary for the per-performer "Refresh corpus" action. */
export function formatCorpusFill(
  performerName: string,
  hasMbid: boolean,
): string {
  const head = `Corpus fill enqueued for ${performerName}`;
  return hasMbid
    ? head
    : `${head} — no MBID on file, the job will short-circuit`;
}

// ---------------------------------------------------------------------------
// Users panel (admin.listUsers). Wording matches the web /admin page.
// ---------------------------------------------------------------------------

/** "$0.42". Negative or non-finite amounts read as zero. */
export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  return `$${safe.toFixed(2)}`;
}

/** "$0.42 of $2.00": today's spend against the per-user daily cap. */
export function formatSpendOfCap(spentUsd: number, capUsd: number): string {
  return `${formatUsd(spentUsd)} of ${formatUsd(capUsd)}`;
}

/** "3 of 5": accounts using a feature against its limit. */
export function formatCountOfLimit(count: number, limit: number): string {
  return `${count} of ${limit}`;
}

export interface AdminUserCounts {
  approvedUsers: number;
  maxUsers: number;
  counts: {
    gmail: { enabled: number; limit: number };
    spotify: { enabled: number; limit: number };
  };
}

/** The three count lines above the user list. */
export function adminUserCountRows(data: AdminUserCounts): { label: string; value: string }[] {
  return [
    { label: 'Approved accounts', value: formatCountOfLimit(data.approvedUsers, data.maxUsers) },
    {
      label: 'Gmail import',
      value: formatCountOfLimit(data.counts.gmail.enabled, data.counts.gmail.limit),
    },
    {
      label: 'Spotify',
      value: formatCountOfLimit(data.counts.spotify.enabled, data.counts.spotify.limit),
    },
  ];
}

/** The note under the counts: which day the spend is for, and the cap. */
export function adminSpendNote(day: string, capUsd: number): string {
  return `Spend is for ${day} (UTC), against a cap of ${formatUsd(capUsd)} per account per day. The Gmail import and Spotify limits are set by Google and Spotify.`;
}

export interface AdminUserRow {
  name: string | null;
  email: string | null;
  isSelf: boolean;
  isAdmin: boolean;
  exempt: boolean;
  spentTodayUsd: number;
  capReachedToday: boolean;
}

/** What to call an account in labels and confirmations. */
export function adminUserName(user: Pick<AdminUserRow, 'name' | 'email'>): string {
  return user.name ?? user.email ?? 'Unnamed account';
}

/** Row title: the name, marked "(you)" for the signed-in admin and " · admin". */
export function adminUserTitle(user: AdminUserRow): string {
  return `${adminUserName(user)}${user.isSelf ? ' (you)' : ''}${user.isAdmin ? ' · admin' : ''}`;
}

/** The email line, only when the title is not already the email. */
export function adminUserEmailLine(user: Pick<AdminUserRow, 'name' | 'email'>): string | null {
  return user.name && user.email ? user.email : null;
}

/**
 * "$0.42 of $2.00 today", then "Cap reached" when the account hit its cap
 * today and "Not capped" for an exempt account (metered, never refused).
 */
export function adminUserSpendLine(user: AdminUserRow, capUsd: number): string {
  const parts = [`${formatSpendOfCap(user.spentTodayUsd, capUsd)} today`];
  if (user.capReachedToday) parts.push('Cap reached');
  if (user.exempt) parts.push('Not capped');
  return parts.join(' · ');
}

/** Toast text for a failed approve / feature change (the server's message). */
export function adminUserChangeError(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Could not save the change.';
}

/** Body of the confirmation shown before un-approving an account. */
export function unapproveConfirmText(name: string): string {
  return `${name} is signed out on their next request. Nothing is deleted.`;
}

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from '@showbook/db';
import { OAUTH_PATHS, validateAuthorizeRequest } from '@showbook/mcp';
import { isDemoUserId } from '@showbook/shared';
import Link from 'next/link';
import { auth } from '@/auth';
import { ShowbookMark } from '@/components/design-system';
import { flattenSearchParams, mcpBaseUrl } from '@/lib/mcp-web';
import { ConsentForm } from './ConsentForm';
import './consent.css';

export const metadata: Metadata = {
  title: 'Connect an app · Showbook',
  robots: { index: false },
};
export const dynamic = 'force-dynamic';

// The public shell hides its header on this page (see consent.css), so the
// card carries the same "Showbook home" link.
function Brand() {
  return (
    <Link href="/" className="mcp-consent__brand" aria-label="Showbook home">
      <ShowbookMark size={22} />
      <span>showbook</span>
    </Link>
  );
}

// OAuth consent screen for MCP clients (Claude, Claude Code, ...). Lives in
// the public route group so the signed-out case can bounce through /signin
// and come back here with the same query string.
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const params = flattenSearchParams(raw);
  const query = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => typeof e[1] === 'string'),
  ).toString();

  const session = await auth();
  // The demo account can't connect apps, so ask for a real sign-in.
  if (!session?.user?.id || isDemoUserId(session.user.id)) {
    const back = `${OAUTH_PATHS.authorizePage}${query ? `?${query}` : ''}`;
    redirect(`/signin?callbackUrl=${encodeURIComponent(back)}`);
  }

  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost';
  const proto = h.get('x-forwarded-proto') ?? 'https';
  const baseUrl = mcpBaseUrl(new Request(`${proto}://${host}${OAUTH_PATHS.authorizePage}`));
  const checked = await validateAuthorizeRequest(db, params, `${baseUrl}${OAUTH_PATHS.mcp}`);

  if (!checked.ok && !checked.redirectable) {
    return (
      <article className="mcp-consent">
        <Brand />
        <h1>Can&apos;t connect this app</h1>
        <p>{checked.message}</p>
      </article>
    );
  }
  if (!checked.ok) {
    // Invalid request with a trusted redirect URI: the consent POST turns
    // it into a spec-shaped error redirect without asking anything.
    return (
      <article className="mcp-consent">
        <Brand />
        <h1>Can&apos;t connect this app</h1>
        <p>{checked.message}</p>
        <ConsentForm params={params} errorOnly />
      </article>
    );
  }

  const redirectHost = new URL(checked.value.redirectUri).host;
  return (
    <article className="mcp-consent">
      <Brand />
      <h1>Connect {checked.value.clientName} to Showbook?</h1>
      <p>
        Signed in as <strong>{session.user.email ?? 'you'}</strong>. Approving lets this app read
        your shows, artists, venues, setlists and stats, add new shows, and follow or unfollow
        artists and venues. It can&apos;t edit or delete shows.
      </p>
      <p className="mcp-consent__host">
        After approval you&apos;ll be sent to <code>{redirectHost}</code>. Only continue if you
        started this from an app you trust.
      </p>
      <p className="mcp-consent__note">
        You can disconnect it any time from Preferences → Connected apps.
      </p>
      <ConsentForm params={params} />
    </article>
  );
}

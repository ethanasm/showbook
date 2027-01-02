/**
 * Puts tonight's show on the lock screen and in the Dynamic Island while the
 * app is open, keeps it up to date, and takes it away once the show is over or
 * the person signs out. Renders nothing, and does nothing in a build without
 * the native code (`lib/live-activity/native.ts`).
 */
import React from 'react';
import { AppState } from 'react-native';
import { needsSubscription, nextLivePlan } from '@showbook/shared';
import { useAuth } from '@/lib/auth';
import { useCachedQuery } from '@/lib/cache';
import { homeHeadliner } from '@/lib/home-format';
import { liveSession, useLiveActivity } from '@/lib/live-activity';
import type { LiveSession } from '@/lib/live-activity/session';
import { useNetwork } from '@/lib/network';
import { reportClientEvent } from '@/lib/telemetry';
import { trpc } from '@/lib/trpc';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { useSubscription } from '@/lib/useSubscription';

const failed = (err: unknown) =>
  reportClientEvent({ event: 'live_activity.failed', level: 'warn', message: err instanceof Error ? err.name : 'unknown' });

export function LiveActivityBridge(): React.JSX.Element | null {
  return liveSession ? <Active session={liveSession} /> : null;
}

function Active({ session }: { session: LiveSession }): React.JSX.Element | null {
  const { user, isLoading } = useAuth();
  const userId = user?.id ?? null;
  React.useEffect(() => {
    void session.load();
  }, [session]);
  React.useEffect(() => {
    if (isLoading) return;
    if (!userId) session.leave().catch(failed);
  }, [isLoading, session, userId]);
  return userId ? <ForShow key={userId} session={session} /> : null;
}

function ForShow({ session }: { session: LiveSession }): null {
  const { client } = trpc.useUtils();
  const { online } = useNetwork();
  const { hidden } = useLiveActivity();
  const minute = useMinuteClock();
  const [opened, setOpened] = React.useState(0);
  React.useEffect(() => {
    const change = AppState.addEventListener('change', (state) => {
      if (state === 'active') setOpened(Date.now());
    });
    return () => change.remove();
  }, []);

  // The same copy as Home's, so it is there offline too.
  const shows = useCachedQuery({
    queryKey: ['mobile', 'home', 'shows.list'],
    queryFn: () => client.shows.list.query({}),
  });
  const access = useSubscription({ enabled: true });
  const { data } = shows;
  const { plan, isLoading, failed: unknown, status } = access;
  const held = !plan && needsSubscription(status);

  React.useEffect(() => {
    if (!data || hidden === null || isLoading || unknown) return;
    // Everything while nothing is sold, every show with Pro, and the pass's own.
    const mine = data.filter((show) => !held && (!plan || plan.tier === 'pro' || plan.pass?.id === show.id));
    const next = nextLivePlan(
      mine.map((show) => ({ ...show, title: homeHeadliner(show) })),
      { now: Math.max(minute, opened), hidden, offline: !online },
    );
    session.sync(next).catch(failed);
  }, [data, held, hidden, isLoading, unknown, minute, online, opened, plan, session]);

  return null;
}

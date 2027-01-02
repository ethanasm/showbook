'use client';

import { useState } from 'react';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createTRPCReact } from '@trpc/react-query';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { DEMO_READ_ONLY_MESSAGE, followLimitOf, isDemoReadOnly, isSubscriptionRequired } from '@showbook/shared';
import type { AppRouter } from '@showbook/api';
import { FollowLimitDialog } from '@/components/alerts/FollowLimitDialog';
import { askFollowLimit } from './follow-limit';
import { buildTrpcHttpLink } from './trpc-links';
import {
  createDailyLimitToastGate,
  dailyLimitCopy,
  getDailyLimit,
  shouldRetryQuery,
} from './daily-limit';

export const trpc = createTRPCReact<AppRouter>();
export type RouterInputs = inferRouterInputs<AppRouter>;
export type RouterOutputs = inferRouterOutputs<AppRouter>;

function getBaseUrl() {
  if (typeof window !== 'undefined') return '';
  return `http://localhost:${process.env.PORT ?? 3001}`;
}

// Meta type augmentation: per-mutation `meta` lets callers opt into the
// global toast surface. `successToast` fires a sonner success on resolve;
// `errorToast` overrides the default error message (set to `false` to
// silence the global error toast for mutations that handle errors inline).
// `dailyLimitToast: false` silences only the "daily limit reached" toast,
// for mutations whose screen shows the DailyLimitNotice itself; their
// other errors still toast.
// `inlineError: true` is for a mutation whose screen shows its failures
// itself: no generic error toast, but the demo and daily-limit ones stay.
declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      successToast?: string;
      errorToast?: string | false;
      dailyLimitToast?: false;
      inlineError?: boolean;
    };
  }
}

// One daily-limit toast per limit kind per minute, however many refused
// mutations land in that window.
const allowDailyLimitToast = createDailyLimitToastGate();

/** A follow sent again with the one it takes the place of. */
const isReplacing = (vars: unknown): boolean => typeof vars === 'object' && vars !== null && 'replacing' in vars && !!vars.replacing;

function defaultErrorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    const m = (err as { message: string }).message;
    if (m.length > 0 && m.length < 200) return m;
  }
  return 'Something went wrong';
}

/** One error at a time for each thing acted on. */
function errorToastId(key: readonly unknown[] | undefined, variables: unknown): string {
  const { showId, announcementId, venueId, performerId } = (variables ?? {}) as Record<string, unknown>;
  return `error-${JSON.stringify([key, showId ?? announcementId ?? venueId ?? performerId])}`;
}

export function TRPCProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // The app's layout checks this on a page load; this covers a
        // subscription that ends while the app is open.
        queryCache: new QueryCache({
          onError: (err) => {
            if (isSubscriptionRequired(err)) router.replace('/subscribe');
          },
        }),
        mutationCache: new MutationCache({
          onSuccess: (_data, vars, _ctx, mutation) => {
            // It worked this time, so the last failure is out of date.
            toast.dismiss(errorToastId(mutation.options.mutationKey, vars));
            // The dialog that asked which one gives way says so itself.
            if (isReplacing(vars)) return;
            const msg = mutation.meta?.successToast;
            if (typeof msg === 'string' && msg.length > 0) {
              toast.success(msg);
            }
          },
          onError: (err, vars, _ctx, mutation) => {
            // The dialog is up already and says what went wrong.
            if (isReplacing(vars)) return;
            const limit = followLimitOf(err);
            if (limit) {
              askFollowLimit({ limit, retry: (replacing) => mutation.execute({ ...(vars as object), replacing }) });
              return;
            }
            // Every write in the shared demo account is refused the same way,
            // so say that instead of each screen's own failure message.
            if (isDemoReadOnly(err)) {
              toast.info(DEMO_READ_ONLY_MESSAGE, { id: 'demo-read-only' });
              return;
            }
            if (isSubscriptionRequired(err)) {
              router.replace('/subscribe');
              return;
            }
            const override = mutation.meta?.errorToast;
            if (override === false) return;
            // Safety net for the per-user daily cap: any mutation without
            // its own inline notice says what is paused and until when,
            // instead of a generic failure.
            const dailyLimit = getDailyLimit(err);
            if (dailyLimit) {
              if (mutation.meta?.dailyLimitToast === false) return;
              if (!allowDailyLimitToast(dailyLimit.limit)) return;
              const copy = dailyLimitCopy(dailyLimit);
              toast.error(copy.title, {
                id: `daily-limit-${dailyLimit.limit}`,
                description: copy.body,
              });
              return;
            }
            if (mutation.meta?.inlineError) return;
            const msg = typeof override === 'string' && override.length > 0
              ? override
              : defaultErrorMessage(err);
            toast.error(msg, { id: errorToastId(mutation.options.mutationKey, vars) });
          },
        }),
        defaultOptions: {
          queries: {
            staleTime: 30 * 1000,
            refetchOnWindowFocus: false,
            // A daily-limit refusal can't clear before the reset: never
            // retry it. Everything else keeps React Query's default.
            retry: shouldRetryQuery,
          },
        },
      })
  );

  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [buildTrpcHttpLink(`${getBaseUrl()}/api/trpc`)],
    })
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
        <FollowLimitDialog />
      </QueryClientProvider>
    </trpc.Provider>
  );
}

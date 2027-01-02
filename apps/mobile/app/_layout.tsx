/**
 * Root layout — provider chain for the entire mobile app.
 *
 * Provider order (outermost → innermost):
 *   GestureHandlerRootView   (required by react-native-gesture-handler)
 *   RootSafeAreaProvider     (insets for notches/home indicators, also
 *                            published as the window's, for tab modals)
 *   ThemeProvider            (color tokens, dark/light)
 *   AuthProvider             (must wrap tRPC because tRPC needs the token)
 *   tRPC Provider            (sub-component reads useAuth() to mint client)
 *   QueryClientProvider      (mounted via the same sub-component)
 *   Slot                     (the active route)
 *
 * The trpc client is created once per app session. Its `getToken` getter
 * reads from a ref that we keep in sync with useAuth().token, so the client
 * sees the latest token after sign-in/sign-out without being recreated.
 *
 * Font loading: loadAppFonts() is called during mount with the splash
 * screen kept visible until fonts are ready. Figtree 400-800 is loaded via
 * `@expo-google-fonts/figtree` and registered under 'Figtree 400'..'Figtree 800'
 * family names (see lib/fonts.ts).
 */

// MUST be the first import in this file. `crash-reporter` has a side
// effect at module load — it installs `global.ErrorUtils.setGlobalHandler`
// + an `unhandledrejection` listener so uncaught JS errors at cold
// launch POST to /api/mobile/crash-report with their message + stack.
// Without this, RN's native handler logs only the bridge wrapper to
// Play Console (the JS message is lost), which is what made the
// post-SDK-56 boot-time JavascriptException impossible to diagnose
// from the crash reports. See `lib/crash-reporter.ts` header.
import '@/lib/crash-reporter';

import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClientProvider, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { RootSafeAreaProvider } from '../components/WindowInsets';
import { StatusBar } from 'expo-status-bar';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Linking from 'expo-linking';

import { ThemeProvider, useTheme } from '@/lib/theme';
import { AuthProvider, signOutAndRedirect, useAuth } from '@/lib/auth';
import { trpc, createQueryClient, createTrpcClient } from '@/lib/trpc';
import { setMobileTelemetryLogger } from '@/lib/telemetry';
import { CacheBridge } from '@/lib/cache/CacheBridge';
import { clearCacheOnSignOut, setCacheUser } from '@/lib/cache';
import { swallowAlreadyInState } from '@/lib/write-errors';
import { stopWarmups, warmCacheForOfflineUse } from '@/lib/cache/warmup';
import { useForegroundWarmup } from '@/lib/cache/useForegroundWarmup';
import { loadAppFonts } from '@/lib/fonts';
import { FeedbackProvider, useFeedback } from '@/lib/feedback';
import { DEMO_READ_ONLY_MESSAGE } from '@showbook/shared';
import { dailyLimitToastText } from '@/lib/daily-limit';
import { replayPlaylistExport } from '@/lib/setlist-intel/playlist-export-failure';
import {
  NetworkProvider,
  OfflineSyncProvider,
  useOfflineSync,
  useNetwork,
  type OutboxDispatch,
  type PendingMutation,
} from '@/lib/network';
import { ToastHost } from '../components/Toast';
import { BannerLayout } from '../components/BannerLayout';
import { DemoBanner } from '../components/DemoBanner';
import { SubscriptionGate } from '../components/SubscriptionGate';
import { ForwardedTicketsBanner } from '../components/ForwardedTicketsBanner';
import { sideSafeAreaScreenLayout } from '../components/SideSafeAreaLayout';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { PendingWritesDrawer } from '../components/PendingWritesDrawer';
import { PushBridge } from '../components/PushBridge';
import { PreviewMiniPlayer } from '../components/PreviewMiniPlayer';
import { PreviewPlayerProvider } from '@/lib/preview-player-provider';
import { SpotifySdkMount } from '../components/SpotifySdkMount';
import { BrandSplash } from '../components/BrandSplash';
import { readAndParsePkpassUri } from '@/lib/wallet/read-pkpass-uri';

// Keep the splash screen up until fonts are ready. Errors here are
// non-fatal — if preventAutoHideAsync rejects, the splash hides on its
// own schedule and the UI still renders once fontsLoaded flips to true.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout(): React.JSX.Element {
  const [fontsLoaded, setFontsLoaded] = React.useState(false);
  // Minimum on-screen time for the JS BrandSplash so it doesn't flash by on a
  // warm start where fonts resolve almost instantly.
  const [minSplashElapsed, setMinSplashElapsed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    // Dismiss the native splash as soon as JS is mounted and hand off to the
    // full-screen <BrandSplash/> below. The native splash on Android 12+ can
    // only render a small circle-masked icon, so we keep it up for the
    // shortest possible window and let our own splash be the readable logo +
    // wordmark the user actually sees. Both share the #0C0C0C background, so
    // the swap is seamless.
    SplashScreen.hideAsync().catch(() => undefined);
    const timer = setTimeout(() => {
      if (!cancelled) setMinSplashElapsed(true);
    }, 1100);
    loadAppFonts()
      .catch(() => undefined)
      .finally(() => {
        if (cancelled) return;
        setFontsLoaded(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  // Keep the branded splash up until fonts are ready (so the first painted
  // frame of the real UI isn't a flash of fallback-font text) and the minimum
  // display time has elapsed.
  if (!fontsLoaded || !minSplashElapsed) return <BrandSplash />;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <RootSafeAreaProvider>
        <ThemeProvider>
          <FeedbackProvider>
            <ErrorBoundary>
              <AuthProvider>
                <TrpcProviders>
                  <CacheBridge>
                    <NetworkProvider>
                      <OfflineBridge>
                        <PreviewPlayerProvider>
                          {/*
                           * Premium-gated mount of the native Spotify
                           * App Remote SDK. Renders nothing; registers
                           * a `FullTrackDriver` on the preview-player
                           * controller once `spotify.connectionStatus`
                           * reports `connected + product === premium`.
                           * Free / disconnected / no-app users skip
                           * this entirely and tap → deep-link instead.
                           */}
                          <SpotifySdkMount />
                          <ForwardedTicketsBanner />
                          <DemoBanner />
                          <SubscriptionGate />
                          <WalletShareBridge />
                          <PushBridge />
                          {/*
                           * Root <Stack>: see RootStack below. The banners
                           * sit above it and push it down.
                           */}
                          <BannerLayout>
                            <RootStack />
                          </BannerLayout>
                          <ToastHost />
                          <ThemedStatusBar />
                          <PendingWritesDrawerHost />
                          {/*
                           * Floating stop button — visible whenever the
                           * preview controller's `isPlaying` flag is set.
                           * Mounted at this level (above the Stack)
                           * so it survives navigation between Show /
                           * Artist / Song detail screens.
                           */}
                          <PreviewMiniPlayer />
                        </PreviewPlayerProvider>
                      </OfflineBridge>
                    </NetworkProvider>
                  </CacheBridge>
                </TrpcProviders>
              </AuthProvider>
            </ErrorBoundary>
          </FeedbackProvider>
        </ThemeProvider>
      </RootSafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Bridges tRPC's vanilla client into the offline outbox dispatcher. Lives
 * inside TrpcProviders + NetworkProvider so it can read both contexts.
 * Exists as its own component so the dispatcher captures the freshest
 * client without re-mounting OfflineSyncProvider.
 *
 * The dispatcher refuses to apply pending writes when there's no active
 * session, which closes a race where a sign-out + sign-in (different
 * user) happens mid-replay and queued writes from the previous user
 * would be applied with the new user's bearer token. Outbox rows also
 * belong to a user (`setCacheUser`), so once someone else signs in,
 * `replayOutbox` can't read them any more — enforcing the check here is
 * defence-in-depth.
 */
function OfflineBridge({ children }: { children: React.ReactNode }): React.JSX.Element {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const { showToast } = useFeedback();
  const userIdRef = React.useRef<string | null>(user?.id ?? null);
  React.useEffect(() => {
    userIdRef.current = user?.id ?? null;
  }, [user?.id]);

  const dispatch = React.useCallback<OutboxDispatch>(
    async (write) => {
      if (!userIdRef.current) {
        // Surface as a TRPCError-shaped object so `classifyError` in
        // `replayOutbox` treats it as a hard 401 (non-transient) and
        // doesn't burn the backoff schedule retrying.
        const err = new Error('No active session — replay aborted') as Error & {
          data?: { httpStatus?: number };
        };
        err.data = { httpStatus: 401 };
        throw err;
      }
      const c = utils.client;
      const payload = write.payload as never;
      const m: PendingMutation = write.mutation;
      switch (m) {
        case 'shows.create':
          return c.shows.create.mutate(payload);
        case 'shows.update':
          return c.shows.update.mutate(payload);
        case 'shows.delete':
          return swallowAlreadyInState(() => c.shows.delete.mutate(payload));
        case 'shows.updateState':
          return c.shows.updateState.mutate(payload);
        case 'shows.setSetlist':
          return c.shows.setSetlist.mutate(payload);
        case 'shows.setNotes':
          return c.shows.setNotes.mutate(payload);
        case 'shows.setPlan':
          return c.shows.setPlan.mutate(payload);
        case 'shows.setAttendance':
          return c.shows.setAttendance.mutate(payload);
        case 'shows.addMemory':
          return c.shows.addMemory.mutate(payload);
        case 'shows.setTicketStatus':
          return c.shows.setTicketStatus.mutate(payload);
        case 'venues.follow':
          return swallowAlreadyInState(() => c.venues.follow.mutate(payload));
        case 'venues.unfollow':
          return swallowAlreadyInState(() => c.venues.unfollow.mutate(payload));
        case 'venues.rename':
          return c.venues.rename.mutate(payload);
        case 'venues.resetName':
          return c.venues.resetName.mutate(payload);
        case 'performers.follow':
          return swallowAlreadyInState(() => c.performers.follow.mutate(payload));
        case 'performers.unfollow':
          return swallowAlreadyInState(() => c.performers.unfollow.mutate(payload));
        case 'preferences.update':
          return c.preferences.update.mutate(payload);
        case 'preferences.addRegion':
          return c.preferences.addRegion.mutate(payload);
        case 'preferences.removeRegion':
          // The server 404s when the region was already deleted from
          // another device — treat that as success so the queued row
          // doesn't stick forever.
          return swallowAlreadyInState(() => c.preferences.removeRegion.mutate(payload));
        case 'preferences.toggleRegion':
          return c.preferences.toggleRegion.mutate(payload);
        case 'spotify.createHypePlaylist':
        case 'spotify.createHeardPlaylist':
          // The card parks a `pending: true` sentinel in the
          // `spotify.existingPlaylist` cache while the row waits in the
          // outbox (and the cache persister carries it across restarts).
          // Replay is the only path that settles the row, so reconcile
          // here: on success the refetch swaps the sentinel for the real
          // playlist; on a terminal failure it clears the sentinel so the
          // card unlocks for a manual retry (offline refetches no-op, so
          // a still-queued row keeps its queued card).
          try {
            return m === 'spotify.createHypePlaylist'
              ? await c.spotify.createHypePlaylist.mutate(payload)
              : await c.spotify.createHeardPlaylist.mutate(payload);
          } finally {
            void utils.spotify.existingPlaylist.invalidate();
          }
        case 'appleMusic.createPlaylist':
          // Same sentinel as above.
          try {
            const input = { ...(payload as object), replay: true } as never;
            return await replayPlaylistExport(
              () => c.appleMusic.createPlaylist.mutate(input),
              'appleMusic',
              (text) => showToast({ kind: 'error', text }),
            );
          } finally {
            void utils.appleMusic.existingPlaylist.invalidate();
          }
        case 'discover.watchlist':
          // The server 409s when a show + link already exist; swallow so
          // a queued tap from a different device doesn't stick forever.
          return swallowAlreadyInState(() => c.discover.watchlist.mutate(payload));
        case 'discover.unwatchlist':
          // 404 fires when the show has already been removed.
          return swallowAlreadyInState(() => c.discover.unwatchlist.mutate(payload));
        default: {
          const _exhaustive: never = m;
          throw new Error(`Unknown pending mutation: ${String(_exhaustive)}`);
        }
      }
    },
    [showToast, utils],
  );
  // The screens still show what was on them before the changes went out.
  const queryClient = useQueryClient();
  const onSynced = React.useCallback(() => {
    void queryClient.invalidateQueries();
  }, [queryClient]);
  return (
    <OfflineSyncProvider dispatch={dispatch} userId={user?.id ?? null} onSynced={onSynced}>
      {children}
    </OfflineSyncProvider>
  );
}

/**
 * Listens for `.pkpass` share-sheet intents and routes parsed passes
 * into the Add Show form with fields pre-filled. iOS-only in practice —
 * Android Google Wallet doesn't expose pass JSON through share intents,
 * so the handler short-circuits on non-`.pkpass` URIs and is dead code
 * on Android until a separate path lands there.
 *
 * Lives inside the auth/tRPC/network provider chain so future
 * extensions (e.g. duplicate-check via `shows.findByWalletSerial`)
 * have access to a usable tRPC client and an active session.
 */
function WalletShareBridge(): null {
  const router = useRouter();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();

  React.useEffect(() => {
    let cancelled = false;

    const handle = async (uri: string | null | undefined) => {
      if (cancelled || !uri) return;
      // Loose pathname check — share-sheet URIs are file://… ending in
      // .pkpass; URL-encoded variants and query strings can sneak in
      // depending on the originating app.
      if (!/\.pkpass(\?|$)/i.test(uri)) return;

      const parsed = await readAndParsePkpassUri(uri);
      if (cancelled) return;
      if (!parsed) {
        showToast({ kind: 'error', text: "Couldn't read that ticket" });
        return;
      }

      // Best-effort duplicate check. Server-side dedup catches it too,
      // so failures here (offline, transient 500) fall through to the
      // form push instead of blocking the import.
      try {
        const existing = await utils.client.shows.findByWalletSerial.query({
          serialNumber: parsed.serialNumber,
        });
        if (existing?.id) {
          showToast({
            kind: 'info',
            text: 'Already in your library',
            action: {
              label: 'Open',
              onPress: () => router.push(`/show/${existing.id}`),
            },
          });
          return;
        }
      } catch {
        // ignore — proceed to form
      }

      router.push({
        pathname: '/add/form',
        params: {
          headliner: parsed.headliner ?? '',
          venueHint: parsed.venueName ?? '',
          dateHint: parsed.showDate ?? '',
          seatHint: parsed.seat ?? '',
          kindHint: parsed.kindHint ?? 'concert',
          source: 'wallet',
          walletSerial: parsed.serialNumber,
          walletPassType: parsed.passTypeIdentifier,
          walletDate: parsed.showDate ?? '',
          walletTime: parsed.startTime ?? '',
        },
      });
    };

    Linking.getInitialURL().then(handle).catch(() => undefined);
    const sub = Linking.addEventListener('url', ({ url }) => {
      void handle(url);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [router, showToast, utils]);

  return null;
}

/**
 * Root <Stack>. Exposes per-screen `presentation` options (modal + native
 * swipe-down) to leaf route files via `<Stack.Screen options={...} />`.
 * Defaults: header hidden, swipe-back gesture on. Each screen is padded
 * clear of the window's side safe areas (see SideSafeAreaLayout).
 */
function RootStack(): React.JSX.Element {
  return (
    <Stack
      screenOptions={{ headerShown: false, gestureEnabled: true }}
      screenLayout={sideSafeAreaScreenLayout}
    />
  );
}

/**
 * Routes the StatusBar style to the resolved theme mode so dark
 * surfaces get light glyphs and vice versa. Lives inside ThemeProvider
 * so it sees the current `mode`; the `expo-status-bar` component
 * updates the native bar on each render.
 */
function ThemedStatusBar(): React.JSX.Element {
  const { mode } = useTheme();
  return <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />;
}

function PendingWritesDrawerHost(): React.JSX.Element {
  const sync = useOfflineSync();
  const network = useNetwork();
  return (
    <PendingWritesDrawer
      open={sync.drawerOpen}
      onClose={sync.closeDrawer}
      entries={sync.entries}
      onRetry={sync.retry}
      onDiscard={sync.discard}
      online={network.online}
      syncing={sync.syncing}
    />
  );
}

function TrpcProviders({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { token, user, isLoading } = useAuth();
  // Set while rendering, not in an effect: a child query enabled by the new
  // token starts from its own effect, which runs before this component's.
  const tokenRef = React.useRef<string | null>(token);
  tokenRef.current = token;
  // In the same step, so a save the last person left running can't go out with
  // this session.
  if (user) setCacheUser(user.id);
  // A link can open the app on a screen that asks the server before the saved
  // session has been read. Without its token that is a 401, and a false
  // "Session expired" banner.
  const [sessionRead] = React.useState(() => {
    let done: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => (done = resolve));
    return { promise, done };
  });
  React.useEffect(() => {
    if (!isLoading) sessionRead.done();
  }, [isLoading, sessionRead]);

  // Both the QueryClient and the tRPC client are created exactly once.
  // The http link reads tokenRef.current when each request is made, so a
  // fresh sign-in or sign-out is reflected immediately.
  // The onUnauthorized hook routes through a ref so the once-created
  // client always reaches the current banner wiring below.
  const onUnauthorizedRef = React.useRef<() => void>(() => undefined);
  // A mutation refused by a daily limit, with no notice of its own at the
  // call site, gets one toast (deduped inside `createQueryClient`).
  const { showToast } = useFeedback();
  const showToastRef = React.useRef(showToast);
  React.useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);
  const [queryClient] = React.useState(() =>
    createQueryClient({
      onUnauthorized: () => onUnauthorizedRef.current(),
      onDailyLimit: (limit) =>
        showToastRef.current({
          kind: 'info',
          text: dailyLimitToastText(limit),
          durationMs: 6000,
        }),
    }),
  );
  const [trpcClient] = React.useState(() =>
    createTrpcClient(
      () => sessionRead.promise.then(() => tokenRef.current),
      () => showToastRef.current({ kind: 'info', text: DEMO_READ_ONLY_MESSAGE }),
      // `SubscriptionGate` asks again and takes them to the subscribe screen.
      () => void queryClient.invalidateQueries({ queryKey: [['subscription', 'status']] }),
    ),
  );
  useSessionExpiredBanner(onUnauthorizedRef);

  // Wire the mobile telemetry sink to the tRPC client so any failed
  // procedure (or out-of-band failure like an R2 PUT 403) round-trips to
  // Axiom via `telemetry.logEvent`. Reset on unmount so a torn-down
  // client doesn't keep getting hit.
  //
  // Auth-gating was the original sin of PR #301: we only fired reports
  // when `tokenRef.current` was set, so the most useful class of failure
  // (sign-in itself failing, expired tokens, 401s in a stale session)
  // never reached Axiom. The procedure is `publicProcedure` server-side
  // now, so the call works whether or not the bearer is present — the
  // server attributes the report to a userId if it can, null otherwise.
  React.useEffect(() => {
    setMobileTelemetryLogger((payload) => {
      void trpcClient.telemetry.logEvent
        .mutate({
          event: payload.event,
          message: payload.message,
          level: payload.level ?? 'error',
          context: payload.context,
        })
        .catch(() => undefined);
    });
    return () => setMobileTelemetryLogger(null);
  }, [trpcClient]);

  useSignOutCleanup(queryClient, user?.id ?? null);
  usePostSignInWarmup(trpcClient, queryClient, user?.id ?? null);
  useForegroundWarmup(trpcClient, queryClient, user?.id ?? null);

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}

/**
 * Global session-expiry surface. The QueryClient's `onUnauthorized`
 * hook (see `createQueryClient`) fires for every 401-rejected query or
 * mutation; this hook debounces that into a single persistent banner
 * with a "Sign in" action. Without it an expired session is invisible:
 * the offline-first cache keeps every screen looking populated while
 * background refetches 401 quietly (the 2026-07-05 incident — the user
 * browsed search/map/discover for a minute before finding sign-out by
 * hand). The pull-to-refresh toast covers the manual path; this covers
 * every other entry point.
 *
 * The banner only arms while a token is present (an anonymous 401 on
 * the sign-in screen is normal), dedupes to one instance, and clears
 * itself on any token transition (re-sign-in mints a new token;
 * sign-out makes it moot).
 */
function useSessionExpiredBanner(
  onUnauthorizedRef: React.MutableRefObject<() => void>,
): void {
  const { token, signOut } = useAuth();
  const { showBanner, dismissBanner } = useFeedback();
  const router = useRouter();
  const bannerIdRef = React.useRef<string | null>(null);
  const tokenRef = React.useRef<string | null>(token);
  tokenRef.current = token;

  React.useEffect(() => {
    onUnauthorizedRef.current = () => {
      if (!tokenRef.current) return; // signed out — 401s are expected
      if (bannerIdRef.current) return; // already showing
      bannerIdRef.current = showBanner({
        kind: 'error',
        text: 'Session expired — sign in again to sync.',
        action: {
          label: 'Sign in',
          onPress: () => {
            if (bannerIdRef.current) {
              dismissBanner(bannerIdRef.current);
              bannerIdRef.current = null;
            }
            void signOutAndRedirect(signOut, router);
          },
        },
      });
    };
    return () => {
      onUnauthorizedRef.current = () => undefined;
    };
  }, [onUnauthorizedRef, showBanner, dismissBanner, signOut, router]);

  // Any token transition invalidates the banner: a fresh sign-in mints a
  // new token, and sign-out lands on the sign-in screen anyway.
  React.useEffect(() => {
    if (bannerIdRef.current) {
      dismissBanner(bannerIdRef.current);
      bannerIdRef.current = null;
    }
  }, [token, dismissBanner]);
}

/**
 * Fires `warmCacheForOfflineUse` exactly once per sign-in (null → set
 * transition). Best-effort: failures are swallowed inside warm-up so the
 * sign-in flow never blocks on cache hydration. The warm-up walker also
 * runs `replayOutboxOnce` first to drain any queued writes from the
 * previous online session before we overwrite their cache slots with
 * fresh server state.
 */
function usePostSignInWarmup(
  trpcClient: ReturnType<typeof createTrpcClient>,
  queryClient: QueryClient,
  userId: string | null,
): void {
  const previousUserId = React.useRef<string | null>(userId);
  React.useEffect(() => {
    const prev = previousUserId.current;
    previousUserId.current = userId;
    if (prev || !userId) return;
    void warmCacheForOfflineUse({ client: trpcClient, queryClient }).catch(
      () => undefined,
    );
  }, [trpcClient, queryClient, userId]);
}

/**
 * Watches the `user` transition. When the previous render had a user and
 * the current render has none, drop everything tied to the old session:
 * the React Query in-memory cache and the SQLite-backed persisted cache.
 * The offline download stops first, so it can't put any of that back.
 * Changes that never reached the server stay on the phone for the same
 * account's next sign-in (`clearCacheOnSignOut`). Without this the next user — same
 * device, different account — sees the previous user's shows / venues /
 * outbox until each query refetches over the new bearer.
 */
function useSignOutCleanup(queryClient: QueryClient, userId: string | null): void {
  const previousUserId = React.useRef<string | null>(userId);
  React.useEffect(() => {
    const prev = previousUserId.current;
    previousUserId.current = userId;
    if (prev && !userId) {
      stopWarmups(queryClient);
      queryClient.clear();
      void clearCacheOnSignOut(prev);
    }
  }, [queryClient, userId]);
}

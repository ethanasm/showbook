import { router } from './trpc';
import { showsRouter } from './routers/shows';
import { venuesRouter } from './routers/venues';
import { performersRouter } from './routers/performers';
import { discoverRouter } from './routers/discover';
import { enrichmentRouter } from './routers/enrichment';
import { preferencesRouter } from './routers/preferences';
import { searchRouter } from './routers/search';
import { mediaRouter } from './routers/media';
import { spotifyRouter } from './routers/spotify';
import { spotifyImportRouter } from './routers/spotify-import';
import { appleMusicRouter } from './routers/apple-music';
import { adminRouter } from './routers/admin';
import { importsRouter } from './routers/imports';
import { setlistIntelRouter } from './routers/setlist-intel';
import { evalRouter } from './routers/eval';
import { songsRouter } from './routers/songs';
import { accountRouter } from './routers/account';
import { telemetryRouter } from './routers/telemetry';
import { mcpConnectionsRouter } from './routers/mcp-connections';
import { emailForwardingRouter } from './routers/email-forwarding';
import { walletRouter } from './routers/wallet';
import { alertsRouter } from './routers/alerts';
import { noticesRouter } from './routers/notices';
import { followsRouter } from './routers/follows';
import { pushRouter } from './routers/push';
import { passRouter } from './routers/pass';
import { salesRouter } from './routers/sales';
import { scheduleRouter } from './routers/schedule';
import { subscriptionRouter } from './routers/subscription';
export const appRouter = router({
  shows: showsRouter,
  venues: venuesRouter,
  performers: performersRouter,
  discover: discoverRouter,
  enrichment: enrichmentRouter,
  preferences: preferencesRouter,
  search: searchRouter,
  media: mediaRouter,
  spotify: spotifyRouter,
  spotifyImport: spotifyImportRouter,
  appleMusic: appleMusicRouter,
  imports: importsRouter,
  admin: adminRouter,
  setlistIntel: setlistIntelRouter,
  eval: evalRouter,
  songs: songsRouter,
  account: accountRouter,
  telemetry: telemetryRouter,
  mcpConnections: mcpConnectionsRouter,
  emailForwarding: emailForwardingRouter,
  wallet: walletRouter,
  subscription: subscriptionRouter,
  pass: passRouter,
  push: pushRouter,
  sales: salesRouter,
  schedule: scheduleRouter,
  alerts: alertsRouter,
  notices: noticesRouter,
  follows: followsRouter,
});

export type AppRouter = typeof appRouter;

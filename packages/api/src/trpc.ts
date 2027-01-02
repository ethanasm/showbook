import { initTRPC, TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import superjson from 'superjson';
import { eq } from 'drizzle-orm';
import { db, users } from '@showbook/db';
import { child } from '@showbook/observability';
import { isAdminEmail } from './admin';
import { isCostExemptEmail, runAsUser } from './cost-actor';
import { DailyLimitError, PlanRequiredError, type DailyLimitInfo } from './daily-limit';
import { FollowLimitError } from './follow-caps';
import { enforceRateLimit } from './rate-limit';
import { DemoReadOnlyError, isDemoLookup } from './demo';
import { assertAiConsent, type AiConsentKind } from './ai-consent';
import { assertCanCall, SubscriptionRequiredError } from './subscription';
import { noteTimeZone } from './time-zone';
import { noteUserActive } from './user-activity';
import { isDemoEnabled, isDemoUserId, todayInTimeZone } from '@showbook/shared';
import {
  featureDisabledError,
  musicServices,
  type AccessFeature,
} from './user-access';

const log = child({ component: 'api.trpc' });

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export interface Session {
  user: { id: string };
}

export interface CreateContextOptions {
  session: Session | null;
  /**
   * Best-effort client IP, used to rate-limit unauthenticated public
   * procedures (e.g. `telemetry.logEvent`). Optional: server-side callers
   * (RSC prefetch) don't supply it.
   */
  ip?: string | null;
  /**
   * HTTP method of the API request being served. Set only by the
   * `/api/trpc` route, and it is what turns on the `http.request` log:
   * server-side callers (RSC prefetch, MCP tools) are not API requests.
   */
  httpMethod?: string;
  /** The visitor's IANA time zone, from TIME_ZONE_HEADER or TIME_ZONE_COOKIE. */
  timeZone?: string | null;
  /** The visitor's two-letter country, from Cloudflare. */
  country?: string | null;
}

export function createContext(opts: CreateContextOptions) {
  return {
    db,
    session: opts.session,
    ip: opts.ip ?? null,
    ...(opts.timeZone ? { timeZone: opts.timeZone } : {}),
    ...(opts.country ? { country: opts.country } : {}),
    ...(opts.httpMethod ? { httpMethod: opts.httpMethod } : {}),
  };
}

export type Context = ReturnType<typeof createContext>;

/**
 * The visitor's calendar day. Use it, never the server's date or Postgres's
 * CURRENT_DATE, to decide whether a show is still ahead: production runs in
 * UTC, where a US evening is already tomorrow.
 */
export function requestToday(ctx: { timeZone?: string | null }): string {
  return todayInTimeZone(ctx.timeZone);
}

// ---------------------------------------------------------------------------
// tRPC init
// ---------------------------------------------------------------------------

const t = initTRPC.context<Context>().create({
  transformer: superjson,
  /**
   * Every daily-cap refusal carries `data.dailyLimit` (`{ limit, resetsAt }`)
   * so the clients can show one "daily limit reached" state without matching
   * on message text. Null for every other error.
   */
  errorFormatter({ shape, error }) {
    const limit = [error, error.cause].find((e) => e instanceof DailyLimitError);
    // Not something that resets at midnight (access-policy.ts).
    const planRequired = limit instanceof PlanRequiredError;
    const dailyLimit: DailyLimitInfo | null = limit && !planRequired ? limit.toInfo() : null;
    // The clients show one "this is the demo" message for these.
    const demoReadOnly = error instanceof DemoReadOnlyError;
    // And these take the user to the subscribe screen.
    const subscriptionRequired = error instanceof SubscriptionRequiredError;
    // And these ask which followed artist or venue gives way.
    const followLimit = error instanceof FollowLimitError ? error.info : null;
    return { ...shape, data: { ...shape.data, dailyLimit, demoReadOnly, subscriptionRequired, planRequired, followLimit } };
  },
});

export const router = t.router;

// ---------------------------------------------------------------------------
// Slow-procedure log
// ---------------------------------------------------------------------------

/**
 * Procedures at or past this wall-clock time log `trpc.slow`. Info level,
 * not warn: LLM-backed procedures (parseChat, extractCast) routinely take
 * a few seconds, and this is a breadcrumb for latency reports rather than
 * an alarm. Before it existed a "search took 30 seconds" report had
 * nothing in prod logs to attribute the time to: Ticketmaster successes
 * log at debug, so only failures were visible. Admin procedures skip it:
 * the operator backfills run inline for minutes by design.
 */
export const SLOW_PROCEDURE_MS = 3_000;

const logSlowProcedures = t.middleware(async ({ ctx, path, type, next }) => {
  const startedAt = Date.now();
  const result = await next();
  const durationMs = Date.now() - startedAt;
  if (durationMs >= SLOW_PROCEDURE_MS) {
    log.info(
      {
        event: 'trpc.slow',
        path,
        type,
        durationMs,
        ok: result.ok,
        userId: ctx.session?.user?.id ?? null,
      },
      'Slow tRPC procedure',
    );
  }
  return result;
});

/**
 * `http.request`, one line per procedure. Clients batch several procedures
 * into one HTTP request, so the procedure is the useful "route"; logging the
 * batch would hide which one was slow or failed. `withRequestLog` in
 * apps/web writes the same event for the plain route handlers.
 */
const logHttpRequests = t.middleware(async ({ ctx, path, next }) => {
  const method = ctx.httpMethod;
  if (!method) return next();
  const startedAt = Date.now();
  // Cleared for the procedure itself: one that calls another router through
  // `createCaller(ctx)` is still one API request.
  const result = await next({ ctx: { httpMethod: undefined } });
  log.info(
    {
      event: 'http.request',
      method,
      route: `trpc/${path}`,
      status: result.ok ? 200 : getHTTPStatusCodeFromError(result.error),
      durationMs: Date.now() - startedAt,
      userId: ctx.session?.user?.id ?? null,
    },
    'API request',
  );
  return result;
});

export const publicProcedure = t.procedure.use(logHttpRequests).use(logSlowProcedures);

/**
 * A Ticketmaster (or setlist.fm) call refused because the user's daily share of the key is
 * used up reaches here as a `TmDailyShareError`, either thrown raw or as the
 * `cause` of a procedure's own TRPCError. Turn it into the daily-limit
 * response. Procedures that catch Ticketmaster rate limits and degrade
 * (global search, the import fan-out) never get this far, by design.
 */
const surfaceDailyLimits = t.middleware(async ({ next }) => {
  const result = await next();
  // Matched by name, not `instanceof`: the class lives in ticketmaster.ts,
  // and importing it here would make every router test that stubs that
  // module also stub the class.
  const cause = result.ok ? undefined : result.error.cause;
  if (cause instanceof Error && cause.name === 'TmDailyShareError') {
    throw new DailyLimitError('ticketmaster');
  }
  if (cause instanceof Error && cause.name === 'SetlistFmDailyShareError') {
    throw new DailyLimitError('setlistfm');
  }
  return result;
});

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

/** The columns both auth middlewares read on every call. */
const AUTH_USER_COLUMNS = {
  id: users.id,
  email: users.email,
  approved: users.approved,
  gmailEnabled: users.gmailEnabled,
  spotifyEnabled: users.spotifyEnabled,
  spotifyOn: users.spotifyOn,
  appleMusicOn: users.appleMusicOn,
};

/**
 * An account the operator un-approved is refused here on its next request,
 * whatever session it still holds. Same answer as a deleted user, so the
 * clients sign out. `=== false` because the column is NOT NULL: only an
 * explicit false is a refusal.
 */
function refuseIfUnapproved(user: { id: string; approved: boolean }): void {
  if (user.approved === false) {
    log.info(
      { event: 'auth.session_denied', userId: user.id, reason: 'not_approved' },
      'Request refused: account is not approved',
    );
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Account disabled' });
  }
}

/**
 * Every protected call a user makes counts against one ceiling, whatever the
 * procedure, so a script with a valid session can't keep the server busy
 * through procedures that have no limit of their own.
 *
 * The window is ten minutes, not one, because of the mobile offline sync
 * (`warmCacheForOfflineUse`): on a cold start and every six hours it makes
 * about 4 calls per show and venue and 3 per artist, as fast as the server
 * answers. An account with 100 shows and 300 artists sends about 2,200 calls
 * in one burst, and a refusal there silently leaves screens empty offline.
 */
export const REQUEST_WINDOW_MS = 10 * 60_000;
export function requestsPerTenMinutes(): number {
  const parsed = Number(process.env.SHOWBOOK_REQUESTS_PER_TEN_MINUTES);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 15_000;
}

const enforceAuth = t.middleware(async ({ ctx, type, path, next }) => {
  if (!ctx.session?.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  // Before the user lookup, so a refused call costs no query.
  enforceRateLimit(`api:${ctx.session.user.id}`, {
    max: requestsPerTenMinutes(),
    windowMs: REQUEST_WINDOW_MS,
  });
  const [user] = await ctx.db
    .select(AUTH_USER_COLUMNS)
    .from(users)
    .where(eq(users.id, ctx.session.user.id))
    .limit(1);
  if (!user) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'User not found' });
  }
  refuseIfUnapproved(user);
  if (isDemoUserId(user.id)) {
    if (!isDemoEnabled()) {
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'The demo is off' });
    }
    // The account is shared by every visitor (demo.ts), so nothing may write
    // to it. Queries, and the mutations that only look something up, stay open
    // and draw on its one per-user daily cap.
    if (type !== 'query' && !isDemoLookup(path)) throw new DemoReadOnlyError();
  }
  await assertCanCall(ctx.db, user.id, path);
  noteUserActive(ctx.db, user.id);
  if (!isDemoUserId(user.id)) noteTimeZone(ctx.db, user.id, ctx.timeZone);
  const session = ctx.session;
  const music = musicServices(user);
  const access = {
    gmail: user.gmailEnabled === true,
    spotify: music.spotify.available && music.spotify.on,
    appleMusic: music.appleMusic.available && music.appleMusic.on,
    music,
  };
  // Everything below this point that spends money (Places, Groq) or draws on
  // the Ticketmaster key is charged to this user (cost-actor.ts). The
  // exemption is re-derived from the DB email on every call, like admin.
  return runAsUser({ userId: user.id, exempt: isCostExemptEmail(user.email) }, () =>
    next({
      ctx: {
        ...ctx,
        session,
        access,
      },
    }),
  );
});

export const protectedProcedure = t.procedure
  .use(logHttpRequests)
  .use(logSlowProcedures)
  .use(surfaceDailyLimits)
  .use(enforceAuth);

/**
 * A protected procedure that also needs one of the per-user feature
 * switches (user-access.ts). The clients hide the entry points for an
 * account without the switch; this is the check that holds when they don't.
 */
function requireFeature(feature: AccessFeature | 'appleMusic') {
  return protectedProcedure.use(async ({ ctx, next }) => {
    if (!ctx.access[feature]) {
      log.info(
        { event: 'access.feature_denied', userId: ctx.session.user.id, feature },
        'Request refused: feature is not enabled for this account',
      );
      throw featureDisabledError(feature);
    }
    return next();
  });
}

/** Procedures that read the user's Gmail. */
export const gmailProcedure = requireFeature('gmail');

/** Refuses the call unless the user agreed to it going to the AI service. */
function refuseWithoutConsent(kind: AiConsentKind) {
  return t.middleware(async ({ ctx, next }) => {
    await assertAiConsent(ctx.db, ctx.session!.user!.id!, kind);
    return next();
  });
}

/** Procedures that send what the user typed or uploaded to the AI service. */
export const aiProcedure = protectedProcedure.use(refuseWithoutConsent('ai'));
/** Procedures that send the user's email to the AI service. */
export const gmailScanProcedure = gmailProcedure.use(refuseWithoutConsent('gmail'));
/** Procedures that act on the user's Spotify account. */
export const spotifyProcedure = requireFeature('spotify');
/** Procedures that act on the user's Apple Music account. */
export const appleMusicProcedure = requireFeature('appleMusic');

// Admin gate. Independent of `enforceAuth` so the intent is obvious at the
// call site. Re-derives admin status from the DB on every call (rather than
// trusting `session.user.email`), so a deleted/renamed/disabled user can't
// keep admin via a stale cookie.
const enforceAdmin = t.middleware(async ({ ctx, next }) => {
  if (!ctx.session?.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  const [user] = await ctx.db
    .select(AUTH_USER_COLUMNS)
    .from(users)
    .where(eq(users.id, ctx.session.user.id))
    .limit(1);
  if (!user) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'User not found' });
  }
  refuseIfUnapproved(user);
  if (!isAdminEmail(user.email)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Admin only' });
  }
  // Admin work is charged to the admin's own meter like any other user's;
  // the operator is normally also on the exempt list.
  return runAsUser({ userId: user.id, exempt: isCostExemptEmail(user.email) }, () =>
    next({
      ctx: {
        ...ctx,
        session: { user: { id: user.id } },
      },
    }),
  );
});

export const adminProcedure = t.procedure.use(logHttpRequests).use(enforceAdmin);

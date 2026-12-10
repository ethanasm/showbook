import { initTRPC, TRPCError } from '@trpc/server';
import superjson from 'superjson';
import { eq } from 'drizzle-orm';
import { db, users } from '@showbook/db';
import { child } from '@showbook/observability';
import { isAdminEmail } from './admin';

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
}

export function createContext(opts: CreateContextOptions) {
  return {
    db,
    session: opts.session,
    ip: opts.ip ?? null,
  };
}

export type Context = ReturnType<typeof createContext>;

// ---------------------------------------------------------------------------
// tRPC init
// ---------------------------------------------------------------------------

const t = initTRPC.context<Context>().create({
  transformer: superjson,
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

export const publicProcedure = t.procedure.use(logSlowProcedures);

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

const enforceAuth = t.middleware(async ({ ctx, next }) => {
  if (!ctx.session?.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  const [user] = await ctx.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, ctx.session.user.id))
    .limit(1);
  if (!user) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'User not found' });
  }
  return next({
    ctx: {
      ...ctx,
      session: ctx.session,
    },
  });
});

export const protectedProcedure = t.procedure
  .use(logSlowProcedures)
  .use(enforceAuth);

// Admin gate. Independent of `enforceAuth` so the intent is obvious at the
// call site. Re-derives admin status from the DB on every call (rather than
// trusting `session.user.email`), so a deleted/renamed/disabled user can't
// keep admin via a stale cookie.
const enforceAdmin = t.middleware(async ({ ctx, next }) => {
  if (!ctx.session?.user) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  const [user] = await ctx.db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.id, ctx.session.user.id))
    .limit(1);
  if (!user) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'User not found' });
  }
  if (!isAdminEmail(user.email)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Admin only' });
  }
  return next({
    ctx: {
      ...ctx,
      session: { user: { id: user.id } },
    },
  });
});

export const adminProcedure = t.procedure.use(enforceAdmin);

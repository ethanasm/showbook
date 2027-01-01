/**
 * The per-user daily spend cap.
 *
 * The rule: one user may cost the operator at most
 * `SHOWBOOK_USER_DAILY_BUDGET_USD` (default $0.50) per UTC day, summed across
 * every paid API.
 *
 * How it holds:
 *
 * - **One durable USD meter per user** (`user_spend`: `Scope.USER`,
 *   `Unit.USD_MICROS`, daily, in Postgres via `budget.ts`). Every paid call is
 *   charged to the current cost actor (`cost-actor.ts`) at list price.
 * - **Charges are taken before the call, gated.** A fixed-price call (Google
 *   Places) consumes its list price atomically and is refused if it would not
 *   fit. An LLM call reserves the model's worst case, then settles to the real
 *   token cost. Either way the meter can never pass the cap: nothing is
 *   admitted on a promise to count it later.
 * - **Places sub-caps** sit under the spend cap one by one: per-user daily counts of
 *   autocomplete requests, details calls and photo fetches.
 * - **Exempt accounts** (`SHOWBOOK_COST_EXEMPT_EMAILS`) are metered for
 *   visibility and refused only by the app-wide Groq and Places limits below.
 * - **System work** (crons, anything with no user behind it) draws on a fixed
 *   daily allowance (`SHOWBOOK_SYSTEM_DAILY_BUDGET_USD`), not on users.
 * - **Groq has a daily limit for the whole app** (`GROQ_DAILY_USD_LIMIT`,
 *   default $1), on top of the limits above. Every Groq call reserves from it:
 *   users, exempt accounts and system work, since they share one Groq key.
 *   Heavy users can pause AI for everyone until midnight UTC.
 * - **Google Places has one too** (`GOOGLE_PLACES_DAILY_USD_LIMIT`, default
 *   $3), on the same terms: autocomplete, details and photos together, for
 *   every account and the crons.
 * - **The deployment-wide ceiling is only a backstop.** It sums capped spend
 *   (users plus system), and its cap is max users x the per-user cap plus the
 *   system allowance, so it cannot trip unless a gate above it is broken.
 *
 * Refusals throw `DailyLimitError` (HTTP 429, `error.data.dailyLimit`).
 */

import {
  BudgetExceeded,
  counterKey,
  FailMode,
  Limit,
  LimitExceeded,
  Scope,
  scopeMap,
  ttlSeconds,
  Unit,
  usd,
  Window,
  type Context,
  type Reservation,
} from 'mcp-budget-governor';

import {
  admitCount,
  budgetBackend,
  budgetLog as log,
  COUNT_FAIL_MODE,
  ensureReady,
  governorFor,
  GROQ_MODELS,
  GROQ_PRICES,
  readPositiveNumber,
} from './budget';
import { currentCostActor, isClosedActor, type CostActor } from './cost-actor';
import {
  AI_PAUSED_MESSAGE,
  DailyLimitError,
  nextUtcMidnight,
  PlanRequiredError,
  PLACES_PAUSED_MESSAGE,
  type DailyLimitKind,
} from './daily-limit';
import { db } from '@showbook/db';
import { planCovers } from './access-policy';
import { accountPlan } from './account-plan';
import { COUNTED_LIMITS, groqSettledTodayMicros, recordLimitUse } from './limit-usage';

// ─────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────

/** Per-user daily cap in dollars, summed across every paid API. Default $0.50. */
export function userDailyBudgetUsd(): number {
  return readPositiveNumber('SHOWBOOK_USER_DAILY_BUDGET_USD', 0.5);
}

/** Daily allowance for work with no user behind it (crons). Default $2. */
export function systemDailyBudgetUsd(): number {
  return readPositiveNumber('SHOWBOOK_SYSTEM_DAILY_BUDGET_USD', 2);
}

/** Daily limit in dollars on Groq for the whole app, exempt accounts included. Default $1. */
export function groqDailyBudgetUsd(): number {
  const { env, fallback } = COUNTED_LIMITS.groq_spend_usd_day;
  return readPositiveNumber(env, fallback);
}

/** Daily limit in dollars on Google Places for the whole app, exempt accounts included. Default $3. */
export function placesDailyBudgetUsd(): number {
  const { env, fallback } = COUNTED_LIMITS.places_spend_usd_day;
  return readPositiveNumber(env, fallback);
}

/**
 * How many accounts the deployment admits. The admission gate
 * (`admission.ts`) stops creating accounts at this count, and the backstop
 * is sized from it. Default 100.
 */
export function maxUsers(): number {
  return Math.max(1, Math.floor(readPositiveNumber('SHOWBOOK_MAX_USERS', 100)));
}

/**
 * The deployment-wide backstop in dollars: every admitted user at their cap
 * plus the system allowance. Derived, not configured, so it cannot drift away
 * from the limits it backs.
 */
export function backstopBudgetUsd(): number {
  return maxUsers() * userDailyBudgetUsd() + systemDailyBudgetUsd();
}

// ─────────────────────────────────────────────────────────────────────
// Price table for fixed-price calls
// ─────────────────────────────────────────────────────────────────────

export type PaidSku = 'places.autocomplete' | 'places.details' | 'places.photo';

interface SkuSpec {
  /** List price, dollars per 1,000 calls. */
  usdPer1k: number;
  /** Per-user daily sub-cap: limit name, env knob, default. */
  subcap: { name: string; env: string; fallback: number };
}

/**
 * Google Places API (New) list prices, read from Google's Maps Platform
 * pricing page on 2026-12-12 (first paid tier, no free-usage credit applied,
 * so the meter over-counts while the monthly free caps last):
 *
 * - Autocomplete Requests: $2.83 / 1k. Every request is charged, including
 *   the ones a session token makes free (request 13 onward in a session that
 *   ends in a details call).
 * - Place Details Essentials: $5 / 1k. The mask in `google-places.ts` is kept
 *   to Essentials fields; adding a Pro field (`displayName`) would bill at
 *   $17 / 1k and this table would under-count.
 * - Place Details Photos (photo media): $7 / 1k.
 *
 * The IDs-only details call (`getPlacePhotoName`) is a $0 SKU and is not
 * metered.
 */
export const PAID_SKUS: Readonly<Record<PaidSku, SkuSpec>> = Object.freeze({
  'places.autocomplete': {
    usdPer1k: 2.83,
    subcap: {
      name: 'places_autocomplete',
      env: 'SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY',
      fallback: 100,
    },
  },
  'places.details': {
    usdPer1k: 5,
    subcap: { name: 'places_details', env: 'SHOWBOOK_PLACES_DETAILS_PER_DAY', fallback: 20 },
  },
  'places.photo': {
    usdPer1k: 7,
    subcap: { name: 'places_photos', env: 'SHOWBOOK_PLACES_PHOTOS_PER_DAY', fallback: 20 },
  },
});

/** One call's list price in USD millionths. */
export function skuPriceMicros(sku: PaidSku): number {
  return usd(PAID_SKUS[sku].usdPer1k / 1000);
}

export function placesSubcap(sku: PaidSku): number {
  const { env, fallback } = PAID_SKUS[sku].subcap;
  return Math.max(1, Math.floor(readPositiveNumber(env, fallback)));
}

// ─────────────────────────────────────────────────────────────────────
// Limits
// ─────────────────────────────────────────────────────────────────────

export const SPEND_LIMITS = {
  user: 'user_spend',
  system: 'system_spend',
  groq: 'groq_app_spend',
  places: 'places_app_spend',
  backstop: 'paid_spend',
  ticketmaster: 'tm_user_daily',
  ticketmasterUsers: 'tm_users_daily',
  setlistfmUser: 'setlistfm_user_daily',
  setlistfmUsers: 'setlistfm_users_daily',
  festivalFills: 'festival_fills_user_daily',
} as const;

function userSpendLimit(): Limit {
  return new Limit({
    name: SPEND_LIMITS.user,
    cap: usd(userDailyBudgetUsd()),
    window: Window.DAY,
    scope: Scope.USER,
    unit: Unit.USD_MICROS,
    // The library's default is fail-open. A money limit must not be: if the
    // counter store errors, the call is refused (see `meterUnavailable`).
    failMode: FailMode.CLOSED,
  });
}

function systemSpendLimit(): Limit {
  return new Limit({
    name: SPEND_LIMITS.system,
    cap: usd(systemDailyBudgetUsd()),
    window: Window.DAY,
    scope: Scope.GLOBAL,
    unit: Unit.USD_MICROS,
    failMode: FailMode.CLOSED,
  });
}

function groqSpendLimit(): Limit {
  return new Limit({
    name: SPEND_LIMITS.groq,
    cap: usd(groqDailyBudgetUsd()),
    window: Window.DAY,
    scope: Scope.GLOBAL,
    unit: Unit.USD_MICROS,
    failMode: FailMode.CLOSED,
  });
}

function placesSpendLimit(): Limit {
  return new Limit({
    name: SPEND_LIMITS.places,
    cap: usd(placesDailyBudgetUsd()),
    window: Window.DAY,
    scope: Scope.GLOBAL,
    unit: Unit.USD_MICROS,
    failMode: FailMode.CLOSED,
  });
}

function backstopLimit(): Limit {
  return new Limit({
    name: SPEND_LIMITS.backstop,
    cap: usd(backstopBudgetUsd()),
    window: Window.DAY,
    scope: Scope.GLOBAL,
    unit: Unit.USD_MICROS,
    breaker: true,
    gated: false, // spend already admitted by a gate above is always recorded
    failMode: FailMode.CLOSED,
  });
}

/**
 * One unit per user per day, taken the first time the user's USD meter
 * refuses a call. It makes `cost.cap.reached` fire once a day per user
 * instead of once per refused call, and the row it leaves is what the
 * spend report reads to list who hit the cap.
 */
function capHitLimit(): Limit {
  return new Limit({
    name: 'user_cap_hit',
    cap: 1,
    window: Window.DAY,
    scope: Scope.USER,
  });
}

function subcapLimit(sku: PaidSku): Limit {
  return new Limit({
    name: PAID_SKUS[sku].subcap.name,
    cap: placesSubcap(sku),
    window: Window.DAY,
    scope: Scope.USER,
    failMode: FailMode.CLOSED,
  });
}

// ─────────────────────────────────────────────────────────────────────
// Shared steps
// ─────────────────────────────────────────────────────────────────────

/**
 * Note that `userId` hit the $ cap today. Logs `cost.cap.reached` on the
 * first refusal of the UTC day only. Never throws: the refusal it rides on
 * must reach the caller either way.
 */
async function markCapReached(userId: string, detail: Record<string, unknown>): Promise<void> {
  try {
    const now = new Date();
    const key = counterKey(capHitLimit(), scopeMap({ user: userId }), now);
    const first = await budgetBackend().consume(key, 1, 1, ttlSeconds(Window.DAY, now));
    if (first.allowed) {
      log.info(
        { event: 'cost.cap.reached', userId, budgetUsd: userDailyBudgetUsd(), ...detail },
        'User reached the daily spend cap',
      );
    }
  } catch (err) {
    log.warn({ err, event: 'spend.meter_failed', userId }, 'Recording the cap hit failed');
  }
}

function refuse(limit: DailyLimitKind, actor: CostActor, detail: Record<string, unknown>): never {
  if (limit === 'spend' && actor.kind === 'user') {
    void markCapReached(actor.userId, detail);
  }
  log.info(
    {
      event: 'spend.rejected',
      limit,
      userId: actor.kind === 'user' ? actor.userId : null,
      actor: actor.kind,
      ...detail,
    },
    'Paid call refused: daily limit reached',
  );
  throw new DailyLimitError(limit);
}

/**
 * The counter store could not be read or written, so nothing is known about
 * what the actor has spent. A paid call is refused in that state: fail
 * closed. It surfaces as the `deployment` daily-limit kind so every caller's
 * existing handling applies (the venue field falls back to manual entry, a
 * job degrades), and logs at error level because the cause is an outage, not
 * a user at their cap.
 */
function meterUnavailable(
  actor: CostActor,
  detail: Record<string, unknown>,
  err: unknown,
): never {
  log.error(
    {
      err,
      event: 'spend.meter_unavailable',
      userId: actor.kind === 'user' ? actor.userId : null,
      actor: actor.kind,
      ...detail,
    },
    'Spend meter unavailable; paid call refused',
  );
  throw new DailyLimitError('deployment');
}

/** Work still running for an account that was deleted can't spend or use a shared key. */
function refusedAsDeleted(
  actor: CostActor,
  limit: DailyLimitKind | 'setlistfm',
  detail: Record<string, unknown> = {},
): boolean {
  if (actor.kind !== 'user' || !isClosedActor(actor)) return false;
  log.info(
    { event: 'spend.rejected', limit, reason: 'account_deleted', userId: actor.userId, actor: 'user', ...detail },
    'Call refused: the account was deleted',
  );
  return true;
}

/**
 * Before an actor spends: a deleted account can't, and for a capped one the
 * counter store has to be usable. An exempt account passes here and is
 * stopped, if the store really is down, by the app-wide limit it draws on next.
 */
async function assertMeterReady(actor: CostActor, detail: Record<string, unknown>): Promise<void> {
  const ready = await ensureReady();
  if (refusedAsDeleted(actor, 'spend', detail)) throw new DailyLimitError('spend');
  if (!ready && !isExempt(actor)) {
    meterUnavailable(actor, detail, new Error('budget counter schema is not ready'));
  }
}

/** Refuse when the deployment-wide backstop has tripped. */
async function assertBackstopIntact(actor: CostActor, detail: Record<string, unknown>): Promise<void> {
  let tripped: boolean;
  try {
    tripped = await governorFor(backstopLimit()).isTripped(SPEND_LIMITS.backstop);
  } catch (err) {
    meterUnavailable(actor, detail, err);
  }
  if (tripped) refuse('deployment', actor, detail);
}

/** Record capped spend on the backstop. Never throws; logs the trip once. */
async function recordOnBackstop(amountMicros: number): Promise<void> {
  if (amountMicros <= 0) return;
  try {
    const result = await governorFor(backstopLimit()).meter(SPEND_LIMITS.backstop, amountMicros);
    if (result.crossed) {
      log.warn(
        {
          event: 'spend.backstop.tripped',
          totalUsdMicros: result.total,
          budgetUsd: backstopBudgetUsd(),
        },
        'Deployment-wide spend backstop crossed; a per-user gate is not holding',
      );
    }
  } catch (err) {
    log.warn({ err, event: 'spend.meter_failed' }, 'Backstop metering failed');
  }
}

/** Record an exempt user's spend on their own meter, ungated. */
async function recordExempt(userId: string, amountMicros: number): Promise<void> {
  if (amountMicros <= 0) return;
  try {
    await governorFor(userSpendLimit()).meter(SPEND_LIMITS.user, amountMicros, { user: userId });
  } catch (err) {
    log.warn({ err, event: 'spend.meter_failed', userId }, 'Exempt-user metering failed');
  }
}

/**
 * One line per paid call, exempt accounts included. The snake_case keys are
 * Vacation Price Tracker's, so one dashboard query reads both apps. `api` is
 * the Places SKU or the Groq model.
 */
async function logPaidCall(
  actor: CostActor,
  api: string,
  costMicros: number,
  reservedMicros: number,
): Promise<void> {
  const plan = actor.kind === 'user' ? await accountPlan(actor.userId) : undefined;
  log.info(
    {
      event: 'spend.paid_call',
      api,
      userId: actor.kind === 'user' ? actor.userId : null,
      actor: actor.kind,
      cost_micros: costMicros,
      reserved_micros: reservedMicros,
      exempt: isExempt(actor),
      ...(plan ? { plan } : {}),
    },
    'Paid call metered',
  );
}

/** A Groq call's final cost: log it and count it toward the daily and monthly totals. */
async function finishLlmCall(
  actor: CostActor,
  model: string,
  costMicros: number,
  reservedMicros: number,
): Promise<void> {
  await logPaidCall(actor, model, costMicros, reservedMicros);
  const costUsd = costMicros / 1_000_000;
  // The first drives the 80% warning. The limit itself is `groqSpendLimit`,
  // which also holds the reservations of calls still running.
  await recordLimitUse('groq_spend_usd_day', costUsd);
  await recordLimitUse('groq_spend_usd', costUsd);
}

function isGovernorRefusal(err: unknown): boolean {
  return err instanceof LimitExceeded || err instanceof BudgetExceeded;
}

/**
 * Take `amountMicros` from the actor's own daily budget, or refuse.
 * Returns the reservation so the caller can settle it to a real cost.
 */
async function reserveFromActor(
  actor: Exclude<CostActor, { kind: 'user'; exempt: true }>,
  amountMicros: number,
  detail: Record<string, unknown>,
): Promise<{ reservation: Reservation; limit: Limit; context: Context }> {
  const limit = actor.kind === 'user' ? userSpendLimit() : systemSpendLimit();
  const context: Context = actor.kind === 'user' ? { user: actor.userId } : {};
  try {
    const reservation = await governorFor(limit).reserve(limit.name, amountMicros, context);
    return { reservation, limit, context };
  } catch (err) {
    if (isGovernorRefusal(err)) {
      // A system refusal surfaces as the deployment kind: there is no user to
      // tell, and callers on system paths catch and degrade.
      refuse(actor.kind === 'user' ? 'spend' : 'deployment', actor, detail);
    }
    // Anything else means the reservation was not taken (the store errored;
    // the limit is fail-closed so the library raises `BackendUnavailable`).
    // No reservation, no call.
    meterUnavailable(actor, detail, err);
  }
}

function isExempt(actor: CostActor): actor is { kind: 'user'; userId: string; exempt: true } {
  return actor.kind === 'user' && actor.exempt;
}

// ─────────────────────────────────────────────────────────────────────
// Fixed-price calls (Google Places)
// ─────────────────────────────────────────────────────────────────────

/** The UTC day this process last warned that the app's Places limit refused a call. */
let placesWarnedDay = '';

/**
 * Take one call's price from the whole app's daily Google Places limit, or
 * refuse. Like the app-wide Groq limit it stops exempt accounts and system
 * work too, and refuses all of them when the counter cannot be read.
 */
async function reserveFromPlacesLimit(
  actor: CostActor,
  sku: PaidSku,
  price: number,
): Promise<Reservation> {
  try {
    return await governorFor(placesSpendLimit()).reserve(SPEND_LIMITS.places, price, {});
  } catch (err) {
    if (!isGovernorRefusal(err)) meterUnavailable(actor, { sku }, err);
  }
  const fields = {
    event: 'spend.rejected',
    limit: 'places',
    scope: 'app',
    userId: actor.kind === 'user' ? actor.userId : null,
    actor: actor.kind,
    sku,
    budgetUsd: placesDailyBudgetUsd(),
  };
  const day = new Date().toISOString().slice(0, 10);
  const message = "Google Places call refused for everyone: the app's daily limit is used up";
  if (placesWarnedDay !== day) {
    // The first of the day is a warn: this affects everyone, not one user.
    placesWarnedDay = day;
    log.warn(fields, message);
  } else {
    log.info(fields, message);
  }
  // The clients already say "Venue search is paused until ..." for `places`,
  // and app versions already installed would not know a new kind.
  throw new DailyLimitError('places', new Date(), PLACES_PAUSED_MESSAGE);
}

/** An admitted Places call: log it and count it toward the day's 80% warning. */
async function finishPlacesCall(actor: CostActor, sku: PaidSku, price: number): Promise<void> {
  await logPaidCall(actor, sku, price, price);
  await recordLimitUse('places_spend_usd_day', price / 1_000_000);
}

/**
 * Charge one fixed-price call to the current cost actor and to the whole
 * app's daily Places limit, before making it. Throws `DailyLimitError` when
 * the actor's daily budget, the app's limit or the SKU's sub-cap cannot take
 * it; nothing is charged in that case.
 *
 * The charge stands even if the upstream call then fails: a request that
 * reached Google may have been billed, and over-counting is the safe side.
 */
export async function chargePaidCall(sku: PaidSku): Promise<void> {
  const actor = currentCostActor();
  const price = skuPriceMicros(sku);
  if (!(await planCovers(db, actor, { api: sku }))) throw new PlanRequiredError('places');
  await assertMeterReady(actor, { sku });

  if (isExempt(actor)) {
    await reserveFromPlacesLimit(actor, sku, price);
    await recordExempt(actor.userId, price);
    await finishPlacesCall(actor, sku, price);
    return;
  }

  await assertBackstopIntact(actor, { sku });
  const { reservation, limit } = await reserveFromActor(actor, price, { sku });
  // Give the dollars back when the call is not going to happen. Best effort:
  // if this fails too, the meter over-counts, never under.
  const refundActor = () => governorFor(limit).settle(reservation, 0).catch(() => undefined);
  let appWide: Reservation;
  try {
    appWide = await reserveFromPlacesLimit(actor, sku, price);
  } catch (err) {
    await refundActor();
    throw err;
  }

  // The sub-cap is a count that can't be handed back, so it is taken last.
  if (actor.kind === 'user') {
    const subcap = subcapLimit(sku);
    const giveBack = async () => {
      await refundActor();
      await governorFor(placesSpendLimit()).settle(appWide, 0).catch(() => undefined);
    };
    let allowed: boolean;
    try {
      allowed = (await governorFor(subcap).check({ user: actor.userId })).allowed;
    } catch (err) {
      await giveBack();
      meterUnavailable(actor, { sku }, err);
    }
    if (!allowed) {
      await giveBack();
      refuse('places', actor, { sku });
    }
  }

  await recordOnBackstop(price);
  await finishPlacesCall(actor, sku, price);
}

// ─────────────────────────────────────────────────────────────────────
// LLM calls (Groq)
// ─────────────────────────────────────────────────────────────────────

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export interface LlmCharge {
  /**
   * Reconcile the reservation to the real cost. Pass the usage Groq returned,
   * or `null` when Groq answered with an error and so billed nothing
   * (charged as zero). Idempotent, never throws.
   */
  settle(usage: LlmUsage | null): Promise<void>;
  /**
   * Close the charge at the full worst-case reservation. For a call whose
   * real cost cannot be known: a completion with no usage block, or a
   * request that timed out after Groq may have started generating.
   * Idempotent, never throws.
   */
  keepWorstCase(): Promise<void>;
}

export interface LlmCallBounds {
  /** Upper bound on prompt tokens. Default: the model's context window. */
  maxInputTokens?: number;
  /** The call's `max_completion_tokens`. Default: the model's maximum. */
  maxOutputTokens?: number;
}

/**
 * The most one call to `model` can cost, in USD millionths. With no bounds
 * given that is a full context window of input plus the model's largest
 * completion; a caller that knows its prompt size and sends a
 * `max_completion_tokens` passes both to reserve less.
 */
export function llmWorstCaseMicros(model: string, bounds: LlmCallBounds = {}): number {
  const spec = GROQ_MODELS[model];
  // Unknown model: let the price table raise its own UnknownModel error.
  if (!spec) return GROQ_PRICES.cost(model, { inputTokens: 0, outputTokens: 0 });
  const clamp = (given: number | undefined, max: number) =>
    given && given > 0 ? Math.min(Math.ceil(given), max) : max;
  return GROQ_PRICES.cost(model, {
    inputTokens: clamp(bounds.maxInputTokens, spec.contextWindow),
    outputTokens: clamp(bounds.maxOutputTokens, spec.maxCompletion),
  });
}

/** The UTC day this process last warned, per reason, that the app's Groq limit refused a call. */
const groqWarnedDay = new Map<string, string>();

/**
 * Waits between tries when running calls, not money spent, fill the limit.
 * They hold their worst case and give most of it back within seconds.
 */
let groqWaitsMs: readonly number[] = [2_000, 3_000, 5_000];

export function _setGroqWaitsForTests(waits: readonly number[]): void {
  groqWaitsMs = waits;
}

/**
 * Reserve `amountMicros` from the whole app's daily Groq limit, or refuse.
 * Unlike the per-user cap this one stops exempt accounts and system work too,
 * and refuses all of them when the counter cannot be read.
 *
 * A call that only fails to fit because of calls still running waits up to
 * 10 seconds for them. If it still doesn't fit it is refused like any other:
 * callers stop cleanly on a daily limit, and would read another error as "no
 * ticket in this email".
 */
async function reserveFromGroqLimit(
  actor: CostActor,
  amountMicros: number,
  model: string,
): Promise<Reservation> {
  for (let tries = 0; ; tries++) {
    try {
      return await governorFor(groqSpendLimit()).reserve(SPEND_LIMITS.groq, amountMicros, {});
    } catch (err) {
      if (!isGovernorRefusal(err)) meterUnavailable(actor, { model }, err);
    }
    const settled = await groqSettledTodayMicros().catch(() => null);
    const inFlight = settled !== null && settled + amountMicros <= usd(groqDailyBudgetUsd());
    const wait = groqWaitsMs[tries];
    if (inFlight && wait !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      continue;
    }
    const reason = inFlight ? 'in_flight' : 'spent';
    const fields = {
      event: 'spend.rejected',
      limit: 'groq',
      reason,
      settledUsdMicros: settled,
      userId: actor.kind === 'user' ? actor.userId : null,
      actor: actor.kind,
      model,
      reservedUsdMicros: amountMicros,
      budgetUsd: groqDailyBudgetUsd(),
    };
    const day = new Date().toISOString().slice(0, 10);
    const message = inFlight
      ? "Groq call refused: running calls hold the rest of the app's daily limit"
      : "Groq call refused for everyone: the app's daily limit is used up";
    if (groqWarnedDay.get(reason) !== day) {
      // The first of the day is a warn: this affects everyone, not one user.
      groqWarnedDay.set(reason, day);
      log.warn(fields, message);
    } else {
      log.info(fields, message);
    }
    // The clients already say "AI-assisted features are paused until ..." for
    // `ai`, and app versions already installed would not know a new kind.
    throw new DailyLimitError('ai', new Date(), AI_PAUSED_MESSAGE);
  }
}

/** Close the app-wide reservation at the call's cost. Never throws. */
async function settleGroqLimit(reservation: Reservation, costMicros: number): Promise<void> {
  try {
    await governorFor(groqSpendLimit()).settle(reservation, costMicros);
  } catch (err) {
    // It stays charged at the worst case: over-counted, not lost.
    log.warn({ err, event: 'spend.meter_failed' }, 'Groq app-wide settle failed');
  }
}

/**
 * Admit one LLM call for the current cost actor: reserve the model's worst
 * case from their daily budget and from the whole app's Groq limit, to be
 * settled to the real token cost.
 *
 * Throws `DailyLimitError` when the reservation does not fit, and the price
 * table's `UnknownModel` when the model has no price (an unpriced model must
 * not run unmetered).
 */
export async function reserveLlmSpend(
  model: string,
  bounds: LlmCallBounds = {},
): Promise<LlmCharge> {
  const actor = currentCostActor();
  const worstCase = llmWorstCaseMicros(model, bounds);
  if (!(await planCovers(db, actor, { api: model }))) throw new PlanRequiredError('ai');
  await assertMeterReady(actor, { model });
  const actualCost = (usage: LlmUsage | null): number =>
    usage
      ? GROQ_PRICES.cost(model, {
          inputTokens: usage.promptTokens ?? 0,
          outputTokens: usage.completionTokens ?? 0,
        })
      : 0;

  if (isExempt(actor)) {
    const appWide = await reserveFromGroqLimit(actor, worstCase, model);
    let settled = false;
    return {
      async settle(usage) {
        if (settled) return;
        settled = true;
        const actual = actualCost(usage);
        await settleGroqLimit(appWide, actual);
        await recordExempt(actor.userId, actual);
        if (usage) await finishLlmCall(actor, model, actual, worstCase);
      },
      async keepWorstCase() {
        if (settled) return;
        settled = true;
        await recordExempt(actor.userId, worstCase);
        await finishLlmCall(actor, model, worstCase, worstCase);
      },
    };
  }

  await assertBackstopIntact(actor, { model });
  const { reservation, limit } = await reserveFromActor(actor, worstCase, { model });
  let appWide: Reservation;
  try {
    appWide = await reserveFromGroqLimit(actor, worstCase, model);
  } catch (err) {
    // The call is not going to happen, so give the actor's dollars back. Best
    // effort: if this fails too, they are over-counted, never under.
    await governorFor(limit).settle(reservation, 0).catch(() => undefined);
    throw err;
  }
  // Set by `keepWorstCase`: the reservation is left consumed at its full
  // amount, which is what "charged at the worst case" means on the meter.
  let kept = false;

  return {
    async keepWorstCase() {
      if (kept || reservation.settled) return;
      kept = true;
      await recordOnBackstop(worstCase);
      await finishLlmCall(actor, model, worstCase, worstCase);
    },
    async settle(usage) {
      if (kept || reservation.settled) return;
      const actual = actualCost(usage);
      if (actual > worstCase) {
        // Cannot happen while GROQ_MODELS matches Groq's published limits and
        // the caller's bounds are true bounds. Recorded anyway (settle is
        // ungated), and loud, because it means the reservation no longer
        // bounds the call.
        log.warn(
          { event: 'spend.overrun', model, actualUsdMicros: actual, reservedUsdMicros: worstCase },
          'LLM call cost more than its worst-case reservation; check GROQ_MODELS and the caller bounds',
        );
      }
      try {
        await governorFor(limit).settle(reservation, actual);
      } catch (err) {
        // The reservation stays charged at the worst case: over-counted, not lost.
        log.warn({ err, model, event: 'spend.meter_failed' }, 'LLM spend settle failed');
      }
      await settleGroqLimit(appWide, actual);
      await recordOnBackstop(actual);
      // No usage means Groq billed nothing, so there is no paid call to log.
      if (usage) await finishLlmCall(actor, model, actual, worstCase);
    },
  };
}

// ─────────────────────────────────────────────────────────────────────
// Ticketmaster (free, but one key with a daily quota)
// ─────────────────────────────────────────────────────────────────────

/** Ticketmaster's daily call quota for the deployment's one key. */
export function tmDailyQuota(): number {
  const { env, fallback } = COUNTED_LIMITS.ticketmaster_requests;
  return Math.floor(readPositiveNumber(env, fallback));
}

/** Calls per day held back for the nightly crons. */
export function tmCronReserve(): number {
  return Math.floor(readPositiveNumber('SHOWBOOK_TM_CRON_RESERVE', 2000));
}

/** What all users together may take in a day: the quota less the cron reserve. */
export function tmUsersDailyPool(): number {
  return Math.max(1, tmDailyQuota() - tmCronReserve());
}

/** One festival poster looks up as many as 50 artists, so 120 fits two and some searching. */
const TM_USER_DAILY_CALLS = 120;

/**
 * The most one user may take of the Ticketmaster key in a day: 120, or an even
 * split of the pool when a small deployment makes that larger.
 */
export function tmUserDailyShare(): number {
  const explicit = readPositiveNumber('SHOWBOOK_TM_CALLS_PER_USER_PER_DAY', 0);
  if (explicit > 0) return Math.max(1, Math.floor(explicit));
  return Math.max(TM_USER_DAILY_CALLS, Math.floor(tmUsersDailyPool() / maxUsers()));
}

/** The UTC day this process last warned that the pool ran out. */
let tmPoolWarnedDay = '';

/**
 * Take one Ticketmaster call for the current user. Two limits, both per UTC
 * day: the user's own share, then a pool for all users together that leaves
 * the cron reserve alone. An even split across 100 accounts would be 30 calls
 * each, fewer than one festival poster can need. Returns false when either is
 * used up. System work and exempt users are not limited here: the reserve
 * exists for the former, and Ticketmaster's own quota is the stop for both.
 */
export async function takeTicketmasterCall(): Promise<boolean> {
  const actor = currentCostActor();
  if (refusedAsDeleted(actor, 'ticketmaster')) return false;
  if (!(await planCovers(db, actor, { api: 'ticketmaster' }))) return false;
  if (actor.kind !== 'user' || actor.exempt) return true;
  const limit = new Limit({
    name: SPEND_LIMITS.ticketmaster,
    cap: tmUserDailyShare(),
    window: Window.DAY,
    scope: Scope.USER,
    failMode: COUNT_FAIL_MODE,
  });
  const pool = new Limit({
    name: SPEND_LIMITS.ticketmasterUsers,
    cap: tmUsersDailyPool(),
    window: Window.DAY,
    scope: Scope.GLOBAL,
    failMode: COUNT_FAIL_MODE,
  });
  const refused = !(await admitCount(limit, { user: actor.userId }))
    ? 'user'
    : !(await admitCount(pool, {}))
      ? 'pool'
      : null;
  if (!refused) return true;
  const fields = { event: 'spend.rejected', limit: 'ticketmaster', scope: refused, userId: actor.userId, actor: 'user' };
  const day = new Date().toISOString().slice(0, 10);
  if (refused === 'pool' && tmPoolWarnedDay !== day) {
    // The first of the day is a warn: every user is affected, not just this one.
    tmPoolWarnedDay = day;
    log.warn(fields, 'Ticketmaster calls refused for all users: the daily pool is used up');
  } else {
    log.info(fields, 'Ticketmaster call refused: daily share used');
  }
  return false;
}

// ─────────────────────────────────────────────────────────────────────
// setlist.fm (free, but one key with a daily quota)
// ─────────────────────────────────────────────────────────────────────

/** setlist.fm's daily call quota for the deployment's one key. */
export function setlistfmDailyQuota(): number {
  const { env, fallback } = COUNTED_LIMITS.setlistfm_requests;
  return Math.floor(readPositiveNumber(env, fallback));
}

/** Calls per day held back for the crons (corpus refresh, MBIDs, retries). */
export function setlistfmCronReserve(): number {
  return Math.floor(readPositiveNumber('SHOWBOOK_SETLISTFM_CRON_RESERVE', 700));
}

/** The most one user may take in a day. */
export function setlistfmUserDailyCap(): number {
  return Math.max(1, Math.floor(readPositiveNumber('SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY', 150)));
}

function setlistfmLimits(): { own: Limit; pool: Limit } {
  const own = new Limit({
    name: SPEND_LIMITS.setlistfmUser,
    cap: setlistfmUserDailyCap(),
    window: Window.DAY,
    scope: Scope.USER,
    failMode: COUNT_FAIL_MODE,
  });
  const pool = new Limit({
    name: SPEND_LIMITS.setlistfmUsers,
    cap: Math.max(1, setlistfmDailyQuota() - setlistfmCronReserve()),
    window: Window.DAY,
    scope: Scope.GLOBAL,
    failMode: COUNT_FAIL_MODE,
  });
  return { own, pool };
}

/** setlist.fm calls in one festival fill (a 'predict' corpus fill's page cap). */
const FESTIVAL_FILL_CALLS = 3;
/** Festival fills one user's page views may queue in a day. */
export const FESTIVAL_FILLS_PER_USER_PER_DAY = 20;

/**
 * May this festival page queue one more setlist fill for the current user?
 * Counted when it is queued, not when it runs: the mobile offline sync opens
 * every festival at once, and the calls themselves are only counted later, in
 * the job. The daily number keeps fills to 60 of the user's 150 calls. A
 * share that is already used up refuses without counting.
 */
export async function takeFestivalFill(): Promise<boolean> {
  const actor = currentCostActor();
  if (refusedAsDeleted(actor, 'setlistfm')) return false;
  if (!(await planCovers(db, actor, { api: 'setlistfm' }))) return false;
  if (actor.kind !== 'user' || actor.exempt) return true;
  if ((await setlistfmCallsLeft()) < FESTIVAL_FILL_CALLS) return false;
  const limit = new Limit({
    name: SPEND_LIMITS.festivalFills,
    cap: FESTIVAL_FILLS_PER_USER_PER_DAY,
    window: Window.DAY,
    scope: Scope.USER,
    failMode: COUNT_FAIL_MODE,
  });
  return admitCount(limit, { user: actor.userId });
}

/**
 * How many setlist.fm calls the current user can still make today. For
 * callers that queue background lookups and would rather queue none than
 * have them refused. Unlimited for system work, exempt users, and while the
 * counters can't be read (the take itself still counts in memory).
 */
export async function setlistfmCallsLeft(): Promise<number> {
  const actor = currentCostActor();
  if (actor.kind !== 'user' || actor.exempt) return Number.POSITIVE_INFINITY;
  if (!(await ensureReady())) return Number.POSITIVE_INFINITY;
  const { own, pool } = setlistfmLimits();
  const now = new Date();
  try {
    const [usedOwn, usedPool] = await Promise.all([
      budgetBackend().peek(counterKey(own, scopeMap({ user: actor.userId }), now)),
      budgetBackend().peek(counterKey(pool, scopeMap({}), now)),
    ]);
    return Math.max(0, Math.min(own.cap - usedOwn, pool.cap - usedPool));
  } catch (err) {
    log.warn({ err, event: 'spend.meter_failed', userId: actor.userId }, 'Reading the setlist.fm share failed');
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Take one setlist.fm call for the current user. Two limits, both per UTC
 * day: the user's own cap, then a pool for all users together that leaves the
 * cron reserve alone, as for Ticketmaster. An even split would be about 7
 * calls each, which one setlist.fm import can need, so the pool is shared and
 * the per-user cap stops one account from taking all of it. System work and
 * exempt users are not limited here.
 */
export async function takeSetlistFmCall(): Promise<boolean> {
  const actor = currentCostActor();
  if (refusedAsDeleted(actor, 'setlistfm')) return false;
  if (!(await planCovers(db, actor, { api: 'setlistfm' }))) return false;
  if (actor.kind !== 'user' || actor.exempt) return true;
  const { own, pool } = setlistfmLimits();
  const allowed =
    (await admitCount(own, { user: actor.userId })) && (await admitCount(pool, {}));
  if (!allowed) {
    log.info(
      { event: 'spend.rejected', limit: 'setlistfm', userId: actor.userId, actor: 'user' },
      'setlist.fm call refused: daily share used',
    );
  }
  return allowed;
}

// ─────────────────────────────────────────────────────────────────────
// Read side
// ─────────────────────────────────────────────────────────────────────

export interface DailyUsage {
  spentUsd: number;
  budgetUsd: number;
  /** ISO timestamp of the next reset (UTC midnight). */
  resetsAt: string;
}

/**
 * The counter keys for one UTC day, for `spend-report.ts`, which reads the
 * counter table directly: the backend's `peek` only answers for the window
 * that is still open, and the report is about yesterday. A per-user key is
 * `prefix + userId + suffix`.
 */
export function spendCounterKeys(day: Date): {
  userSpend: { prefix: string; suffix: string };
  capHit: { prefix: string; suffix: string };
  system: string;
} {
  const SENTINEL = 'spendkeyprobe';
  const parts = (limit: Limit) => {
    const [prefix, suffix] = counterKey(limit, scopeMap({ user: SENTINEL }), day).split(SENTINEL);
    return { prefix: prefix ?? '', suffix: suffix ?? '' };
  };
  return {
    userSpend: parts(userSpendLimit()),
    capHit: parts(capHitLimit()),
    system: counterKey(systemSpendLimit(), scopeMap({}), day),
  };
}

/** A user's spend so far today, for the "daily usage" readout. Read-only. */
export async function userDailyUsage(userId: string, now: Date = new Date()): Promise<DailyUsage> {
  await ensureReady();
  let spentMicros = 0;
  try {
    spentMicros = await budgetBackend().peek(
      counterKey(userSpendLimit(), scopeMap({ user: userId }), now),
    );
  } catch (err) {
    log.warn({ err, event: 'spend.meter_failed', userId }, 'Reading daily usage failed');
  }
  return {
    spentUsd: spentMicros / 1_000_000,
    budgetUsd: userDailyBudgetUsd(),
    resetsAt: nextUtcMidnight(now).toISOString(),
  };
}

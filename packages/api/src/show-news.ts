/**
 * News from a forwarded email (`inbound-email/update.ts`) and the saved show
 * it is about: what the person is asked, and what is kept on the show once
 * they say so. It never touches the show's own date, start, seat or price.
 *
 * A code is private to the account. It is left out of every list and review
 * and only comes back from `revealCode`, which nothing caches.
 */

import { TRPCError } from '@trpc/server';
import { and, desc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { emailImports, shows, type Database, type EmailUpdate } from '@showbook/db';
import { instantInZone, isTimeZone, parseClockTime } from '@showbook/shared';
import { showDetails, type ReviewShow } from './import-review';
import { savedShows } from './saved-show-tickets';
import { matchTicket, nameKey, type SavedShow } from './ticket-match';

type Info = Extract<EmailUpdate, { kind: 'info' }>;
/** The update without its code. */
export type ShownUpdate = Exclude<EmailUpdate, { kind: 'sale' }> | (Omit<Extract<EmailUpdate, { kind: 'sale' }>, 'code'> & { hasCode: boolean });

export function shown(update: EmailUpdate): ShownUpdate {
  if (update.kind !== 'sale') return update;
  const { code, ...rest } = update;
  return { ...rest, hasCode: code !== null };
}

const DAY_MS = 86_400_000;
const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** Whether a sale is over, in the venue's time zone when it is known, else a day late rather than early. */
export function saleEnded({ closes }: Extract<EmailUpdate, { kind: 'sale' }>, timeZone: string | null, now: Date): boolean {
  if (!closes) return false;
  if (isTimeZone(timeZone)) return instantInZone(closes.date, closes.time ?? '23:59', timeZone) <= now;
  return closes.date < isoDay(now.getTime() - DAY_MS);
}

/** Saved shows still to come that the email names, whatever day it gives. */
async function sameTitle(db: Database, userId: string, update: EmailUpdate, now: Date): Promise<SavedShow[]> {
  const days = await db
    .selectDistinct({ date: shows.date })
    .from(shows)
    .where(and(eq(shows.userId, userId), isNotNull(shows.date), gte(shows.date, isoDay(now.getTime() - DAY_MS))));
  // A day that matches nothing still brings the watched shows with no date.
  const all = await savedShows(db, userId, [...days.flatMap((d) => d.date ?? []), isoDay(now.getTime())]);
  const named = [update.headliner, update.production_name].map(nameKey).filter(Boolean);
  return all.filter((show) => [show.production, ...show.headliners].some((name) => named.includes(nameKey(name))));
}

const MAX_INSTRUCTIONS = 6;

/** What is saved on a show from an earlier email. */
async function savedInfo(db: Database, userId: string, showId: string, exceptId: string) {
  const [row] = await db
    .select({ update: emailImports.update })
    .from(emailImports)
    .where(
      and(
        eq(emailImports.userId, userId),
        eq(emailImports.showId, showId),
        eq(emailImports.status, 'update_saved'),
        ne(emailImports.id, exceptId),
        sql`${emailImports.update}->>'kind' = 'info'`,
      ),
    )
    .orderBy(desc(emailImports.resolvedAt))
    .limit(1);
  const info = row?.update as Info | undefined;
  return { doors: info?.doors ?? null, entrance: info?.entrance ?? null, instructions: info?.instructions ?? [] };
}

/**
 * - `which`: no saved show is certainly the one; `choices` are those it could be.
 * - `none`: the person hasn't saved this show.
 * - `bought`: a sale, for a show they have a ticket to.
 * - `ended`: a sale that is over.
 * - `save`: it can go on `show`.
 */
export type NewsStep = 'which' | 'none' | 'bought' | 'ended' | 'save';

async function findRow(db: Database, userId: string, id: string) {
  const [row] = await db
    .select({
      status: emailImports.status,
      update: emailImports.update,
      showId: emailImports.showId,
      receivedAt: emailImports.receivedAt,
    })
    .from(emailImports)
    .where(and(eq(emailImports.id, id), eq(emailImports.userId, userId)));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'That message is not here any more.' });
  const open = (row.status === 'update' || row.status === 'update_saved') && row.update !== null;
  return { ...row, open };
}

export async function reviewNews(db: Database, userId: string, id: string, chosen?: string, now: Date = new Date()) {
  const row = await findRow(db, userId, id);
  if (!row.open || !row.update) return { open: false as const, showId: row.showId };
  const update = row.update;

  const fits = matchTicket({ ...update, seat: null }, await savedShows(db, userId, update.date ? [update.date] : []));
  const titled = await sameTitle(db, userId, update, now);
  const wanted = chosen ?? row.showId ?? (fits.kind === 'match' ? fits.show.id : undefined);
  const target = [...(fits.kind === 'match' ? [fits.show] : []), ...titled].find((show) => show.id === wanted);
  const details = await showDetails(db, target ? [target] : titled);
  const show = target ? (details[0] ?? null) : null;

  let step: NewsStep = 'save';
  if (!show) step = details.length > 0 ? 'which' : 'none';
  else if (update.kind === 'sale' && show.state !== 'watching') step = 'bought';
  else if (update.kind === 'sale' && saleEnded(update, show.timeZone, now)) step = 'ended';

  return {
    open: true as const,
    id,
    receivedAt: row.receivedAt,
    /** It is on the show already, and this is a second look. */
    saved: row.status === 'update_saved',
    step,
    update: shown(update),
    show,
    choices: show ? [] : details,
    /** What an earlier email, or the person, put on the show. */
    current: show && update.kind === 'info' ? await savedInfo(db, userId, show.id, id) : { doors: null, entrance: null, instructions: [] as string[] },
  };
}
export type NewsReview = Extract<Awaited<ReturnType<typeof reviewNews>>, { open: true }>;
export type { ReviewShow };

export const saveNewsInput = z.object({
  id: z.string().uuid(),
  showId: z.string().uuid(),
  /** For a venue's instructions: what the person settled on. Null clears it. */
  doors: z
    .string()
    .refine((value) => parseClockTime(value) === value)
    .nullish(),
  entrance: z.string().trim().max(100).nullish(),
});

/** Puts the news on the show. The newest of its kind is the one that counts. */
export async function saveNews(
  db: Database,
  userId: string,
  input: z.infer<typeof saveNewsInput>,
  now: Date = new Date(),
): Promise<void> {
  const review = await reviewNews(db, userId, input.id, input.showId, now);
  if (!review.open) throw new TRPCError({ code: 'CONFLICT', message: 'This was taken care of somewhere else.' });
  if (review.step !== 'save' || review.show?.id !== input.showId) {
    throw new TRPCError({ code: 'CONFLICT', message: 'This does not fit that show any more.' });
  }
  const { update, current } = review;
  const { kind } = update;
  // It takes the earlier one's place, so what only that one said comes along.
  const settled =
    update.kind === 'info'
      ? {
          doors: input.doors === undefined ? (update.doors ?? current.doors) : input.doors,
          entrance: input.entrance === undefined ? (update.entrance ?? current.entrance) : input.entrance || null,
          instructions: [...new Set([...update.instructions, ...current.instructions])].slice(0, MAX_INSTRUCTIONS),
        }
      : {};
  const mine = and(eq(emailImports.userId, userId), inArray(emailImports.status, ['update', 'update_saved']));
  const saved = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(emailImports)
      .set({
        status: 'update_saved',
        showId: input.showId,
        resolvedAt: now,
        update: sql`${emailImports.update} || ${JSON.stringify(settled)}::jsonb`,
      })
      .where(and(mine, eq(emailImports.id, input.id), isNotNull(emailImports.update)))
      .returning({ id: emailImports.id });
    if (!row) return false;
    await tx
      .update(emailImports)
      .set({ status: 'dismissed', update: null, resolvedAt: now })
      .where(
        and(
          eq(emailImports.userId, userId),
          eq(emailImports.status, 'update_saved'),
          eq(emailImports.showId, input.showId),
          ne(emailImports.id, input.id),
          sql`${emailImports.update}->>'kind' = ${kind}`,
        ),
      );
    return true;
  });
  if (!saved) throw new TRPCError({ code: 'CONFLICT', message: 'This was taken care of somewhere else.' });
}

/** Skip it, or take it off the show. What the email said is deleted. */
export async function dropNews(db: Database, userId: string, id: string, now: Date = new Date()): Promise<boolean> {
  const dropped = await db
    .update(emailImports)
    .set({ status: 'dismissed', update: null, resolvedAt: now })
    .where(and(eq(emailImports.userId, userId), eq(emailImports.id, id), inArray(emailImports.status, ['update', 'update_saved'])))
    .returning({ id: emailImports.id });
  return dropped.length > 0;
}

/** The code, for the one person whose mail it was in. */
export async function revealCode(db: Database, userId: string, id: string): Promise<string | null> {
  const { update } = await findRow(db, userId, id);
  return update?.kind === 'sale' ? update.code : null;
}

/** What is kept on a show, the newest first. A sale is left out once there is a ticket, or it is over. */
export async function newsOfShow(db: Database, userId: string, showId: string, now: Date = new Date()) {
  const rows = await db
    .select({ id: emailImports.id, update: emailImports.update, savedAt: emailImports.resolvedAt, state: shows.state })
    .from(emailImports)
    .innerJoin(shows, and(eq(shows.id, emailImports.showId), eq(shows.userId, userId)))
    .where(and(eq(emailImports.userId, userId), eq(emailImports.showId, showId), eq(emailImports.status, 'update_saved')))
    .orderBy(desc(emailImports.resolvedAt));
  return rows.flatMap(({ update, state, ...row }) =>
    !update || (update.kind === 'sale' && (state !== 'watching' || saleEnded(update, null, now)))
      ? []
      : [{ ...row, update: shown(update) }],
  );
}

/** Codes of sales that are over, and anything whose show is gone. Part of `prune/nightly`. */
export async function pruneNews(db: Database, now: Date = new Date()): Promise<{ codes: number; orphans: number }> {
  const codes = await db
    .update(emailImports)
    .set({ update: sql`jsonb_set(${emailImports.update}, '{code}', 'null')` })
    .where(
      and(
        sql`${emailImports.update}->>'code' IS NOT NULL`,
        sql`(coalesce(${emailImports.update}->'closes'->>'date', ${emailImports.update}->>'date', ${isoDay(now.getTime())}) < ${isoDay(now.getTime() - DAY_MS)}
          OR ${emailImports.receivedAt} < ${new Date(now.getTime() - 180 * DAY_MS).toISOString()}::timestamptz)`,
      ),
    )
    .returning({ id: emailImports.id });
  const orphans = await db
    .update(emailImports)
    .set({ status: 'dismissed', update: null })
    .where(and(eq(emailImports.status, 'update_saved'), sql`${emailImports.showId} IS NULL`))
    .returning({ id: emailImports.id });
  return { codes: codes.length, orphans: orphans.length };
}

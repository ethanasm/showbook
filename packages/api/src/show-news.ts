/**
 * News from a forwarded email (`inbound-email/update.ts`) and the saved show
 * it is about: what the person is asked, and what is kept on the show once
 * they say so. Only a change of plans touches the show's own date, start or
 * venue, and only with `SCHEDULE_CHANGES=on` (`schedule/email.ts`).
 *
 * A code is private to the account. It is left out of every list and review
 * and only comes back from `revealCode`, which nothing caches.
 */

import { TRPCError } from '@trpc/server';
import { and, desc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { emailImports, showPlans, shows, type Database, type EmailUpdate } from '@showbook/db';
import { instantInZone, isTimeZone, parseClockTime } from '@showbook/shared';
import { withoutCode } from './inbound-email/update';
import { applyEmailChange, saysWhatChanged } from './schedule/email';
import { scheduleChangesOn } from './schedule/night';
import { showDetails, type ReviewShow } from './import-review';
import { savedShows } from './saved-show-tickets';
import { matchTicket, nameKey, type SavedShow } from './ticket-match';

type Info = Extract<EmailUpdate, { kind: 'info' }>;
/** The update without its code. */
export type ShownUpdate = Exclude<EmailUpdate, { kind: 'sale' }> | (Omit<Extract<EmailUpdate, { kind: 'sale' }>, 'code'> & { hasCode: boolean });

export function shown(update: EmailUpdate): ShownUpdate {
  if (update.kind === 'info') {
    const { gave: _gave, night: _night, ...rest } = update;
    return rest;
  }
  if (update.kind !== 'sale') return update;
  const { code, ...rest } = withoutCode(update);
  return { ...rest, hasCode: code !== null };
}

const DAY_MS = 86_400_000;
const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** A zone the way an email writes it: "PT", "EST", "Central time". */
function writtenZone(zone: string): string | undefined {
  const [, region] = /^(p|m|c|e)(?:[sd]?t\b|acific|ountain|entral|astern)/i.exec(zone.trim()) ?? [];
  return region && { p: 'America/Los_Angeles', m: 'America/Denver', c: 'America/Chicago', e: 'America/New_York' }[region.toLowerCase()];
}

/** Whether a sale is over: by the zone in the email, or the venue's if it names none. Unsure, a day late rather than early. */
export function saleEnded({ closes }: Extract<EmailUpdate, { kind: 'sale' }>, timeZone: string | null, now: Date): boolean {
  if (!closes) return false;
  const zone = closes.zone ? writtenZone(closes.zone) : timeZone;
  if (isTimeZone(zone)) return instantInZone(closes.date, closes.time ?? '23:59', zone) <= now;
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
/** The time in a line that says nothing but when the doors open: "Doors open at 6:30 PM." */
function onlyDoors(line: string): string | null {
  const [, time] = /^(?:the )?doors?(?: will| are| now)?(?: opens?)?(?: at|:)? (\d[\d:]*\s?(?:[ap]\.?m\b\.?)?)[.!]?$/i.exec(line.trim()) ?? [];
  return time ? parseClockTime(time) : null;
}

/** What is saved on a show from an earlier email. */
async function savedInfo(db: Database, userId: string, showId: string, exceptId: string) {
  const [row] = await db
    .select({ update: emailImports.update, savedAt: emailImports.resolvedAt })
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
  const [plan] = await db
    .select({ doors: showPlans.doorsTime, entrance: showPlans.entrance, updatedAt: showPlans.updatedAt, current: sql<boolean>`${showPlans.forDate} IS NOT DISTINCT FROM ${shows.date}` })
    .from(showPlans)
    .innerJoin(shows, and(eq(shows.id, showPlans.showId), eq(shows.userId, userId)))
    .where(eq(showPlans.showId, showId));
  const info = row?.update as Info | undefined;
  return {
    planAt: plan?.updatedAt ?? null,
    /** What is still as the earlier email left it. An edit since makes it the person's. */
    gave: ((plan && row?.savedAt?.getTime() === plan.updatedAt.getTime() && info?.gave) || {}) as NonNullable<Info['gave']>,
    info: {
      doors: (plan?.current && plan.doors?.slice(0, 5)) || null, entrance: plan?.entrance ?? null, instructions: info?.instructions ?? [],
    },
  };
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
      resolvedAt: emailImports.resolvedAt,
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
  // Only a change is about a show on another day than the one it names.
  const titled = (await sameTitle(db, userId, update, now)).filter(
    (show) => update.kind === 'change' || !update.date || !show.date || show.date === update.date || show.id === row.showId,
  );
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
    applies: step === 'save' && show?.state !== 'past' && update.kind === 'change' && scheduleChangesOn() && saysWhatChanged(update),
    /** What an earlier email, or the person, put on the show. */
    current: show && update.kind === 'info' ? (await savedInfo(db, userId, show.id, id)).info : { doors: null, entrance: null, instructions: [] as string[] },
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

/** One sale, sent again. A saved code is only replaced by itself, and a sale without a name only by one that opens at the same time. */
function sameSale(a: EmailUpdate | null, b: EmailUpdate): boolean {
  if (a?.kind !== 'sale' || b.kind !== 'sale') return false;
  const program = nameKey(a.program);
  if (program !== nameKey(b.program) || a.opens?.date !== b.opens?.date) return false;
  return a.code === b.code ? Boolean(program) || a.opens?.time === b.opens?.time : Boolean(program) && !b.code;
}

/** Puts the news on the show, in place of what an earlier email said about the same thing. */
export async function saveNews(
  db: Database,
  userId: string,
  input: z.infer<typeof saveNewsInput>,
  now: Date = new Date(),
): Promise<void> {
  const conflict = (message: string) => new TRPCError({ code: 'CONFLICT', message });
  const waiting = await reviewNews(db, userId, input.id, input.showId, now);
  if (waiting.open && waiting.applies && waiting.show?.id === input.showId) {
    const result = await applyEmailChange(db, userId, input.id, { showId: input.showId, now });
    if (result !== 'applied' && result !== 'already') throw conflict('This does not fit that show any more.');
    return;
  }
  await db.transaction(async (transaction) => {
    const tx = transaction as unknown as Database;
    // Two emails saved at once take turns, so the second one sees the first.
    await tx.select({ id: shows.id }).from(shows).where(and(eq(shows.id, input.showId), eq(shows.userId, userId))).for('update');
    const before = await findRow(tx, userId, input.id);
    const review = await reviewNews(tx, userId, input.id, input.showId, now);
    if (!review.open) throw conflict('This was taken care of somewhere else.');
    const { update, current } = review;
    if (review.step !== 'save' || review.show?.id !== input.showId || update.kind === 'change') {
      throw conflict('This does not fit that show any more.');
    }
    let settled = {};
    if (update.kind === 'info') {
      // Sent again after a lost answer, or from a second device. What it gave the plan is still its own.
      const own = review.saved && before.showId === input.showId;
      if (own && (input.doors === undefined || input.doors === update.doors) && (input.entrance === undefined || (input.entrance || null) === update.entrance)) return;
      if (input.doors === undefined && update.doors && current.doors && update.doors !== current.doors) {
        throw conflict('Other doors were saved since.');
      }
      // It takes the earlier one's place, so what only that one said comes along.
      const doors = input.doors === undefined ? (update.doors ?? current.doors) : input.doors;
      // Except a sentence that only says doors open at a time that wasn't kept.
      const still = (from: { doors?: string | null; instructions: string[] }) =>
        from.instructions.filter((line) => !from.doors || from.doors === doors || onlyDoors(line) !== from.doors);
      const entry = { doors, entrance: input.entrance === undefined ? (update.entrance ?? current.entrance) : input.entrance || null };
      const earlier = await savedInfo(tx, userId, input.showId, input.id);
      const untouched = own && before.update?.kind === 'info' && before.resolvedAt?.getTime() === earlier.planAt?.getTime();
      const given = (untouched && (before.update as Info).gave) || earlier.gave;
      const gave: NonNullable<Info['gave']> = {};
      for (const field of ['doors', 'entrance'] as const) {
        if (entry[field] !== current[field]) gave[field] = { was: given[field] ? given[field].was : current[field] };
        else if (given[field]) gave[field] = given[field];
      }
      const [night] = await tx.select({ date: shows.date, venueId: shows.venueId }).from(shows).where(eq(shows.id, input.showId));
      const { date } = night!;
      // What somebody typed stays theirs when the email says nothing else.
      if (gave.doors || gave.entrance) {
        // The evening reads one plan. The same instant as the email's says who wrote it last (`eveningSource`).
        const set = { forDate: date, doorsTime: entry.doors, entrance: entry.entrance, updatedAt: now };
        await tx
          .insert(showPlans)
          .values({ showId: input.showId, ...set })
          .onConflictDoUpdate({
            target: showPlans.showId,
            // An end given for another day doesn't come along.
            set: { ...set, endsTime: sql`CASE WHEN ${showPlans.forDate} IS NOT DISTINCT FROM ${date}::date THEN ${showPlans.endsTime} END` },
          });
      }
      settled = {
        ...entry,
        gave,
        night,
        instructions: [...new Set([...still(update), ...still(current)])].slice(0, MAX_INSTRUCTIONS),
      };
    }
    const mine = and(eq(emailImports.userId, userId), inArray(emailImports.status, ['update', 'update_saved']), isNotNull(emailImports.update));
    const [row] = await tx
      .update(emailImports)
      .set({
        status: 'update_saved',
        showId: input.showId,
        resolvedAt: now,
        update: sql`${emailImports.update} || ${JSON.stringify(settled)}::jsonb`,
      })
      .where(and(mine, eq(emailImports.id, input.id)))
      .returning({ update: emailImports.update });
    if (!row) throw conflict('This was taken care of somewhere else.');
    const others = await tx
      .select({ id: emailImports.id, update: emailImports.update })
      .from(emailImports)
      .where(and(mine, eq(emailImports.status, 'update_saved'), eq(emailImports.showId, input.showId), ne(emailImports.id, input.id)));
    const replaced = others.filter((o) => o.update && (update.kind === 'info' ? o.update.kind === 'info' : sameSale(row.update, o.update)));
    if (replaced.length > 0) {
      await tx
        .update(emailImports)
        .set({ status: 'dismissed', update: null, resolvedAt: now })
        .where(inArray(emailImports.id, replaced.map((o) => o.id)));
    }
  });
}

/** Skip it, or take it off the show. What the email said is deleted. */
export async function dropNews(db: Database, userId: string, id: string, now: Date = new Date()): Promise<boolean> {
  return db.transaction(async (tx) => {
    const mine = and(eq(emailImports.userId, userId), eq(emailImports.id, id), inArray(emailImports.status, ['update', 'update_saved']));
    // The show first, as saving does, so the two never wait for each other.
    await tx
      .select({ id: shows.id })
      .from(shows)
      .where(and(eq(shows.userId, userId), inArray(shows.id, tx.select({ id: sql<string>`${emailImports.showId}` }).from(emailImports).where(mine))))
      .for('update');
    const [row] = await tx
      .select({ showId: emailImports.showId, savedAt: emailImports.resolvedAt, status: emailImports.status, update: emailImports.update })
      .from(emailImports)
      .where(mine)
      .for('update');
    if (!row) return false;
    await tx.update(emailImports).set({ status: 'dismissed', update: null, resolvedAt: now }).where(eq(emailImports.id, id));
    // What it put in the plan goes too, back to what was there, unless the person has edited the plan since.
    const gave = (row.status === 'update_saved' && row.update?.kind === 'info' && row.update.gave) || {};
    if (row.showId && row.savedAt && (gave.doors || gave.entrance)) {
      await tx
        .update(showPlans)
        .set({ ...(gave.doors && { doorsTime: gave.doors.was }), ...(gave.entrance && { entrance: gave.entrance.was }), updatedAt: now })
        .where(and(eq(showPlans.showId, row.showId), eq(showPlans.updatedAt, row.savedAt)));
    }
    return true;
  });
}

/** The code, for the one person whose mail it was in. */
export async function revealCode(db: Database, userId: string, id: string): Promise<string | null> {
  const { update } = await findRow(db, userId, id);
  return update?.kind === 'sale' ? update.code : null;
}

/** What is kept on a show, the newest first. A sale is left out once there is a ticket, or it is over. */
export async function newsOfShow(db: Database, userId: string, showId: string, now: Date = new Date()) {
  const rows = await db
    .select({ id: emailImports.id, update: emailImports.update, savedAt: emailImports.resolvedAt, state: shows.state, date: shows.date, venueId: shows.venueId })
    .from(emailImports)
    .innerJoin(shows, and(eq(shows.id, emailImports.showId), eq(shows.userId, userId)))
    .where(and(eq(emailImports.userId, userId), eq(emailImports.showId, showId), eq(emailImports.status, 'update_saved')))
    .orderBy(desc(emailImports.resolvedAt));
  return rows.flatMap(({ update, state, date, venueId, ...row }) =>
    !update || (update.kind === 'sale' && (state !== 'watching' || saleEnded(update, null, now)))
      ? []
      : [
          {
            ...row,
            update: shown(update),
            ...(update.kind === 'info' && {
              gave: { doors: Boolean(update.gave?.doors), entrance: Boolean(update.gave?.entrance) },
              otherNight: Boolean(update.night && (update.night.date !== date || update.night.venueId !== venueId)),
            }),
          },
        ],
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
        // By the day the sale ends, else the day of the show, else half a year after it came.
        sql`coalesce(${emailImports.update}->'closes'->>'date', ${emailImports.update}->>'date',
          to_char(${emailImports.receivedAt} + interval '180 days', 'YYYY-MM-DD')) < ${isoDay(now.getTime() - DAY_MS)}`,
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

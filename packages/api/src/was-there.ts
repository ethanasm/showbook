import { sql } from 'drizzle-orm';
import { shows } from '@showbook/db';

/**
 * Leaves out a show its owner missed, sold or had cancelled. Every count of
 * shows seen, artists, venues or songs heard needs it (`countsAsSeen` is the
 * same test for a loaded row).
 */
export const wasThere = () =>
  sql<boolean>`(${shows.attendance} is null and ${shows.ticketStatus} is distinct from 'cancelled')`;

/** How many shows, upcoming ones included, without the past ones they weren't at. */
export const showsCounted = () =>
  sql<number>`(count(*) filter (where ${shows.state} <> 'past' or ${wasThere()}))::int`;

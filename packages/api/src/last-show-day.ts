import { shows, sql } from '@showbook/db';

/**
 * The last day a saved show runs, in SQL: a festival's end date, else its
 * date. Only festivals span days. Older rows of other kinds can hold a leftover
 * end date, which would keep a one-night show "upcoming" for as long.
 * GREATEST skips a null end date and ignores one before the start.
 */
export const lastShowDaySql = () =>
  sql<string>`(case when ${shows.kind} = 'festival' then greatest(${shows.date}, ${shows.endDate}) else ${shows.date} end)`;

import { accounts, sql, users, type Database } from '@showbook/db';

/**
 * The account behind an address, whatever its capitals: rows from before
 * addresses were lowercased can hold some, and Auth.js's own lookup would miss
 * them and create a second account.
 */
export async function findUserByEmail(
  db: Pick<Database, 'select'>,
  email: string,
): Promise<typeof users.$inferSelect | undefined> {
  const [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
    // Not the leftover row a lost first-login race can leave (mobile-token.ts).
    .orderBy(
      sql`EXISTS (SELECT 1 FROM ${accounts} WHERE ${accounts.userId} = ${users.id}) DESC`,
      users.createdAt,
    )
    .limit(1);
  return user;
}

/**
 * The Apple refresh tokens kept so that deleting an account can revoke its
 * sign-in. Apple issues one per client (the website and the iPhone app), and
 * a new one each time someone who removed Showbook in their Apple settings
 * comes back, so each sign-in replaces the one for its client.
 *
 * They share `accounts.refresh_token` as `{ clientId: sealed token }`.
 * Auth.js writes the plain website token there when it first links the
 * account; the sign-in event that follows replaces it with this form.
 */

import { accounts, and, db as defaultDb, eq, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { decrypt, encrypt } from './crypto';

const log = child({ component: 'api.apple' });

function sealedTokens(stored: string | null): Record<string, string> {
  return stored?.startsWith('{') ? (JSON.parse(stored) as Record<string, string>) : {};
}

/** Every token in the column with the client it was issued to. `token` throws when it can't be opened. */
export function readAppleTokens(
  stored: string | null,
  webClientId: string,
): { clientId: string; token: () => string }[] {
  if (!stored) return [];
  if (!stored.startsWith('{')) return [{ clientId: webClientId, token: () => stored }];
  return Object.entries(sealedTokens(stored)).map(([clientId, sealed]) => ({
    clientId,
    token: () => decrypt(sealed),
  }));
}

/** Never throws: failing to keep the token must not fail the sign-in. */
export async function saveAppleToken(args: {
  sub: string;
  clientId: string;
  token: string | null | undefined;
  db?: Database;
}): Promise<void> {
  const { sub, clientId, token } = args;
  if (!token) return;
  const mine = and(eq(accounts.provider, 'apple'), eq(accounts.providerAccountId, sub));
  try {
    const sealed = encrypt(token);
    await (args.db ?? defaultDb).transaction(async (tx) => {
      // Locked, so a web and an app sign-in at once keep both tokens.
      const [row] = await tx
        .select({ stored: accounts.refresh_token })
        .from(accounts)
        .where(mine)
        .for('update');
      if (!row) return;
      await tx
        .update(accounts)
        .set({
          refresh_token: JSON.stringify({ ...sealedTokens(row.stored), [clientId]: sealed }),
          // Auth.js also stores these; nothing reads them.
          access_token: null,
          id_token: null,
        })
        .where(mine);
    });
  } catch (err) {
    log.error({ event: 'apple.token_save_failed', err }, 'Could not keep the Apple refresh token');
  }
}

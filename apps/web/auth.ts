import { cache } from 'react';
import { eq } from 'drizzle-orm';
import NextAuth from 'next-auth';
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import { demoSessionOpen, isDemoUserId } from '@showbook/shared';
import { db, users, accounts, sessions, verificationTokens } from '@showbook/db';
import { child } from '@showbook/observability';
import { authConfig } from './auth.config';
import { gateSignIn } from './lib/admission';
import { gateEmailLink } from './lib/email-linking';
import { appleAuthOptions } from './lib/apple-provider';
import { findUserByEmail } from './lib/user-by-email';
import { appleConfig } from '@showbook/api/src/apple-auth';
import { saveAppleToken } from '@showbook/api/src/apple-tokens';

const log = child({ component: 'web.auth' });

export const { handlers, signIn, signOut, auth: authUncached } = NextAuth({
  ...authConfig,
  // Node only, like the admission gate: signing Apple's client secret needs
  // node:crypto. Adds nothing until the APPLE_* variables are set.
  ...appleAuthOptions(authConfig.providers),
  adapter: {
    ...DrizzleAdapter(db, {
      usersTable: users,
      accountsTable: accounts,
      sessionsTable: sessions,
      verificationTokensTable: verificationTokens,
    }),
    async getUserByEmail(email) {
      const user = await findUserByEmail(db, email);
      return user ? { ...user, email: user.email ?? email } : null;
    },
  },
  callbacks: {
    ...authConfig.callbacks,
    // The allowlist check in auth.config.ts is Edge-safe and stays there.
    // The admission gate and the check on linking by address need the
    // database, so they are layered on here, in the Node handler that
    // actually runs the OAuth callback.
    async signIn(params) {
      const allowed = await authConfig.callbacks!.signIn!(params);
      return gateEmailLink(await gateSignIn(allowed, params.user.email), params);
    },
    async jwt(params) {
      const token = await authConfig.callbacks!.jwt!(params);
      if (!token) return token;
      // Drop the session if the user row has been deleted out from under
      // a still-valid JWT (e.g. wiped during dev). Without this the cookie
      // keeps the user "signed in" but every tRPC call 401s.
      const userId = typeof token.id === 'string' ? token.id : null;
      if (userId) {
        const [row] = await db
          .select({ id: users.id, approved: users.approved })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        if (!row) return null;
        // The demo was switched off, or this visit's day is up.
        if (isDemoUserId(userId) && !demoSessionOpen(token)) return null;
        // The operator un-approved this account (admin page): end the
        // session on its next request, like a removal from the allowlist.
        if (row.approved === false) {
          log.info(
            { event: 'auth.session_denied', userId, reason: 'not_approved' },
            'Cookie session ended: account is not approved',
          );
          return null;
        }
      }
      return token;
    },
  },
  events: {
    async signIn({ user, account, isNewUser }) {
      const apple = account?.provider === 'apple' ? appleConfig() : null;
      if (account && apple) {
        await saveAppleToken({
          sub: account.providerAccountId,
          clientId: apple.webClientId,
          token: account.refresh_token,
        });
      }
      // Not the createUser event: Auth.js also fires that when it links a second
      // provider to an account that already exists.
      if (isNewUser) {
        log.info({ event: 'auth.user_created', userId: user.id }, 'New user created');
      }
      log.info({ event: 'auth.signin', userId: user.id, isNewUser }, 'User signed in');
    },
    signOut(message) {
      const userId = 'token' in message ? message.token?.id : undefined;
      log.info({ event: 'auth.signout', userId }, 'User signed out');
    },
  },
});

// Per-request memoized session lookup. Multiple `auth()` calls within a single
// server request (layout + page + tRPC route) reuse the same result instead
// of re-decoding the JWT and re-touching the session table on every nav.
export const auth = cache(authUncached);

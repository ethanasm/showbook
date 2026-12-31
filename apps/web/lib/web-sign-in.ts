import type { NextAuthConfig } from 'next-auth';
import { authConfig } from '../auth.config';
import { gateSignIn } from './admission';
import { gateEmailLink } from './email-linking';
import { appleConfig } from '@showbook/api/src/apple-auth';
import { saveAppleToken } from '@showbook/api/src/apple-tokens';
import { restoreLimitsOfNewUser } from '@showbook/api/src/limit-carryover';
import { signInMark } from '@showbook/api/src/subscription';
import { db } from '@showbook/db';
import { child } from '@showbook/observability';

const log = child({ component: 'web.auth' });

type SignInCallback = NonNullable<NonNullable<NextAuthConfig['callbacks']>['signIn']>;

/**
 * The website's whole `signIn` callback. The allowlist check in auth.config.ts
 * is Edge-safe and stays there; the other two need the database, so they run
 * here, in the Node handler that serves the OAuth callback.
 */
export const webSignIn: SignInCallback = async (params) => {
  const allowed = await authConfig.callbacks.signIn(params);
  return gateEmailLink(await gateSignIn(allowed, params.user.email), params);
};

type SignInEvent = NonNullable<NonNullable<NextAuthConfig['events']>['signIn']>;

/** The website's `signIn` event: the account exists and its sign-in is linked. */
export const webSignedIn: SignInEvent = async ({ user, account, isNewUser }) => {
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
    if (user.id) await restoreLimitsOfNewUser(db, user.id);
    log.info({ event: 'auth.user_created', userId: user.id }, 'New user created');
  }
  log.info(
    { event: 'auth.signin', userId: user.id, isNewUser, ...(await signInMark(db, user.id)) },
    'User signed in',
  );
};

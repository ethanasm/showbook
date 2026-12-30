import type { NextAuthConfig } from 'next-auth';
import { authConfig } from '../auth.config';
import { gateSignIn } from './admission';
import { gateEmailLink } from './email-linking';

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

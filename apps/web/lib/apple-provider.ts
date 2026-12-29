import type { NextAuthConfig } from 'next-auth';
import Apple from 'next-auth/providers/apple';
// Straight from the file: the auth handler should not load the tRPC server.
import { appleClientSecret, appleConfig, type AppleConfig } from '@showbook/api/src/apple-auth';

/** Apple's form for a first sign-in; absent on every later one. */
function appleName(profile: { user?: { name?: { firstName?: string; lastName?: string } } }) {
  const { firstName, lastName } = profile.user?.name ?? {};
  return [firstName, lastName].filter(Boolean).join(' ') || null;
}

/** The provider list with Apple added, or nothing when it is not set up. */
export function appleAuthOptions(
  providers: NextAuthConfig['providers'],
  config: AppleConfig | null = appleConfig(),
): Partial<NextAuthConfig> {
  if (!config) return {};
  const crossSite = { options: { sameSite: 'none' as const, secure: true } };
  return {
    providers: [
      ...providers,
      Apple({
        clientId: config.webClientId,
        // Read by Auth.js on every request, so each one gets a fresh secret
        // and a long-running server never holds an expired one.
        get clientSecret() {
          return appleClientSecret(config, config.webClientId);
        },
        // See the Google provider in auth.config.ts.
        allowDangerousEmailAccountLinking: true,
        // The default falls back to the address, which for "Hide My Email"
        // is a random string nobody would recognise as their name.
        profile: (profile) => ({
          id: profile.sub,
          name: appleName(profile),
          email: profile.email,
          image: null,
        }),
      }),
    ],
    // Apple answers with a form post from its own site, and browsers leave
    // `SameSite=Lax` cookies out of those. These four carry the checks for
    // the round trip and are useless afterwards; the session cookie stays Lax.
    cookies: {
      state: crossSite,
      nonce: crossSite,
      pkceCodeVerifier: crossSite,
      callbackUrl: crossSite,
    },
  };
}

import { isUserActive } from "@showbook/api";
import type { child } from "@showbook/observability";
import { auth } from "@/auth";
import { isEmailAllowed, readAllowlistFromEnv } from "@/lib/auth-allowlist";
import { decodeMobileToken } from "@/lib/mobile-token";
import { resolveTrpcSession } from "@/app/api/trpc/[trpc]/resolve-session";

/**
 * The user behind a request to a REST route that both clients call. The
 * mobile app authenticates with `Authorization: Bearer <jwt>` (per the tRPC
 * mount in `app/api/trpc/[trpc]/route.ts`); the web app uses NextAuth
 * cookies. Reusing `resolveTrpcSession` keeps this in step with tRPC: an
 * account that was un-approved or left the allowlist can't get in here either.
 */
export async function resolveRequestUserId(
  req: Request,
  log: ReturnType<typeof child>,
): Promise<string | null> {
  const session = await resolveTrpcSession({
    authHeader: req.headers.get("authorization"),
    secret: process.env.AUTH_SECRET,
    decode: decodeMobileToken,
    isUserActive,
    allowlist: readAllowlistFromEnv(),
    isEmailAllowed,
    getCookieSession: async () => {
      const cookieSession = await auth();
      return cookieSession?.user?.id
        ? { user: { id: cookieSession.user.id } }
        : null;
    },
    log,
  });
  return session?.user?.id ?? null;
}

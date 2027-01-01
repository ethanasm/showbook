// Edge-safe, like auth-allowlist.ts.

/**
 * Test accounts use `.test` addresses, an ending reserved so that nobody can
 * own one. A live server refuses them outright, so a test session that leaks
 * or is replayed there opens nothing. Two kinds of server let them in: one
 * that names the address in AUTH_ALLOWED_EMAILS or AUTH_ALLOWED_DOMAINS (the
 * phone test backend), and one started for tests (ENABLE_TEST_ROUTES=1, or
 * not a production build).
 */
export function isTestIdentity(email: string | null | undefined): boolean {
  return !!email && /\.test$/i.test(email.trim());
}

export function testIdentitiesAllowed(
  env: { NODE_ENV?: string; ENABLE_TEST_ROUTES?: string } = process.env,
): boolean {
  return env.NODE_ENV !== 'production' || env.ENABLE_TEST_ROUTES === '1';
}

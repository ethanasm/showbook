import { NextResponse, type NextRequest } from 'next/server';
import { encode } from 'next-auth/jwt';
import { db, users, eq } from '@showbook/db';
import { testRouteGuard } from '../_guard';
import { workerEmail, workerName } from '../_worker';

export async function GET(req: NextRequest) {
  const guardResponse = testRouteGuard();
  if (guardResponse) return guardResponse;

  const worker = req.nextUrl.searchParams.get('worker');
  const email =
    req.nextUrl.searchParams.get('email') ?? workerEmail(worker);
  const name =
    req.nextUrl.searchParams.get('name') ?? workerName(worker);

  let user = await db.query.users.findFirst({
    where: eq(users.email, email),
  });

  if (!user) {
    // Test accounts get both feature switches (user-access.ts), like every
    // account that existed before the switches did; the specs that cover
    // the off state turn them off themselves.
    const [created] = await db.insert(users).values({
      email,
      name,
      gmailEnabled: true,
      spotifyEnabled: true,
    }).returning();
    user = created!;
  }

  // `spotify=0` signs in without Spotify, as nearly every real account is.
  // Set on every sign-in, so the next test gets the account back with it.
  await db
    .update(users)
    .set({ spotifyEnabled: req.nextUrl.searchParams.get('spotify') !== '0' })
    .where(eq(users.id, user.id));

  const baseUrl = process.env.NEXTAUTH_URL || 'https://localhost:3001';
  const isSecure = baseUrl.startsWith('https');
  const cookieName = isSecure ? '__Secure-authjs.session-token' : 'authjs.session-token';

  // Fail closed: never sign a session JWT with an empty secret. An empty
  // string is a valid argument to `encode()` but produces a forgeable,
  // zero-entropy token. The route is already gated to the e2e DB, but a
  // signing secret must never silently default to nothing.
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: 'AUTH_SECRET (or NEXTAUTH_SECRET) must be set to mint a test session' },
      { status: 500 },
    );
  }

  const token = await encode({
    token: {
      sub: user.id,
      id: user.id,
      name: user.name,
      email: user.email,
    },
    secret,
    salt: cookieName,
  });

  const response = NextResponse.redirect(new URL('/home', baseUrl));

  response.cookies.set(cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecure,
  });

  return response;
}

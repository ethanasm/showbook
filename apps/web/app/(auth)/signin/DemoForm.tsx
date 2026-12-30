import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isDemoEnabled } from '@showbook/shared';
import { Button } from '@/components/design-system';
import {
  DEMO_SESSION_SECONDS,
  encodeDemoCookie,
  enterDemo,
  sessionCookieName,
} from '@/lib/demo-session';

async function openDemo() {
  'use server';
  const entry = await enterDemo(await headers());
  if (!entry.ok) {
    if (entry.reason === 'disabled') redirect('/signin');
    redirect(`/signin?error=${entry.reason === 'rate_limited' ? 'DemoBusy' : 'DemoFailed'}`);
  }
  const secure = (process.env.NEXTAUTH_URL ?? '').startsWith('https');
  (await cookies()).set(
    sessionCookieName(secure),
    await encodeDemoCookie({ user: entry.user, secret: entry.secret, secure }),
    { httpOnly: true, sameSite: 'lax', path: '/', secure, maxAge: DEMO_SESSION_SECONDS },
  );
  redirect('/home');
}

/** The demo button on the home page and the sign-in screen. Nothing when the demo is off. */
export function DemoForm() {
  if (!isDemoEnabled()) return null;
  return (
    <form className="signin__demo" action={openDemo}>
      <Button type="submit" variant="soft" className="signin__demo-button">
        Try the demo, no sign-in
      </Button>
    </form>
  );
}

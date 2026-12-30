import Image from 'next/image';
import Link from 'next/link';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Check } from 'lucide-react';
import { appleConfig } from '@showbook/api';
import { isDemoEnabled, SIGNIN_BENEFITS } from '@showbook/shared';
import { signIn } from '@/auth';
import { Button, ShowbookMark } from '@/components/design-system';
import { SiteFooter } from '@/components/SiteFooter';
import { child } from '@showbook/observability';
import {
  DEMO_SESSION_SECONDS,
  encodeDemoCookie,
  enterDemo,
  sessionCookieName,
} from '@/lib/demo-session';
import { safeCallbackPath } from '@/lib/mcp-web';
import './signin.css';

const log = child({ component: 'web.signin' });

// Maps NextAuth's `?error=` codes to user-facing copy. Anything not listed
// falls through to a generic message so unknown codes still render the
// themed banner instead of nothing.
function errorMessage(error: string | undefined): string | null {
  if (!error) return null;
  switch (error) {
    case 'AccessDenied':
      return "This account isn't on the allowlist. If you think it should be, reach out to the owner.";
    case 'AtCapacity':
      return "Showbook isn't taking new accounts right now. Every place on this server is taken. The code is open source, so you can run your own.";
    case 'DemoBusy':
      return 'Too many demo sign-ins from your network. Wait a minute and try again.';
    case 'DemoFailed':
      return "The demo didn't open. Please try again.";
    case 'Verification':
      return 'Your sign-in link is no longer valid. Please try signing in again.';
    case 'Configuration':
      return "There's a problem with the sign-in configuration. Please try again later.";
    case 'OAuthAccountNotLinked':
    case 'AccountNotLinked':
      return 'This account is already linked to a different sign-in method.';
    default:
      return "Something went wrong signing you in. Please try again.";
  }
}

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

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string }>;
}) {
  const { error, callbackUrl } = await searchParams;
  // Same-site paths only (the MCP consent page sends users here and back).
  const redirectTo = safeCallbackPath(callbackUrl);
  const errorText = errorMessage(error);

  if (error === 'AccessDenied') {
    // NextAuth redirects allowlist-rejected users here. The URL is user-craftable
    // so a fake denial is possible — acceptable noise for a side project.
    log.warn({ event: 'auth.denied' }, 'Sign-in denied by allowlist');
  }

  return (
    <div className="signin">
      <aside className="signin__stage" aria-hidden="true">
        {/* The real show page at phone width, with the README's sample data. */}
        <div className="signin__shot">
          <Image
            src="/signin-setlist.webp"
            alt=""
            width={780}
            height={1560}
            sizes="(min-width: 900px) 400px, 300px"
            priority
          />
        </div>
      </aside>

      <div className="signin__side">
        <main className="signin__panel">
          <div className="signin__brand">
            <ShowbookMark size={28} className="signin__brand-mark" />
            <span className="signin__brand-text">showbook</span>
          </div>

          <p className="signin__eyebrow">Personal live-show tracker</p>
          <h1 className="signin__title">Every show, worth remembering.</h1>
          <p className="signin__subtitle">
            A private logbook for the concerts, plays, sets, and festivals you&apos;ve seen, and the
            ones still ahead.
          </p>

          <ul className="signin__benefits">
            {SIGNIN_BENEFITS.map((benefit) => (
              <li key={benefit}>
                <Check size={20} strokeWidth={2.4} aria-hidden="true" />
                {benefit}
              </li>
            ))}
          </ul>

          {errorText ? (
            <div className="signin__error" role="alert">
              {errorText}
            </div>
          ) : null}

          <form
            className="signin__form"
            action={async () => {
              'use server';
              await signIn('google', { redirectTo });
            }}
          >
            <Button
              type="submit"
              variant="ink"
              className="signin__google"
              aria-label="Sign in with Google"
              icon={
                <span className="signin__google-icon">
                  <Image src="/google-g.svg" alt="" width={16} height={16} priority />
                </span>
              }
            >
              Sign in with Google
            </Button>
          </form>

          {appleConfig() ? (
            <form
              action={async () => {
                'use server';
                await signIn('apple', { redirectTo });
              }}
            >
              <Button
                type="submit"
                variant="ink"
                className="signin__google"
                icon={
                  <svg viewBox="0 0 24 24" width={20} height={20} fill="currentColor" aria-hidden="true">
                    <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
                  </svg>
                }
              >
                Sign in with Apple
              </Button>
            </form>
          ) : null}

          {isDemoEnabled() ? (
            <form className="signin__demo" action={openDemo}>
              <Button type="submit" variant="soft" className="signin__demo-button">
                Try the demo
              </Button>
              <p>Look around a sample account. No sign-in needed.</p>
            </form>
          ) : null}

          <p className="signin__legal">
            By continuing you agree to the <Link href="/terms">terms</Link> and the{' '}
            <Link href="/privacy">privacy policy</Link>.
          </p>
        </main>

        <SiteFooter />
      </div>
    </div>
  );
}

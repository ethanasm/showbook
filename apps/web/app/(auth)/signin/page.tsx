import Image from 'next/image';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isDemoEnabled } from '@showbook/shared';
import { signIn } from '@/auth';
import { Button, ShowbookMark, Tag } from '@/components/design-system';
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
      return "This Google account isn't on the allowlist. If you think it should be, reach out to the owner.";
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

// Sample tickets for the decorative stack on the yellow stage. Under 900
// only the first two show (the stage becomes a short band above the form).
const SAMPLE_TICKETS = [
  { title: 'Wolf Parade', venue: 'The Castro Theatre, San Francisco', month: 'Feb', day: '7' },
  { title: 'Hairspray', venue: 'San Francisco Playhouse', month: 'Jul', day: '26' },
  { title: 'Jeff Arcuri', venue: 'The Masonic, San Francisco', month: 'Jan', day: '24' },
] as const;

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
        <p className="signin__stage-caption signin__stage-caption--top">Your shows, past and ahead</p>
        <div className="signin__stack">
          {SAMPLE_TICKETS.map((t) => (
            <div key={t.title} className="signin__ticket">
              <div className="signin__ticket-body">
                <span className="signin__ticket-eyebrow">Admit one</span>
                <span className="signin__ticket-title">{t.title}</span>
                <span className="signin__ticket-venue">{t.venue}</span>
              </div>
              <div className="signin__ticket-stub">
                {t.month}
                <br />
                {t.day}
              </div>
            </div>
          ))}
        </div>
        <p className="signin__stage-caption signin__stage-caption--bottom">Track, discover, remember</p>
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

          <ul className="signin__kinds" aria-label="Show kinds">
            <li><Tag tone="concert">Concerts</Tag></li>
            <li><Tag tone="theatre">Theatre</Tag></li>
            <li><Tag tone="comedy">Comedy</Tag></li>
            <li><Tag tone="festival">Festivals</Tag></li>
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

          {isDemoEnabled() ? (
            <form className="signin__demo" action={openDemo}>
              <Button type="submit" variant="soft" className="signin__demo-button">
                Try the demo
              </Button>
              <p>Look around a sample account. No sign-in needed.</p>
            </form>
          ) : null}

          <p className="signin__legal">
            By continuing you agree to keep things tasteful. We only read your basic Google profile.
          </p>
        </main>

        <SiteFooter />
      </div>
    </div>
  );
}

import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { appleConfig } from '@showbook/api';
import { isDemoEnabled, SIGNIN_TITLE } from '@showbook/shared';
import { ShowbookMark } from '@/components/design-system';
import { SiteFooter } from '@/components/SiteFooter';
import { readAllowlistFromEnv } from '@/lib/auth-allowlist';
import { newAccountsNote } from '@/lib/new-accounts-note';
import { SignInForms } from './SignInForms';
import { SigninStage } from './SigninStage';
import './signin.css';
import './landing.css';

const MONTHS = [2, 1, 3, 2, 4, 5, 3, 6, 4, 5, 2, 3];

function Block({
  kind,
  title,
  text,
  children,
}: {
  kind: 'setlist' | 'night' | 'next' | 'stats';
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section className={`landing-block landing-block--${kind}`}>
      <h2>{title}</h2>
      <p>{text}</p>
      {/* Drawn examples with made-up shows, not real controls. */}
      <div className="landing-block__art" aria-hidden="true">
        {children}
      </div>
    </section>
  );
}

/**
 * The home page for signed-out visitors, and the only sign-in screen on the
 * website. `redirectTo` is where to go after signing in. What it says about Google
 * and Gmail has to match /privacy and the Gmail scan (packages/api/src/gmail.ts).
 */
export function Landing({
  redirectTo,
  errorText,
}: {
  redirectTo: string;
  errorText: string | null;
}) {
  const note = newAccountsNote(readAllowlistFromEnv(), isDemoEnabled());

  return (
    <div className="landing">
      <main>
        <div className="signin">
          <SigninStage />
          <div className="signin__brand">
            <ShowbookMark size={28} className="signin__brand-mark" />
            <span className="signin__brand-text">showbook</span>
          </div>
          {/* Fixed colours in both themes: a dark sheet under 900, black on yellow
              from 900 up (signin.css). */}
          <div className="signin__panel" data-theme="dark">
            <div className="signin__body">
              <h1 className="signin__title">{SIGNIN_TITLE}</h1>
              <p className="signin__subtitle">
                Showbook keeps track of the concerts, plays, comedy nights and festivals you go to.
              </p>
              {errorText ? (
                <div className="signin__error" role="alert">
                  {errorText}
                </div>
              ) : null}
              <SignInForms redirectTo={redirectTo} />
              <p className="signin__legal">
                {note ? `${note} ` : null}
                By continuing you agree to the <Link href="/terms">terms</Link> and the{' '}
                <Link href="/privacy">privacy policy</Link>.{' '}
                <Link href="/support">Need help?</Link>
              </p>
            </div>
          </div>
        </div>

        <div className="landing__more" data-theme="dark">
          <div className="landing__blocks">
            <Block
              kind="setlist"
              title="Guess the setlist"
              text="Showbook looks at what the artist has been playing lately and works out what you’ll probably hear."
            >
              <div className="landing-card landing-card--songs">
                <strong>Likely setlist</strong>
                <ol>
                  <li>
                    Slip Away <span>12 of last 12</span>
                  </li>
                  <li>
                    On the Floor <span>12 of last 12</span>
                  </li>
                  <li>
                    Queen <span>11 of last 12</span>
                  </li>
                  <li>
                    Describe <span>11 of last 12</span>
                  </li>
                  <li>
                    Without You <span>9 of last 12</span>
                  </li>
                  <li>
                    Otherside <span>7 of last 12</span>
                  </li>
                </ol>
              </div>
            </Block>

            <Block
              kind="night"
              title="Keep the night"
              text="Your photos, the songs they played, where you sat and what you paid, all on one page."
            >
              <div className="landing-photo">
                <Image src="/signin-crowd.webp" alt="" fill sizes="(min-width: 900px) 360px, 70vw" />
              </div>
              <div className="landing-card landing-card--seat">
                <span>
                  Section <b>104</b>
                </span>
                <span>
                  Row <b>C</b>
                </span>
                <span>
                  Paid <b>$65</b>
                </span>
              </div>
            </Block>

            <Block
              kind="next"
              title="Hear what’s next"
              text="Follow artists and venues. New dates turn up in Discover and in a morning email, which you can turn off."
            >
              <div className="landing-card landing-card--news landing-card--back">
                <span className="landing-card__day">
                  Mar <b>6</b>
                </span>
                <span>
                  <strong>Japanese Breakfast</strong>
                  On sale Friday
                </span>
              </div>
              <div className="landing-card landing-card--news">
                <span className="landing-card__day">
                  Feb <b>19</b>
                </span>
                <span>
                  <strong>Waxahatchee</strong>
                  Just announced
                </span>
              </div>
              <div className="landing-card landing-card--news landing-card--last">
                <span className="landing-card__day">
                  Apr <b>11</b>
                </span>
                <span>
                  <strong>Alvvays</strong>
                  Presale tomorrow
                </span>
              </div>
            </Block>

            <Block
              kind="stats"
              title="See it add up"
              text="How many shows you’ve been to, the rooms you keep going back to, and a map of all of them."
            >
              <div className="landing-total">
                <b>40</b> shows this year
              </div>
              <div className="landing-bars">
                {MONTHS.map((count, i) => (
                  <i key={i} style={{ height: `${(count / 6) * 100}%` }} />
                ))}
              </div>
            </Block>
          </div>

          <section className="landing-google" aria-labelledby="google-title">
            <h2 id="google-title">How Showbook uses Google</h2>
            <div className="landing-google__parts">
              <div>
                <h3>Signing in</h3>
                <p>
                  You can sign in to Showbook with your Google account, so there&rsquo;s no new
                  password. Google shares your name, email address and profile picture, and Showbook
                  uses them to set up your account and know it&rsquo;s you. Signing in doesn&rsquo;t
                  let Showbook read your Gmail.
                </p>
                {appleConfig() ? <p>You can use Sign in with Apple instead.</p> : null}
              </div>
              <div>
                <h3>Finding tickets in Gmail, if you want</h3>
                <p>
                  Gmail import is optional. If you start it, Google asks your permission first.
                  The access is read-only: Showbook can&rsquo;t send, change or delete anything.
                </p>
                <p>
                  It searches for emails from ticket sellers, and others that look like ticket or
                  order confirmations, and reads those, including PDF tickets. An AI service, Groq,
                  picks out the show, venue, date, seat and price. You choose which shows to add.
                  Showbook saves those, plus each email&rsquo;s ID so it can skip it next time, but
                  not the email itself.
                </p>
              </div>
            </div>
            <p className="landing-google__policy">
              The <Link href="/privacy">privacy policy</Link> has the full list of what Showbook
              collects and who it&rsquo;s shared with, and how to delete it.
            </p>
          </section>
        </div>
      </main>
      <div className="public-shell landing__footer" data-theme="dark">
        <SiteFooter />
      </div>
    </div>
  );
}

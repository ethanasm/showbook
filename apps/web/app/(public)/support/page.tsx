import type { Metadata } from "next";
import Link from "next/link";

import { readLegalSettings } from "@/lib/legal";
import { ContactEmail } from "../contact-email";

export const metadata: Metadata = {
  title: "Support · Showbook",
  description: "Get help with Showbook, and answers to common questions.",
};

// The App Store listing's support link points here. Button and menu names
// below are quoted from the website and the phone app: keep them in step.

// Rendered per request so LEGAL_* from .env.prod reach the page (see lib/legal.ts).
export const dynamic = "force-dynamic";

export default function SupportPage() {
  const { contactEmail } = readLegalSettings();
  return (
    <article className="legal-doc">
      <h1>Showbook support</h1>
      <p>
        Showbook keeps track of the concerts, plays, comedy and festivals
        you&apos;ve been to and the ones you&apos;re going to. For help, to
        report a problem or to suggest something, email{" "}
        <ContactEmail email={contactEmail} />. If something went wrong, say
        whether you use the website or the phone app, and what you were
        doing.
      </p>

      <h2>How do I bring in shows I&apos;ve already been to?</h2>
      <ul>
        <li>
          <strong>Type it.</strong> Open <strong>Add</strong> and describe
          the show, for example &quot;Phoebe Bridgers at the Greek on
          October 20, 2022&quot;.
        </li>
        <li>
          <strong>Scan Gmail.</strong> On the website, choose{" "}
          <strong>Import</strong> on the Shows page, then{" "}
          <strong>Gmail</strong>. In the phone app, tap the person icon, then{" "}
          <strong>Ticket emails</strong>, then <strong>Scan Gmail</strong>.
          You pick which shows to add.
        </li>
        <li>
          <strong>Forward ticket emails.</strong> Turn on{" "}
          <strong>Ticket emails</strong> to get a private address: it&apos;s
          in Settings on the website, and behind the person icon in the phone
          app. Tickets you forward to it wait there for you to add.
        </li>
        <li>
          <strong>Use setlist.fm.</strong> If you mark shows as attended
          there, choose <strong>Import</strong>, then{" "}
          <strong>setlist.fm</strong> on the website and enter your username.
        </li>
      </ul>

      <h2>Why does Google say it hasn&apos;t verified Showbook?</h2>
      <p>
        Google shows that warning when you connect Gmail because it
        hasn&apos;t reviewed Showbook yet. To go on, choose{" "}
        <strong>Advanced</strong>, then the link to Showbook. Access is
        read-only: Showbook can&apos;t send, change or delete your email. If
        you&apos;d rather not connect Gmail, forward your ticket emails
        instead.
      </p>

      <h2>Why is there no predicted setlist for my show?</h2>
      <p>
        Predictions are for concerts and festivals. They need a date on the
        show and recent setlists for that artist on setlist.fm, which
        Showbook collects overnight in the month before the show, or sooner
        for artists many people follow. Some smaller artists don&apos;t have
        enough setlists to predict from.
      </p>

      <h2>When does the real setlist appear?</h2>
      <p>
        After the show, Showbook looks on setlist.fm once a day for about two
        weeks, so it depends on when someone posts it there. For a concert,
        you can also add the songs yourself: open <strong>Edit show</strong>{" "}
        on the website, or press and hold the show in the phone app and
        choose <strong>Edit setlist</strong>.
      </p>

      <h2>How do I fix or remove a show?</h2>
      <p>
        On the website, open the show and choose <strong>Edit show</strong>{" "}
        or <strong>Delete</strong> (under <strong>More</strong> on a small
        screen). In the phone app, press and hold the show in your list, or
        tap its three dots, for <strong>Edit show</strong> and{" "}
        <strong>Delete show</strong>.
      </p>

      <h2>Why did a show I was watching disappear?</h2>
      <p>
        A show you watch without tickets is removed once its last date has
        passed. Choose <strong>I have tickets</strong> before then and it
        stays in your history.
      </p>

      <h2>I signed in and my shows are gone</h2>
      <p>
        You probably signed in with a different email address, which opens a
        separate account. This happens most often with Sign in with Apple and
        Hide My Email. Sign out, then sign in the way you did the first time.
      </p>

      <h2>It says there&apos;s already an account with my email</h2>
      <p>
        Your Google account uses an address from another company, such as
        Yahoo or Outlook, and Google can&apos;t confirm who owns that address
        today. Sign in the way you did the first time. If that was Sign in
        with Apple and your phone doesn&apos;t offer it, use the website. If
        you can&apos;t do either, write to us.
      </p>

      <h2>Why did it say I reached today&apos;s limit?</h2>
      <p>
        Each account has a daily allowance for venue search and the features
        that use AI, such as adding a show by typing. It starts again at
        midnight UTC. Until then you can still add shows by filling in the
        form.
      </p>

      <h2>How do I stop the daily email?</h2>
      <p>
        Turn off <strong>Daily email</strong> in Settings on the website or
        behind the person icon in the phone app, or use the unsubscribe link
        at the bottom of any daily email.
      </p>

      <h2>How do I download or delete my data?</h2>
      <p>
        In the phone app, tap the person icon. On the website, open{" "}
        <strong>Settings</strong>. Choose <strong>Download your data</strong>{" "}
        for a copy, or <strong>Delete shows or account</strong> to erase it.
        If you can&apos;t sign in, see{" "}
        <Link href="/account-deletion">how to delete your account</Link>.
      </p>

      <h2>More</h2>
      <p>
        <Link href="/privacy">Privacy policy</Link> ·{" "}
        <Link href="/terms">Terms of service</Link> ·{" "}
        <Link href="/account-deletion">Delete your account</Link>
      </p>
    </article>
  );
}

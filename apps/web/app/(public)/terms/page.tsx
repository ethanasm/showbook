import type { Metadata } from "next";

import { GOVERNING_LAW_FALLBACK, readLegalSettings } from "@/lib/legal";
import { subscriptionsOpen } from "@/lib/subscriptions-open";
import { ContactEmail } from "../contact-email";

export const metadata: Metadata = {
  title: "Terms · Showbook",
  description: "The agreement between you and Showbook.",
};

// Copy below covers the obligations the integrated third-party APIs impose
// (Ticketmaster, setlist.fm, Apple, Google, Esri) plus the standard service /
// liability / governing-law clauses. The subscription part says what the code
// does (docs/GUARDRAILS.md, "Subscription") and matches Tiny Transit's terms.
// The end-user terms Spotify requires are shown to the accounts that can
// connect it (SPOTIFY_NOTICE in @showbook/shared), not here. Specifics that
// vary by deployment are env-driven.

// Rendered per request so LEGAL_* from .env.prod reach the page (see lib/legal.ts).
export const dynamic = "force-dynamic";

export default function TermsPage() {
  const { contactEmail, governingLaw } = readLegalSettings();
  return (
    <article className="legal-doc">
      <p className="legal-doc__updated">Last updated: 2026-12-30</p>
      <h1>Terms of service</h1>
      <p>
        These terms are between you and Ethan Smith, an individual
        developer in the United States who runs Showbook (&quot;we&quot;
        below). By using Showbook you agree to them.
      </p>
      {!subscriptionsOpen() && (
        <p>
          <strong>Subscriptions aren&apos;t open yet.</strong> Today Showbook
          is free. What these terms say about subscriptions applies from the
          day they open. Even then, you pay nothing unless you subscribe.
        </p>
      )}

      <h2>The service</h2>
      <p>
        Showbook keeps a record of the live shows you&apos;ve seen and the
        ones you&apos;re going to, and helps you find new ones from venues
        and artists you follow. It doesn&apos;t sell tickets.
      </p>

      <h2>Details can be wrong</h2>
      <p>
        Show dates, times, venues and setlists come from other
        services and from venues&apos; own websites. They can be late, wrong
        or missing, and a predicted setlist is only a guess. Some features
        use AI to read emails, tickets, photos and what you type, and to fill
        in show details or write short messages. AI makes mistakes too. Check
        with the venue or the ticket seller before you buy or travel.
      </p>

      <h2>Subscriptions</h2>
      <p>
        You need a subscription to use Showbook. Without one you can still
        try the demo, download your data, and delete your shows or account.
        Some early accounts have Showbook free for good, and Settings says so
        if yours does. Before you agree to anything, we show you the price,
        the free trial if there is one, and the date of the first payment.
      </p>
      <ul>
        <li>
          <strong>Where it&apos;s sold.</strong> Only in the United States, in
          US dollars. Once you have a subscription, it also works while you
          travel.
        </li>
        <li>
          <strong>Free trial.</strong> It lasts 14 days, and each person gets
          one. You add a way to pay when it starts. Unless you cancel before it
          ends, the first payment is taken that day. With Apple, cancel at
          least 24 hours before it ends.
        </li>
        <li>
          <strong>Renewal.</strong> A subscription renews every month or every
          year, whichever you chose, for the same price until you cancel. If a
          payment fails, you keep access only until the end of your free trial
          or the time you already paid for. It comes back as soon as the payment
          goes through.
          If the price changes, we tell you first, by email or when you open
          Showbook, and you can cancel.
        </li>
        <li>
          <strong>Cancelling.</strong> On the website, open Settings, then
          Manage subscription. If you subscribed on iPhone, cancel in your
          Apple account. You keep access until the end of your free trial or
          the time you paid for.
        </li>
        <li>
          <strong>Who takes the payment.</strong> On the website, Link (part of
          Stripe) sells the subscription, adds any sales tax to the price and appears
          on your statement as LINK.COM. On iPhone, Apple does. One subscription works
          on both once you sign in to the same Showbook account.
        </li>
        <li>
          <strong>Refunds.</strong> Ask the one who took the payment: Link for
          the website, Apple for iPhone. They decide. If your latest payment is
          refunded in full, access ends right away. Email us if you get stuck.
        </li>
        <li>
          <strong>When it ends.</strong> Showbook locks, and so do the daily
          email, ticket forwarding and any AI assistant you connected. Your
          account and your shows stay, and open again if you subscribe again.
        </li>
      </ul>

      <h2>Your account</h2>
      <ul>
        <li>
          You sign in with Google or Apple. Keep that sign-in secure, because
          anyone who can use it can use your Showbook account. A subscription
          is for one person.
        </li>
        <li>
          What you add stays yours. We store and use it only to run Showbook,
          as the <a href="/privacy">privacy policy</a> describes.
          You&apos;re responsible for the content you add (notes,
          photos, tags) and for not uploading anything you don&apos;t
          have the right to share.
        </li>
        <li>
          You can delete your account at any time from Settings →
          Delete shows or account. That cancels a subscription bought on the
          website, and the time you had left ends with it. One bought on iPhone
          has to be cancelled with Apple first, or Apple keeps charging you. The
          privacy policy says when backups are deleted.
        </li>
      </ul>

      <h2>Connected AI assistants</h2>
      <ul>
        <li>
          You can connect Claude or another MCP-compatible assistant to
          your account. Once you approve it, it acts on your behalf
          with the access shown on the approval screen: reading your
          Showbook data, adding shows, and following or unfollowing
          artists and venues.
        </li>
        <li>
          Changes an assistant makes are treated as changes you made.
          Check what it adds; AI assistants can get details wrong.
        </li>
        <li>
          The assistant itself is a separate service governed by its
          provider&apos;s terms. Disconnect it any time from
          Settings → AI assistants.
        </li>
      </ul>

      <h2>Acceptable use</h2>
      <p>
        Don&apos;t use Showbook to scrape, resell, or repackage data
        from the integrated third-party APIs (such as Ticketmaster,
        setlist.fm, Apple and Google), whether directly or through a connected
        assistant, and don&apos;t use automated clients to get around
        rate limits or reach anyone else&apos;s data. Don&apos;t upload
        illegal content, infringing material, or anything you
        wouldn&apos;t want a moderator to review. We may suspend or close an
        account that breaks these terms.
      </p>

      <h2>Third-party attribution</h2>
      <ul>
        <li>
          Event data shown on Showbook is sourced in part from{" "}
          <strong>Ticketmaster Discovery API</strong>; tickets purchased
          on Ticketmaster are subject to Ticketmaster&apos;s own terms.
        </li>
        <li>
          Past-show setlists are sourced from{" "}
          <strong>setlist.fm</strong>; their data is licensed
          non-commercially under{" "}
          <a
            href="https://creativecommons.org/licenses/by-sa/3.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY-SA 3.0
          </a>
          .
        </li>
        <li>
          Playlist export, artist import and saving songs use{" "}
          <strong>Apple Music</strong>, for people who connect an account that has an Apple Music
          subscription. Your use of Apple Music stays under your own agreement with Apple. Showbook
          isn&apos;t made, endorsed or sponsored by Apple.
        </li>
        <li>
          Song previews are provided courtesy of <strong>iTunes</strong>.
        </li>
        <li>
          Maps on the web use basemap tiles from <strong>Esri</strong>;
          in the mobile app, maps come from <strong>Apple Maps</strong>{" "}
          on iOS and <strong>Google Maps</strong> on Android. Each is
          subject to its provider&apos;s terms.
        </li>
        <li>
          Venue details and photos come in part from{" "}
          <strong>Google Places</strong>, subject to Google&apos;s terms
          of service.
        </li>
        <li>
          Some artist photos come from <strong>Wikimedia Commons</strong>,
          under the license named on the artist&apos;s page.
        </li>
      </ul>

      <h2>Services not open to everyone</h2>
      <p>
        Some accounts can connect a service that isn&apos;t listed here.
        Its own terms are shown before you connect it, and they apply
        together with these.
      </p>

      <h2>Changing or ending the service</h2>
      <p>
        We may change Showbook or shut it down. If we shut it down while you
        have time left that you paid for, we will tell you first where we can,
        and you won&apos;t be charged again.
      </p>

      <h2>What we are responsible for</h2>
      <p>
        Showbook is provided &quot;as is&quot;, without warranty of any kind,
        as far as the law allows. To the same extent, we are not liable for
        indirect or consequential losses, such as a missed show, and our total
        liability is limited to what you paid for Showbook in the 12 months
        before the claim.
      </p>
      <p>
        Nothing in these terms takes away rights you have as a consumer where
        you live, or limits liability that the law does not let us limit.
      </p>

      <h2>Changes to these terms</h2>
      <p>
        When these terms change, we update this page and the date at the top.
        If you have a subscription and a change affects it, we tell you before
        it applies, by email or when you open Showbook, and you can cancel. We
        email you about changes that affect your data rights.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the laws of {governingLaw ?? GOVERNING_LAW_FALLBACK}, without
        regard to conflict-of-law principles.
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <ContactEmail email={contactEmail} />.
      </p>
    </article>
  );
}

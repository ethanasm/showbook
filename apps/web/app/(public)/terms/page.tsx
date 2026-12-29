import type { Metadata } from "next";

import { GOVERNING_LAW_FALLBACK, readLegalSettings } from "@/lib/legal";
import { ContactEmail } from "../contact-email";

export const metadata: Metadata = {
  title: "Terms · Showbook",
  description: "The agreement between you and Showbook.",
};

// Copy below covers the obligations the integrated third-party APIs
// impose (Ticketmaster, setlist.fm, Spotify, Apple, Google, Esri) plus the standard service / liability /
// governing-law clauses. The Spotify section carries the end-user terms
// its Developer Terms require of every app; don't trim it. Specifics that vary by deployment are
// env-driven.

// Rendered per request so LEGAL_* from .env.prod reach the page (see lib/legal.ts).
export const dynamic = "force-dynamic";

export default function TermsPage() {
  const { contactEmail, governingLaw } = readLegalSettings();
  return (
    <article className="legal-doc">
      <p className="legal-doc__updated">Last updated: 2026-12-29</p>
      <h1>Terms of service</h1>
      <p>
        By using Showbook you agree to these terms. They&apos;re short.
      </p>

      <h2>The service</h2>
      <p>
        Showbook is a personal entertainment-tracking app. Use it to log
        shows you&apos;ve seen, plan ones you&apos;re going to, and
        discover new ones from venues and artists you follow. The
        service is provided as-is.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>
          You sign in with Google. Keep that account secure — anyone
          with access to it can access your Showbook data.
        </li>
        <li>
          You&apos;re responsible for the content you add (notes,
          photos, tags) and for not uploading anything you don&apos;t
          have the right to share.
        </li>
        <li>
          You can delete your account at any time from Preferences →
          Danger zone. Cascade deletion is immediate; backups roll off
          on the 30-day cycle described in the{" "}
          <a href="/privacy">privacy policy</a>.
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
          Preferences → Connected apps.
        </li>
      </ul>

      <h2>AI-assisted features</h2>
      <p>
        Some features use AI to read emails, tickets, photos, and what
        you type, and to fill in show details or write short messages.
        The results can be wrong. Check imported and extracted details
        before relying on them, for example before heading to a venue.
      </p>

      <h2>Acceptable use</h2>
      <p>
        Don&apos;t use Showbook to scrape, resell, or repackage data
        from the integrated third-party APIs (Ticketmaster, setlist.fm,
        Spotify, Google), whether directly or through a connected
        assistant, and don&apos;t use automated clients to get around
        rate limits or reach anyone else&apos;s data. Don&apos;t upload
        illegal content, infringing material, or anything you
        wouldn&apos;t want a moderator to review.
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
          Playlist export, followed-artist import and saving songs use{" "}
          <strong>Spotify</strong>, for people who connect an account.
          See the Spotify section below.
        </li>
        <li>
          The same features use <strong>Apple Music</strong>, for people
          who connect an account with a subscription. Your use of Apple
          Music stays under your own agreement with Apple. Showbook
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
      </ul>

      <h2>Spotify</h2>
      <p>If you connect a Spotify account:</p>
      <ul>
        <li>
          Your use of Spotify stays under your own agreement with
          Spotify. Showbook is a separate product: Spotify doesn&apos;t
          make, endorse or sponsor it.
        </li>
        <li>
          Showbook alone is responsible for Showbook. Spotify makes no
          warranties about it, and we disclaim on Spotify&apos;s behalf
          all implied warranties, including merchantability, fitness for
          a particular purpose and non-infringement. Spotify has no
          liability to you for your use of Showbook.
        </li>
        <li>
          Don&apos;t modify or make derivative works from the Spotify
          platform, service or content, and don&apos;t decompile,
          reverse-engineer or disassemble them, except where the law
          gives you that right despite this limit.
        </li>
        <li>
          Spotify is a third-party beneficiary of these terms and of the{" "}
          <a href="/privacy">privacy policy</a>, and can enforce them
          directly.
        </li>
      </ul>

      <h2>Termination</h2>
      <p>
        We may suspend or terminate accounts that abuse the service or
        violate these terms. You can terminate your own account at any
        time from Preferences.
      </p>

      <h2>Disclaimers and limitation of liability</h2>
      <p>
        The service is provided &quot;as is&quot; without warranty of
        any kind. We are not liable for indirect, incidental, or
        consequential damages arising from use of the service. To the
        extent permitted by law, our total liability for any claim
        related to the service is limited to the amount you paid for it
        in the 12 months preceding the claim (which, for a free
        product, is zero).
      </p>

      <h2>Changes</h2>
      <p>
        We&apos;ll post material changes here with a new
        &quot;last updated&quot; date and email users when the changes
        affect their data rights.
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

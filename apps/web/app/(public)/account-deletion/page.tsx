import type { Metadata } from "next";

import { readLegalSettings } from "@/lib/legal";
import { accessPolicyOn } from "@showbook/api/src/billing/mode";
import { subscriptionsOpen } from "@/lib/subscriptions-open";
import { ContactEmail } from "../contact-email";

export const metadata: Metadata = {
  title: "Delete your account · Showbook",
  description:
    "How to permanently delete your Showbook account and the data tied to it.",
};

// DRAFT: review with counsel before public launch. Copy below mirrors
// the in-app account-erasure flow exposed by `trpc.account.delete`
// (Postgres FK cascade owned by migration 0022) and the retention
// commitments already declared in /privacy.

// Rendered per request so LEGAL_* from .env.prod reach the page (see lib/legal.ts).
export const dynamic = "force-dynamic";

export default function AccountDeletionPage() {
  const { contactEmail } = readLegalSettings();
  const open = subscriptionsOpen();
  return (
    <article className="legal-doc">
      <p className="legal-doc__updated">Last updated: 2026-12-30</p>
      <h1>Delete your Showbook account</h1>
      <p>
        Showbook is a personal tracker for live shows. You can
        permanently delete your account and the data tied to it at any
        time. Two ways:
      </p>

      <h2>From inside the app (recommended)</h2>
      <ol>
        <li>
          Sign in on the Showbook mobile app or at{" "}
          <a href="https://showbook.ethanasm.me">
            showbook.ethanasm.me
          </a>
          .
        </li>
        <li>
          In the app, tap the person icon to open <strong>Me</strong>. On
          the website, open <strong>Settings</strong> from the account
          menu.
        </li>
        <li>
          At the bottom, choose <strong>Delete shows or account</strong>,
          then <strong>Delete account</strong>, type{" "}
          <code>DELETE</code> in the confirmation field, and submit.
          The deletion runs immediately as a single database
          transaction; there is no grace period or undo.
        </li>
      </ol>

      <h2>By email (fallback)</h2>
      <p>
        If you can&apos;t reach the app — locked out, signed out
        without your password manager, etc. — email{" "}
        <ContactEmail email={contactEmail} /> from
        the address tied to your Showbook account. Subject:
        &quot;Delete my Showbook account&quot;. We action requests
        within 30 days; most go through within a few business days.
      </p>

      <h2>What gets deleted</h2>
      <p>
        Once the deletion runs, every row owned by your account is
        dropped from the database in a single cascade. Specifically:
      </p>
      <ul>
        <li>
          <strong>Your account</strong> — the user row plus your
          stored sign-in profile (name, email, avatar) and the list of
          days you used Showbook.
        </li>
        <li>
          <strong>Show data</strong> — every concert, theatre, comedy,
          and festival entry you&apos;ve added, including
          dates, lineups, notes, and venue / artist follows.
        </li>
        <li>
          <strong>Media</strong> — every photo and video you&apos;ve
          attached to a show, both the database row and the underlying
          file in object storage. The files are removed by a nightly
          cleanup, so they&apos;re gone within 24 hours.
        </li>
        <li>
          <strong>Setlists</strong> — any setlists you&apos;ve
          composed or saved, plus your predicted-setlist preferences.
        </li>
        <li>
          <strong>Preferences and follows</strong> — venue follows,
          artist follows, region preferences, theme, notification
          toggles.
        </li>
        <li>
          <strong>Integration tokens</strong> — tokens for the
          music services and other accounts you connected are deleted.
          The connection may still be listed on the other service&apos;s
          side until you remove it there, but we can no longer call its
          API on your behalf.
        </li>
      </ul>

      <h2>What is retained, and for how long</h2>
      <ul>
        <li>
          <strong>Backups</strong> — daily copies of the database and of
          the server&apos;s disk, plus a database copy before each app
          update, that still include the deleted rows. They&apos;re
          stored with Google Cloud, on Showbook&apos;s server and
          separately from it, are deleted within 30 days, and are never
          restored selectively.
        </li>
        <li>
          <strong>Operational logs</strong> — event names,
          identifiers and the artists, venues or shows a request was
          about (no email content, no auth tokens), retained for 30
          days. After deletion your user ID may still appear in
          older log lines until the window rolls off.
        </li>
        <li>
          <strong>AI request records</strong> — what was sent to the AI
          features (what you typed, your recent shows, your name and the
          shows in your daily email), what came back, and your user ID,
          stored with Langfuse (see the <a href="/privacy">privacy policy</a>). Each
          record is deleted within 30 days of being made, and
          Langfuse&apos;s own backups can hold it for up to 30 days
          after that. Records from before December 30, 2026 are the
          exception: Langfuse may still have them, with no end date, and
          they can include ticket emails read by Gmail import back then.
        </li>
        <li>
          <strong>Usage counters and background jobs</strong> — your
          user ID with how much of the outside services we use you used
          each day, and with recent background tasks (
          {open ? "also your Stripe customer number, if you have one" : "once Showbook can be paid for, also your Stripe customer number"}
          ). Deleted within 30 days.
        </li>
        <li>
          <strong>That day&apos;s limits</strong> — one-way fingerprints
          of your email and sign-in, with how much of the outside services
          you used that day, so that signing up again doesn&apos;t reset
          the daily limits. Deleted within two days.
        </li>
        <li>
          <strong>Subscriptions{open ? "" : ", once Showbook can be paid for"}</strong> —
          deleting your account cancels a subscription bought on the
          website. One bought through Apple has to be cancelled with
          Apple. Stripe and Apple keep your payment history. Stripe also
          keeps your email address and Showbook account ID, even if you
          only opened the payment page.
        </li>
        <li>
          <strong>Free trials{open ? "" : ", once Showbook can be paid for"}</strong> —
          one-way fingerprints of the email and sign-in that had a free
          trial, so there is one per person, for as long as we offer
          trials.{open ? "" : " There are none today."}
        </li>
        {accessPolicyOn() && (
          <li>
            <strong>Free show passes</strong> — the same kind of fingerprints if
            you used your free pass, so there is one per person, for as long as
            we offer it.
          </li>
        )}
        <li>
          <strong>Email send records</strong> — Resend (our email
          provider) keeps its own send / bounce records of the daily
          digests we sent you, per Resend&apos;s retention policy. We
          stop sending the moment your account is deleted.
        </li>
        <li>
          <strong>Third-party copies</strong> — playlists you made
          through Showbook stay in your music service account until
          you delete them there. Public setlist.fm content we
          referenced isn&apos;t ours to delete.
        </li>
      </ul>
      <p>
        We don&apos;t sell user data and deletion is not contingent on
        any review.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or trouble with a deletion request:{" "}
        <ContactEmail email={contactEmail} />.
      </p>
    </article>
  );
}

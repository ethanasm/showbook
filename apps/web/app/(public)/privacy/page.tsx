import type { Metadata } from "next";

import { readLegalSettings } from "@/lib/legal";
import { accessPolicyOn } from "@showbook/api/src/billing/mode";
import { subscriptionsOpen } from "@/lib/subscriptions-open";
import { ContactEmail } from "../contact-email";

export const metadata: Metadata = {
  title: "Privacy · Showbook",
  description:
    "What Showbook collects, why, and how to access or delete your data.",
};

// Copy below is a reasonable consumer-app default in plain English; it
// covers the disclosures legally required for the third-party
// processors the app integrates with (Google Cloud hosting,
// Google OAuth + Places + Maps, Esri, Apple Maps, Apple Music,
// Ticketmaster, setlist.fm, Groq, Langfuse, Resend, Cloudflare,
// OpenStreetMap Nominatim, Axiom, Expo Updates, iTunes Search, Wikidata) and the MCP connector for AI
// assistants. Services only some accounts can use are covered by wording
// shown where they connect them (SPOTIFY_NOTICE in @showbook/shared). Keep it in step with those integrations: a new
// processor or a new kind of data sent to one is a policy change.
// Specifics that vary by deployment (operator contact, jurisdiction)
// are env-driven so the operator fills them in once at deploy time
// without editing TSX.

// Rendered per request so LEGAL_* from .env.prod reach the page (see lib/legal.ts).
export const dynamic = "force-dynamic";

export default function PrivacyPage() {
  const { contactEmail } = readLegalSettings();
  const open = subscriptionsOpen();
  return (
    <article className="legal-doc">
      <p className="legal-doc__updated">Last updated: 2027-01-02</p>
      <h1>Privacy policy</h1>
      <p>
        Showbook is a personal tracker for live shows. It only collects
        what it needs to keep your logbook working, never sells your
        data, and lets you download or delete it.
      </p>

      <h2>Who runs Showbook</h2>
      <p>
        Showbook is run by Ethan Smith, an individual developer in the
        United States, who decides how your data is used (the
        &quot;controller&quot; in EU and UK law). Write to{" "}
        <ContactEmail email={contactEmail} />.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account basics</strong> — what Google or Apple shares
          when you sign in: name and email, plus your picture from
          Google. With Apple you can hide your real address, and we only
          see the relay address Apple makes. We never see your password.
        </li>
        <li>
          <strong>Show data you create</strong> — the concerts, plays,
          comedy sets, and festivals you add (by typing, from a Gmail
          import, a forwarded ticket email, a music service import, an Apple
          Wallet pass, a PDF ticket,
          or a photo of a playbill or festival poster), plus any notes,
          photos, videos, and setlists you attach.
        </li>
        <li>
          <strong>Follows and preferences</strong> — venues and artists
          you follow, your region(s) for nearby-show discovery, your own
          names for venues and artists, a web page you suggest for a
          venue&apos;s listings (we don&apos;t open it), theme settings, notification settings
          (including quiet hours and the presale programs you name),
          and, for alerts and the daily email, the time zone of the phone or
          browser you used last.
        </li>
        <li>
          <strong>Location (mobile, optional)</strong> — if you allow
          location access during setup, the app reads your approximate
          position once, uses your phone&apos;s built-in lookup to turn
          it into a city name, and saves that as a region. We
          don&apos;t track your location after that.
        </li>
        <li>
          <strong>Integration tokens</strong> — when you connect
          a music service, we store the access tokens encrypted at rest
          (AES-256-GCM). When you sign in via Gmail import, we use the
          one-time access token and don&apos;t persist it. When you
          connect an AI assistant (see below), we store only hashes of
          the tokens we issue it, plus the name it registered with.
        </li>
        <li>
          <strong>Email forwarding (optional)</strong> — if you turn on
          email forwarding, we create a private address for you and
          store it. When mail arrives there we keep the ticket details
          found in it (artist, venue, date, seat, price) until you add
          or dismiss them. From an email about ticket sales, a visit to
          the venue or a change to a show we keep the show it is about,
          the sale times, the presale code, a link, the domain it says
          it came from, the venue&apos;s instructions (with door times
          and entrance), and what changed (with the refund deadline).
          We also keep a record that the message was handled: one-way
          fingerprints of its ID and its contents, the time, and the
          outcome, so a repeat is skipped and the daily limit can be
          counted. If Gmail sends a forwarding confirmation to the address, we keep
          its code and link until you dismiss them. We do not keep the
          email itself, its subject, or the sender&apos;s name or
          address. Turning forwarding off deletes the address.
        </li>
        <li>
          <strong>Private calendar (optional)</strong> — if you turn on
          the calendar link, we create a private address and store it.
          Anyone who has the address can read the shows you have tickets
          for{accessPolicyOn() ? ", the show your pass is for," : ""} and
          those of about the last year: the name, date, time, venue (by
          your own name for it, if you gave it one), city and state or
          country, whether the show was postponed or cancelled, and a link
          that only opens for you. Your seats, prices, notes and name
          are never in it. We don&apos;t read your own calendar.
        </li>
        <li>
          <strong>Days you use Showbook</strong> — the dates (in UTC)
          you used your account, one entry per day, so we can count how
          many people use Showbook. Not what you did or when in the day.
        </li>
        <li>
          <strong>Operational logs</strong> — error and event logs,
          including mobile app crash reports (error message, stack
          trace, app version, platform). They can name the artist, venue
          or show a request was about. No email bodies, no auth tokens.
          Kept for 30 days for troubleshooting.
        </li>
        <li>
          <strong>Usage counters</strong> — how much of the outside
          services we use (such as AI, Google Places, Ticketmaster and
          setlist.fm) your account used each day, to stay within costs
          and limits.
        </li>
        <li>
          <strong>IP address</strong> — held briefly in memory to stop
          one address from flooding the service. We don&apos;t save it
          to your account. Cloudflare, which carries our traffic, also
          sees it. We use Cloudflare&apos;s records to count how many
          different people open our front page. For that count we tell
          visitors apart by IP address and browser, and keep only the
          totals.
        </li>
      </ul>
      <p>
        To have an account you need to give us the name and email your
        sign-in shares. Everything else is up to you.
      </p>

      <h2>Why we use it</h2>
      <p>EU and UK law asks for a legal reason for each use. Ours are:</p>
      <ul>
        <li>
          <strong>To give you the service you signed up for</strong>{" "}
          (contract) — your account, shows, follows, preferences, photos
          and videos, and your subscription
          {open ? "." : " once you can pay for one."}
        </li>
        <li>
          <strong>Because you said yes</strong> (consent) — AI help,
          Gmail import and email forwarding, the AI request records those
          three leave, location, the private calendar link, and connecting
          a music service or an AI assistant. You can change your mind at any time by
          turning it off or disconnecting it. That doesn&apos;t undo what
          was done before.
        </li>
        <li>
          <strong>To keep Showbook working, safe and affordable</strong>{" "}
          (legitimate interests) — logs, usage counters, the days you use
          Showbook, IP addresses, counting visitors, backups, keeping free trials to one per
          person{open ? "" : " once there are any"}, and the daily email,
          which you can turn off.
        </li>
      </ul>

      <h2>Third-party processors</h2>
      <p>
        Showbook sends data to a handful of trusted services strictly to
        deliver features you&apos;ve enabled. Each is bound by its own
        privacy policy. Some accounts can also connect a service that
        isn&apos;t open to everyone; they are shown what it receives and
        what we store before they connect it. We also look artists up by
        name in outside music and reference catalogs to find their photos
        and IDs. Those requests carry the name only, never who you are.
      </p>
      <ul>
        <li>
          <strong>Google Cloud (hosting)</strong> — runs the server
          Showbook and its database are on, and stores our backups.
        </li>
        <li>
          <strong>Google (sign-in, Gmail import, Places)</strong>{" "}
          — OAuth handshake for sign-in; scoped Gmail read access only
          when you trigger an import; Google Places for venue and city
          search (receives what you type in those search boxes) and
          venue photos.
        </li>
        <li>
          <strong>Apple (sign-in)</strong> — the handshake when you use
          Sign in with Apple. We keep the token Apple gives us only to
          revoke that sign-in when you delete your account.
        </li>
        <li>
          <strong>Groq (AI)</strong> — Showbook uses Groq&apos;s API to
          read and write text in the places below. We ask you before
          anything is sent. Gmail import and email forwarding each ask
          their own question; one answer covers the rest, and you can
          change it with &quot;AI help&quot; in Settings (&quot;Me&quot; in the app). If you say no,
          nothing is sent and you can still add shows by hand.
          <ul>
            <li>
              Gmail import: the matched email subject, sender, date,
              and body (first 8 KB), or the text of an attached PDF
              ticket, to extract ticket details. You consent to this
              before your first scan.
            </li>
            <li>
              Email forwarding: the same parts of each email you
              forward to your Showbook address (subject, sender, date,
              body, or the text of an attached PDF ticket), plus the
              text of its links and the sites they go to, to
              extract ticket details, presale times and codes, and news
              from the venue. You consent to this when you turn
              forwarding on.
            </li>
            <li>
              Adding a show by typing or chat: your message, plus a
              short list of your recent shows so follow-ups like
              &quot;the same venue&quot; make sense.
            </li>
            <li>
              Photos and PDFs of playbills and festival posters: the
              image or text, to pull out the cast or lineup.
            </li>
            <li>
              Photos of flyers: the image, to read the show&apos;s name,
              kind, dates, times, venues, cities and link.
            </li>
            <li>
              PDF tickets you upload: the text, to extract ticket
              details.
            </li>
            <li>
              Short generated messages: your name, your seats and the
              shows in your daily email, to write its opening lines,
              and the details of a show you just saved in the app,
              however you entered it, to write the confirmation.
            </li>
          </ul>
          Only the structured result is saved to your Showbook account;
          the email, message, or image itself is not.
        </li>
        <li>
          <strong>Langfuse (AI debugging)</strong> — each Groq request
          above is recorded in Langfuse so we can debug mistakes and
          watch AI costs. For email and PDF tickets (Gmail import,
          forwarded email, an uploaded PDF ticket) the record holds
          only the model, token counts, cost, and whether the request
          worked: the email or ticket text and the extracted details
          are not sent to Langfuse. For playbills and posters, the cast
          or lineup we read is recorded, and the text of a PDF, but not
          the photo. For flyers, the show details we read are recorded,
          but not the photo. For typed or chat messages and generated messages,
          the content sent and the response are recorded. Most records
          carry your account ID. Langfuse is not used for anything else.
        </li>
        <li>
          <strong>Apple Music</strong> — only if you connect it. We read
          the artists in your library and whether songs from your shows
          are in it, and we create playlists and add songs when you ask.
          We store an encrypted access token, your account&apos;s
          country, links to playlists we made, and artists you hide. We
          don&apos;t sell it, use it for ads or send it to AI services.
          Disconnect in Settings and we delete it at once; backups
          keep it for up to 30 days. New playlists we make are public
          where Apple allows it: anyone can see them, with your Apple Music
          name, until you make them private in Apple Music. Playlists we made stay in your
          Apple Music library until you delete them there.
        </li>
        <li>
          <strong>Ticketmaster Discovery API</strong> — discover
          upcoming shows for venues/artists you follow and match the
          shows you add. We cache results to stay within their rate
          limits. Event data is attributed to Ticketmaster where
          displayed.
        </li>
        <li>
          <strong>setlist.fm</strong> — past setlists used to power
          predicted-setlist features. We display setlist.fm attribution
          where their data is shown.
        </li>
        <li>
          <strong>Map providers</strong> — when you open a map, your
          browser or phone loads map tiles directly from Esri (web),
          Apple Maps (iOS), or Google Maps (Android), so that provider
          sees your IP address and the area you&apos;re viewing.
        </li>
        <li>
          <strong>OpenStreetMap Nominatim</strong> — a fallback for
          finding a venue&apos;s coordinates from its name and address.
          No personal data is sent.
        </li>
        <li>
          <strong>Resend (email)</strong> — sends the optional daily
          digest. Every digest includes a one-click unsubscribe.
        </li>
        <li>
          <strong>Your calendar app</strong> — if you add your private
          calendar to one, such as Apple Calendar or Google Calendar, its
          provider gets the address and the shows in it, and checks it for
          changes.
        </li>
        <li>
          <strong>Cloudflare</strong> — fronts the app via Cloudflare
          Tunnel for HTTPS termination and DDoS protection, stores
          the photos and videos you upload (Cloudflare R2), and
          receives mail sent to email-forwarding addresses, which it
          hands to Showbook (Cloudflare Email Routing).
        </li>
        <li>
          <strong>Axiom</strong> — operational log ingest. No email
          content is shipped to Axiom; we log event names, identifiers
          (such as your account ID), counters, and the names of artists,
          venues and shows being looked up.
        </li>
        <li>
          <strong>Expo</strong> — the mobile app checks Expo&apos;s
          servers for updates when it starts, so Expo sees your IP
          address, platform, app version and a random ID for that
          install. After a crash it may also get the start of the error
          message.
        </li>
        <li>
          <strong>Apple (song previews)</strong> — when you play a
          song preview, we look up its title and artist in
          Apple&apos;s iTunes catalog, and your device loads the clip
          from Apple. We don&apos;t send who you are.
        </li>
        <li>
          <strong>Wikidata</strong> — artist names, to find their photos
          and catalog IDs. No personal data is sent.
        </li>
      </ul>

      {/* California (Business and Professions Code 22575(b)(5) and (6)) asks for
          both answers. An ad, analytics or tracking script would make them false,
          along with the App Privacy answers in docs/specs/app-store-listing.md. */}
      <h2>Cookies and tracking</h2>
      <p>
        We don&apos;t track you across other websites or apps. Showbook
        has no ads and no advertising or analytics cookies. The only
        activity we read from another service is from one you connect,
        such as a music service or Gmail. We use it for your Showbook
        account, never for ads.
      </p>
      <p>
        Our own cookies sign you in, keep sign-ins and connections
        secure, and remember your time zone. Your browser also stores
        things like your theme and the tips you&apos;ve closed.
        Cloudflare, which carries our traffic, runs a small script on our
        pages and sets a cookie to tell people from bots.
      </p>
      <p>
        Some things load straight from other companies: maps, some
        pictures (artists, albums and your Google profile picture), song
        previews, and a music service&apos;s own code when you connect it
        and on show pages once it&apos;s connected. Those companies see
        your IP address and may see that you&apos;re using Showbook. They
        could set their own cookies, or link your visit to what they know
        about you from other sites. Their privacy policies cover what they
        do, and so do Google&apos;s, Apple&apos;s and Stripe&apos;s when
        you use their sign-in or payment pages.
      </p>
      <p>
        If your browser sends a &quot;Do Not Track&quot; or Global Privacy
        Control signal, nothing changes, because we do no tracking for it
        to turn off.
      </p>

      <h2>Paying for Showbook</h2>
      <p>
        {open
          ? "You need a subscription to use Showbook. If you open the payment page or subscribe:"
          : "You can't pay for Showbook yet, so none of this happens today. Once subscriptions open:"}
      </p>
      <ul>
        <li>
          <strong>Apple or Stripe</strong> takes your payment, depending
          on whether you subscribe in the iPhone app or on the website.
          On the website the seller is Stripe&apos;s company Link, which
          also handles receipts and refunds. We never see your card
          number. Stripe gets your email address and Showbook account ID
          as soon as you open the payment page, even if you don&apos;t
          buy. Both keep their own payment records.
        </li>
        <li>
          <strong>RevenueCat</strong> keeps a record of subscriptions for
          us, and tells us whether one bought through Apple is running.
          It gets your account ID when you open the website&apos;s payment
          page or the iPhone app&apos;s subscribe screen, even if you
          don&apos;t buy, and what you buy. The iPhone app contacts it
          directly from that screen, and whenever the app starts if you
          subscribed through Apple. So it also sees your iPhone model, app
          and iOS versions, languages and App Store country, an ID Apple
          gives your device for our apps only (not the advertising ID),
          and your IP address, which it uses to work out your country. It
          also gets your account ID when you delete your account, so it
          can delete any record it has.
        </li>
        <li>
          <strong>We store</strong> which store you paid in, the plan,
          whether it&apos;s a free trial, its dates, whether it
          renews, was refunded or had a payment fail, the country in your
          billing address if you paid on the website, your Stripe
          customer number, when you last opened the payment page, and
          when we last checked your subscription. We keep these until you delete your account.
        </li>
        <li>
          <strong>The country you&apos;re visiting from</strong>, worked
          out from your internet connection, picks the price the website shows you. We
          don&apos;t store that.
        </li>
        <li>
          <strong>Free trials</strong> are one per person. To check that,
          we keep one-way fingerprints of your email and sign-in after
          you delete your account, for as long as we offer trials. On their
          own they can&apos;t be turned back into your email.
        </li>
        {accessPolicyOn() && (
          <li>
            <strong>The free show pass</strong> is one per person too. If you
            used it, we keep the same kind of fingerprints after you delete
            your account, for as long as we offer it.
          </li>
        )}
        <li>
          <strong>Deleting your account</strong> cancels a subscription
          bought on the website and deletes your RevenueCat record. One
          bought through Apple has to be cancelled with Apple. Stripe
          keeps your email, Showbook account ID and any payment history,
          even if you only opened the payment page.
        </li>
      </ul>

      <h2>Where your data is</h2>
      <p>
        Showbook&apos;s server is in the United States, and most of the
        services above process data there. If you&apos;re in the EU or
        UK, that means your data leaves it. The companies that
        store or process your account&apos;s data for us (such as Google
        Cloud, Cloudflare, Groq, Axiom and Resend) cover this in their
        data processing terms, with the European Commission&apos;s
        standard contractual clauses and the UK addendum, or with the
        EU-US Data Privacy Framework. Email us for a copy.
      </p>

      <h2>AI assistants you connect</h2>
      <p>
        You can connect Claude or another assistant that supports the
        Model Context Protocol (MCP) to your Showbook account. Nothing
        is shared until you sign in and approve the connection. Once
        approved, the assistant can read your shows, artists, venues,
        stats, setlists, and discover feeds, search Ticketmaster, add
        shows, and follow or unfollow artists and venues. It cannot
        edit or delete shows.
      </p>
      <p>
        Whatever the assistant reads from Showbook is sent to that
        assistant&apos;s provider (for Claude, Anthropic) and handled
        under the provider&apos;s own privacy policy, not this one. You
        can see and disconnect them at any time from
        Settings → AI assistants; disconnecting cuts off access
        immediately.
      </p>

      <h2>Data retention</h2>
      <ul>
        <li>
          <strong>Your show data</strong> — kept until you delete it
          (per-show or whole-account).
        </li>
        <li>
          <strong>Backups</strong> — daily copies of the database and of the
          server&apos;s disk, plus a database copy before each app
          update. They&apos;re stored with Google Cloud, on
          Showbook&apos;s server and separately from it, and deleted
          within 30 days. Data you delete stays in them until then.
        </li>
        <li>
          <strong>Days you use Showbook</strong> — kept until you
          delete your account.
        </li>
        <li>
          <strong>Operational logs</strong> — 30 days.
        </li>
        <li>
          <strong>AI request records (Langfuse)</strong> — each one is
          deleted within 30 days of being made. Langfuse&apos;s own
          backups can hold it for up to 30 days after that. Records from
          before December 30, 2026 are the exception: Langfuse may still
          have them, with no end date, and they can include ticket emails
          read by Gmail import back then.
        </li>
        <li>
          <strong>Usage counters</strong> — deleted within 30 days. If
          you delete your account, we also keep that day&apos;s counters
          under one-way fingerprints of your email and sign-in, so that
          signing up again doesn&apos;t reset the daily limits. Those are
          deleted within two days. On their own they can&apos;t be turned
          back into your email.
        </li>
        <li>
          <strong>Email forwarding</strong> — ticket details wait
          until you add or dismiss them, then they are cleared. News
          about a show waits until you save or skip it, and saved news
          is deleted within a day of the show being deleted. A presale
          code is deleted about two days after the sale ends, or after
          the show if we found no end, and after about six months if we
          found neither. The record that a message was handled (fingerprints, time,
          outcome) is kept until you delete your account.
        </li>
        <li>
          <strong>Private calendar</strong> — the address stops working
          and is deleted when you revoke it or delete your account. Your
          calendar app can keep copies it already made.
        </li>
        <li>
          <strong>Completed background jobs</strong> — deleted after 7
          days.
        </li>
      </ul>

      <h2>Your rights</h2>
      <p>
        You can exercise the following from your{" "}
        <a href="/preferences">Settings page</a>:
      </p>
      <ul>
        <li>
          <strong>Access / portability</strong> — &quot;Download your
          data&quot; gives you a JSON file of what our database holds
          about you. It lists your photos and videos but doesn&apos;t
          include the files, and it leaves out sign-in tokens, the address
          of your private calendar, logs, AI
          request records, usage counters, background job records and
          the fingerprints of forwarded emails and free trials. Email us
          if you want any of those.
        </li>
        <li>
          <strong>Deletion</strong> — &quot;Delete shows or account&quot; permanently erases every show, follow, photo,
          video, integration, and connected app we hold. Uploaded
          files are removed from storage within 24 hours.
        </li>
        <li>
          <strong>Email opt-out</strong> — the daily email switch
          plus a one-click unsubscribe link in every email.
        </li>
        <li>
          <strong>Integration revoke</strong> — disconnect a
          music service, Gmail, or any connected AI assistant, turn off email
          forwarding, or revoke your calendar link, any time from Settings.
        </li>
      </ul>
      <p>
        If you&apos;re in the EU or UK, you can also ask us to correct
        your data, limit how we use it, or stop a use based on our
        legitimate interests, and take back any consent you gave. Email
        the contact below and we&apos;ll answer within 30 days. You can
        also complain to the data protection authority where you live: in
        the EU,{" "}
        <a href="https://www.edpb.europa.eu/about-edpb/our-members_en">
          your country&apos;s authority
        </a>
        , and in the UK,{" "}
        <a href="https://ico.org.uk/make-a-complaint/">
          the Information Commissioner&apos;s Office
        </a>
        .
      </p>

      <h2>Changes to this policy</h2>
      <p>
        When this policy changes, we update this page and the date at the
        top. If a change affects how we use your data in a way that
        matters to you, we email you before it takes effect.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or privacy requests:{" "}
        <ContactEmail email={contactEmail} />.
      </p>
    </article>
  );
}

// `React` must stay in scope: tsx's runtime transpiler still emits the
// classic JSX transform for this file (it ignores `jsx: "react-jsx"` in
// the package tsconfig), so JSX expressions compile to `React.createElement`
// calls that would throw `React is not defined` at render time without
// this import. The synthetic export below anchors the symbol so
// `noUnusedLocals` doesn't strip it — exports are exempt from the check
// and this alias is not re-exported from `src/index.ts`.
import * as React from 'react';
export type _JsxAnchor = React.CSSProperties;
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';

/** Phase 11 §15o — predicted-setlist tile data rendered below each
 *  show row in the "Tonight" section. Built server-side by the
 *  digest job's `renderPredictedSetlistTile` so the email template
 *  stays presentation-only. */
export interface PredictedSetlistTilePayload {
  /** Always rendered: "{N} song setlist predicted ({P}%)". */
  summary: string;
  /** Empty when `blurred` is true. */
  topTitles: ReadonlyArray<string>;
  /** When true, render the curtain copy + "tap to reveal" link
   *  instead of the title list. */
  blurred: boolean;
}

export interface DailyDigestProps {
  displayName: string;
  todayShows: ReadonlyArray<{
    headliner: string;
    venueName: string;
    seat: string | null;
    /** Optional predicted-setlist tile rendered below the row.
     *  Omitted when no prediction is available. */
    predictedSetlistTile?: PredictedSetlistTilePayload | null;
  }>;
  upcomingShows: ReadonlyArray<{
    headliner: string;
    venueName: string;
    dateLabel: string;
    daysUntil: number;
  }>;
  newAnnouncements: ReadonlyArray<{
    headliner: string;
    venueName: string;
    whenLabel: string;
    /** See `BucketedAnnouncement.reason` in
     *  `packages/jobs/src/notifications.ts`. `region` is what backs the
     *  "Near you" section for region-only opt-ins. */
    reason: 'venue' | 'artist' | 'region';
    onSaleSoon: boolean;
  }>;
  /** Optional 1–2 paragraph LLM-generated opener. Falls back to a static
   *  greeting when null. Paragraphs are separated by a blank line. */
  preamble?: string | null;
  appUrl: string;
  /** True when the user has no active regions. Renders a small footer
   *  nudge inviting them to add one so the digest can focus on their
   *  area instead of pulling shows from everywhere. */
  noRegionNudge?: boolean;
  /** Pre-minted one-click unsubscribe URL (signed token). The same URL
   *  is set on the List-Unsubscribe header in the SMTP envelope —
   *  see `packages/jobs/src/notifications.ts`. Optional only to keep
   *  back-compat with existing smoke fixtures; prod always provides it. */
  unsubscribeUrl?: string;
  /** Physical postal address required by CAN-SPAM §7. */
  physicalAddress?: string;
}

// Datebook light tokens (docs/specs/design-system.md). Email has no dark
// theme. `faint` (2.9:1 on white) is under the 4.5:1 body-text floor, so
// all secondary text uses `muted` (6.0:1 on bg, 5.6:1 on surface).
// The roles are swapped on purpose: the canvas is `surface` and the card is
// `bg`, so the white card reads as the page inside a grey mail client.
const C = {
  bg: '#FFFFFF',
  surface: '#F6F7F9',
  ink: '#14151A',
  muted: '#5E6370',
  rule: '#E6E8EC',
  ruleStrong: '#DDE0E6',
  accent: '#FFD166',
  accentText: '#1A1408',
} as const;

// Datebook radii: rows and tiles (the summary strip), cards, chips and
// buttons.
const R = {
  md: '18px',
  lg: '24px',
  pill: '999px',
} as const;

// Figtree is the app's one family. Most mail clients won't fetch a web
// font and none of them ship Figtree, so it heads a system sans stack.
// No @font-face: Apple Mail would load it but Gmail and Outlook would not,
// so readers would see two different typefaces depending on their client. The ladder below matches the app's: no
// uppercase, no tracking above 0, nothing heavier than 600.
const FONT_STACK =
  "'Figtree', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

const styles = {
  body: {
    backgroundColor: C.surface,
    fontFamily: FONT_STACK,
    color: C.ink,
    margin: 0,
    padding: '32px 0',
  },
  container: {
    backgroundColor: C.bg,
    maxWidth: '600px',
    margin: '0 auto',
    padding: '0',
    borderRadius: R.lg,
    overflow: 'hidden',
  },
  header: {
    padding: '28px 32px 0',
  },
  wordmark: {
    fontSize: '12px',
    fontWeight: 600,
    color: C.ink,
    margin: 0,
  },
  dateLine: {
    fontSize: '12px',
    color: C.muted,
    margin: '4px 0 0',
  },
  headerRule: {
    borderTop: `1px solid ${C.ruleStrong}`,
    borderBottom: 'none',
    borderLeft: 'none',
    borderRight: 'none',
    margin: '20px 0 0',
  },
  hero: {
    padding: '24px 32px 28px',
  },
  heroEyebrow: {
    fontSize: '11px',
    fontWeight: 600,
    color: C.ink,
    margin: '0 0 8px',
  },
  heroHeadline: {
    fontSize: '28px',
    fontWeight: 600,
    color: C.ink,
    letterSpacing: '-0.02em',
    lineHeight: '32px',
    margin: 0,
  },
  greet: {
    fontSize: '14px',
    color: C.muted,
    margin: '12px 0 0',
    lineHeight: '20px',
  },
  preamble: {
    fontSize: '15px',
    color: C.ink,
    margin: '16px 0 0',
    lineHeight: '24px',
    letterSpacing: '-0.005em',
  },
  preambleBreak: {
    fontSize: '15px',
    color: C.ink,
    margin: '10px 0 0',
    lineHeight: '24px',
    letterSpacing: '-0.005em',
  },
  summaryStrip: {
    margin: '20px 0 0',
    padding: '10px 14px',
    backgroundColor: C.surface,
    borderRadius: R.md,
    fontSize: '12px',
    color: C.muted,
    lineHeight: '16px',
  },
  summaryDot: {
    color: C.muted,
    margin: '0 8px',
  },
  summaryCount: {
    color: C.ink,
    fontWeight: 600,
  },
  section: {
    padding: '0 32px',
  },
  sectionDivider: {
    borderTop: `1px solid ${C.rule}`,
    borderBottom: 'none',
    borderLeft: 'none',
    borderRight: 'none',
    margin: '20px 32px 20px',
    // Hr defaults to width 100%, which with side margins overshoots the
    // card's right edge. Auto lets the margins inset it on both sides.
    width: 'auto',
  },
  sectionTitle: {
    fontSize: '11px',
    fontWeight: 600,
    color: C.muted,
    margin: '0 0 14px',
  },
  rowWrap: {
    margin: '0 0 12px',
  },
  rowHead: {
    fontSize: '15px',
    fontWeight: 600,
    color: C.ink,
    letterSpacing: '-0.005em',
    lineHeight: '20px',
    margin: 0,
  },
  rowMeta: {
    fontSize: '13px',
    color: C.muted,
    lineHeight: '18px',
    margin: '2px 0 0',
  },
  rowAccent: {
    fontSize: '12px',
    color: C.ink,
    fontWeight: 600,
    margin: '4px 0 0',
  },
  chip: {
    display: 'inline-block',
    padding: '2px 8px',
    fontSize: '10px',
    fontWeight: 600,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: R.pill,
    marginLeft: '8px',
    verticalAlign: '2px',
  },
  ctaWrap: {
    padding: '24px 32px 32px',
    textAlign: 'center' as const,
  },
  cta: {
    display: 'inline-block',
    padding: '12px 24px',
    fontSize: '13px',
    fontWeight: 600,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: R.pill,
    textDecoration: 'none',
  },
  footer: {
    padding: '20px 32px 28px',
    borderTop: `1px solid ${C.rule}`,
    fontSize: '12px',
    color: C.muted,
    lineHeight: '18px',
    textAlign: 'center' as const,
  },
  footerLink: {
    color: C.muted,
    textDecoration: 'underline',
  },
} as const;

function Row({
  headliner,
  venueName,
  meta,
  accentMeta,
  chip,
}: {
  headliner: string;
  venueName: string;
  meta?: string;
  accentMeta?: string;
  chip?: string;
}) {
  return (
    <Section style={styles.rowWrap}>
      <Text style={styles.rowHead}>
        {headliner}
        {chip ? <span style={styles.chip}>{chip}</span> : null}
      </Text>
      <Text style={styles.rowMeta}>
        {venueName}
        {meta ? ` · ${meta}` : ''}
      </Text>
      {accentMeta ? <Text style={styles.rowAccent}>{accentMeta}</Text> : null}
    </Section>
  );
}

// Phase 11 §15o — predicted-setlist tile in the "Tonight" section.
// Summary line is always shown; the title list is conditional on the
// user's setlistSpoilers preference resolved upstream in the digest job.
function PredictedSetlistTile({
  tile,
  appUrl,
}: {
  tile: PredictedSetlistTilePayload;
  appUrl: string;
}) {
  return (
    <Section style={tileStyles.wrap}>
      <Text style={tileStyles.summary}>{tile.summary}</Text>
      {tile.blurred ? (
        <Text style={tileStyles.muted}>
          Spoiler-blurred ·{' '}
          <a href={`${appUrl}/preferences`} style={styles.footerLink}>
            tap to reveal
          </a>
        </Text>
      ) : tile.topTitles.length > 0 ? (
        <Text style={tileStyles.titles}>
          {tile.topTitles.join(' · ')}
        </Text>
      ) : null}
    </Section>
  );
}

const tileStyles = {
  wrap: {
    padding: '4px 32px 12px 32px',
    margin: 0,
  },
  summary: {
    fontSize: '13px',
    color: C.muted,
    margin: 0,
    lineHeight: 1.4,
  },
  titles: {
    fontSize: '13px',
    color: C.ink,
    margin: '4px 0 0 0',
    lineHeight: 1.4,
  },
  muted: {
    fontSize: '13px',
    color: C.muted,
    margin: '4px 0 0 0',
    lineHeight: 1.4,
    fontStyle: 'italic' as const,
  },
} as const;

function todayDateLabel(): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function splitPreamble(text: string): string[] {
  return text
    .split(/\n{2,}|\r\n\r\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .slice(0, 2);
}

export function DailyDigest({
  displayName,
  todayShows,
  upcomingShows,
  newAnnouncements,
  preamble,
  appUrl,
  noRegionNudge,
  unsubscribeUrl,
  physicalAddress,
}: DailyDigestProps) {
  const todayCount = todayShows.length;
  const upcomingCount = upcomingShows.length;
  const announcementCount = newAnnouncements.length;

  const previewText =
    todayCount > 0
      ? `Tonight: ${todayShows.map((s) => s.headliner).join(', ')}`
      : announcementCount > 0
        ? `${announcementCount} new show${announcementCount === 1 ? '' : 's'} for you`
        : `${upcomingCount} upcoming show${upcomingCount === 1 ? '' : 's'} this week`;

  const byVenue = newAnnouncements.filter((a) => a.reason === 'venue');
  const byArtist = newAnnouncements.filter((a) => a.reason === 'artist');
  const byRegion = newAnnouncements.filter((a) => a.reason === 'region');
  const onSaleSoon = newAnnouncements.filter((a) => a.onSaleSoon);

  const eyebrow =
    todayCount > 0
      ? 'Show day'
      : announcementCount > 0
        ? 'Just announced'
        : 'On the calendar';

  const headline =
    todayCount > 0
      ? todayCount === 1
        ? 'Tonight, the lights go down.'
        : `${todayCount} shows tonight.`
      : announcementCount > 0
        ? `${announcementCount} new ${announcementCount === 1 ? 'show' : 'shows'} you might want.`
        : upcomingCount > 0
          ? `${upcomingCount} ${upcomingCount === 1 ? 'show' : 'shows'} this week.`
          : 'Your week ahead.';

  return (
    <Html>
      <Head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
      </Head>
      <Preview>{previewText}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.header}>
            <Text style={styles.wordmark}>Showbook</Text>
            <Text style={styles.dateLine}>{todayDateLabel()}</Text>
            <Hr style={styles.headerRule} />
          </Section>

          <Section style={styles.hero}>
            <Text style={styles.heroEyebrow}>{eyebrow}</Text>
            <Heading style={styles.heroHeadline}>{headline}</Heading>
            {preamble ? (
              splitPreamble(preamble).map((para, i) => (
                <Text
                  key={`preamble-${i}`}
                  style={i === 0 ? styles.preamble : styles.preambleBreak}
                >
                  {para}
                </Text>
              ))
            ) : (
              <Text style={styles.greet}>
                Hi {displayName} — here's what's on.
              </Text>
            )}
            {todayCount + upcomingCount + announcementCount > 0 ? (
              <Text style={styles.summaryStrip}>
                {todayCount > 0 ? (
                  <>
                    <span style={styles.summaryCount}>{todayCount}</span> tonight
                  </>
                ) : null}
                {todayCount > 0 && upcomingCount > 0 ? (
                  <span style={styles.summaryDot}>·</span>
                ) : null}
                {upcomingCount > 0 ? (
                  <>
                    <span style={styles.summaryCount}>{upcomingCount}</span> this week
                  </>
                ) : null}
                {(todayCount > 0 || upcomingCount > 0) && announcementCount > 0 ? (
                  <span style={styles.summaryDot}>·</span>
                ) : null}
                {announcementCount > 0 ? (
                  <>
                    <span style={styles.summaryCount}>{announcementCount}</span> new for you
                  </>
                ) : null}
              </Text>
            ) : null}
          </Section>

          {todayCount > 0 ? (
            <>
              <Hr style={styles.sectionDivider} />
              <Section style={styles.section}>
                <Text style={styles.sectionTitle}>Tonight</Text>
                {todayShows.map((s, i) => (
                  <div key={`today-${i}`}>
                    <Row
                      headliner={s.headliner}
                      venueName={s.venueName}
                      accentMeta={s.seat ? `Seat · ${s.seat}` : undefined}
                    />
                    {s.predictedSetlistTile ? (
                      <PredictedSetlistTile
                        tile={s.predictedSetlistTile}
                        appUrl={appUrl}
                      />
                    ) : null}
                  </div>
                ))}
              </Section>
            </>
          ) : null}

          {upcomingCount > 0 ? (
            <>
              <Hr style={styles.sectionDivider} />
              <Section style={styles.section}>
                <Text style={styles.sectionTitle}>Coming up this week</Text>
                {upcomingShows.map((s, i) => (
                  <Row
                    key={`upcoming-${i}`}
                    headliner={s.headliner}
                    venueName={s.venueName}
                    meta={`${s.dateLabel} · in ${s.daysUntil} day${s.daysUntil === 1 ? '' : 's'}`}
                  />
                ))}
              </Section>
            </>
          ) : null}

          {byVenue.length > 0 ? (
            <>
              <Hr style={styles.sectionDivider} />
              <Section style={styles.section}>
                <Text style={styles.sectionTitle}>At venues you follow</Text>
                {byVenue.map((a, i) => (
                  <Row
                    key={`venue-${i}`}
                    headliner={a.headliner}
                    venueName={a.venueName}
                    meta={a.whenLabel}
                    chip={a.onSaleSoon ? 'On sale soon' : undefined}
                  />
                ))}
              </Section>
            </>
          ) : null}

          {byArtist.length > 0 ? (
            <>
              <Hr style={styles.sectionDivider} />
              <Section style={styles.section}>
                <Text style={styles.sectionTitle}>By artists you follow</Text>
                {byArtist.map((a, i) => (
                  <Row
                    key={`artist-${i}`}
                    headliner={a.headliner}
                    venueName={a.venueName}
                    meta={a.whenLabel}
                    chip={a.onSaleSoon ? 'On sale soon' : undefined}
                  />
                ))}
              </Section>
            </>
          ) : null}

          {byRegion.length > 0 ? (
            <>
              <Hr style={styles.sectionDivider} />
              <Section style={styles.section}>
                <Text style={styles.sectionTitle}>Near you</Text>
                {byRegion.map((a, i) => (
                  <Row
                    key={`region-${i}`}
                    headliner={a.headliner}
                    venueName={a.venueName}
                    meta={a.whenLabel}
                    chip={a.onSaleSoon ? 'On sale soon' : undefined}
                  />
                ))}
              </Section>
            </>
          ) : null}

          {onSaleSoon.length > 0 &&
          byVenue.length === 0 &&
          byArtist.length === 0 &&
          byRegion.length === 0 ? (
            <>
              <Hr style={styles.sectionDivider} />
              <Section style={styles.section}>
                <Text style={styles.sectionTitle}>On sale this week</Text>
                {onSaleSoon.map((a, i) => (
                  <Row
                    key={`onsale-${i}`}
                    headliner={a.headliner}
                    venueName={a.venueName}
                    meta={a.whenLabel}
                    chip="On sale soon"
                  />
                ))}
              </Section>
            </>
          ) : null}

          <Section style={styles.ctaWrap}>
            <Link href={`${appUrl}/discover?tab=digest`} style={styles.cta}>
              Open Showbook
            </Link>
          </Section>

          <Section style={styles.footer}>
            {noRegionNudge ? (
              <Text style={{ margin: '0 0 10px', color: C.muted }}>
                Showing shows from everywhere ·{' '}
                <Link
                  href={`${appUrl}/preferences#regions`}
                  style={styles.footerLink}
                >
                  set a region
                </Link>{' '}
                to focus this digest near you.
              </Text>
            ) : null}
            <Text style={{ margin: 0, color: C.muted }}>
              You're receiving this because email notifications are on for your
              Showbook account.
            </Text>
            <Text style={{ margin: '8px 0 0', color: C.muted }}>
              <Link
                href={`${appUrl}/preferences`}
                style={styles.footerLink}
              >
                Manage notifications
              </Link>
              {unsubscribeUrl ? (
                <>
                  {' · '}
                  <Link href={unsubscribeUrl} style={styles.footerLink}>
                    Unsubscribe in one click
                  </Link>
                </>
              ) : null}
            </Text>
            {physicalAddress ? (
              <Text
                style={{
                  margin: '14px 0 0',
                  color: C.muted,
                  fontSize: '10.5px',
                }}
              >
                {physicalAddress}
              </Text>
            ) : null}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

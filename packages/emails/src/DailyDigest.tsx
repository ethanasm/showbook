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
  Button,
  Container,
  Head,
  Heading,
  Html,
  Img,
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

export interface DigestNotice {
  id: string;
  title: string;
  where: string;
  action: string;
  headline: string;
  text: string;
  lines: ReadonlyArray<{ label: string; value: string }>;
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
  /** News about what they follow, the one to lead with first. Set, even when
   *  empty, once the alerts are switched on: the email then has its new look. */
  notices?: ReadonlyArray<DigestNotice>;
  /** There are more than these. */
  moreNotices?: boolean;
  /** The reader's day, as YYYY-MM-DD. Ours when it isn't known. */
  today?: string;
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
  accent: '#FFD166',
  accentText: '#1A1408',
} as const;

// Datebook radii: rows and tiles, cards, chips and buttons.
const R = {
  md: '18px',
  lg: '24px',
  pill: '999px',
} as const;

// Figtree is the app's one family. Most mail clients won't fetch a web
// font and none of them ship Figtree, so it heads a system sans stack.
// No @font-face: Apple Mail would load it but Gmail and Outlook would not,
// so readers would see two different typefaces depending on their client.
// The ladder matches the app's: sentence case, no tracking above 0.
const FONT_STACK =
  "'Figtree', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

function capitalise(s: string): string {
  return s.length > 0 ? s[0]!.toUpperCase() + s.slice(1) : s;
}

/** "a", "a and b", "a, b and c". */
function joinAnd(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "Tuesday · March 2, 2027" */
function longDay(date: string): string {
  const at = new Date(`${date}T12:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) => at.toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
  return `${part({ weekday: 'long' })} · ${part({ month: 'long', day: 'numeric', year: 'numeric' })}`;
}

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

// ── List pieces ────────────────────────────────────────────────────────
// A section is one filled surface with its shows as rows, a rule between
// rows, and the date in a right-hand column: the datebook layout the app
// uses, built from tables so it holds in every mail client.

interface RowSpec {
  key: string;
  headliner: string;
  venueName: string;
  /** Gold chip under the date (on sale soon). Needs `when`. */
  chip?: string;
  /** Extra line under the venue, in ink (the seat). */
  extra?: string;
  /** Right-hand column: the date, then an optional quieter line. */
  when?: string;
  whenNote?: string;
  /** Where its name leads. */
  href?: string;
  /** Content under the row, inside its cell (the predicted setlist). */
  below?: React.ReactNode;
}

function ShowList({ title, rows }: { title: string; rows: ReadonlyArray<RowSpec> }) {
  return (
    <Section style={styles.section}>
      <Heading as="h2" style={styles.sectionTitle}>
        {title}
      </Heading>
      <table
        role="presentation"
        width="100%"
        cellPadding={0}
        cellSpacing={0}
        style={styles.listTable}
      >
        <tbody>
          <tr>
            <td style={styles.list}>
              {rows.map((r, i) => (
                <table
                  key={r.key}
                  role="presentation"
                  width="100%"
                  cellPadding={0}
                  cellSpacing={0}
                >
                  <tbody>
                    <tr>
                      <td style={i === 0 ? styles.rowMain : styles.rowMainRuled}>
                        <Text style={styles.rowHead}>
                          {r.href ? <Link href={r.href} style={styles.rowLink}>{r.headliner}</Link> : r.headliner}
                        </Text>
                        <Text style={styles.rowMeta}>{r.venueName}</Text>
                        {r.extra ? <Text style={styles.rowExtra}>{r.extra}</Text> : null}
                        {r.below}
                      </td>
                      {r.when ? (
                        <td
                          align="right"
                          valign="top"
                          style={i === 0 ? styles.rowWhen : styles.rowWhenRuled}
                        >
                          <Text style={styles.when}>{r.when}</Text>
                          {r.whenNote ? <Text style={styles.whenNote}>{r.whenNote}</Text> : null}
                          {r.chip ? (
                            <Text style={styles.chipLine}>
                              <span style={styles.chip}>{r.chip}</span>
                            </Text>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  </tbody>
                </table>
              ))}
            </td>
          </tr>
        </tbody>
      </table>
    </Section>
  );
}

// Phase 11 §15o — predicted setlist under each "Tonight" row. The summary
// always shows; the titles depend on the user's setlistSpoilers preference,
// resolved upstream in the digest job.
function PredictedSetlist({
  tile,
  appUrl,
}: {
  tile: PredictedSetlistTilePayload;
  appUrl: string;
}) {
  return (
    <>
      <Text style={styles.setlistSummary}>{tile.summary}</Text>
      {tile.blurred ? (
        <Text style={styles.setlistMuted}>
          Titles hidden to avoid spoilers.{' '}
          <Link href={`${appUrl}/preferences`} style={styles.link}>
            Change this in settings
          </Link>
          .
        </Text>
      ) : tile.topTitles.length > 0 ? (
        <Text style={styles.setlistTitles}>{tile.topTitles.join(', ')}</Text>
      ) : null}
    </>
  );
}

/** One piece of news: what it is, when, and a button to it. */
function NoticeBlock({ notice, appUrl, lead }: { notice: DigestNotice; appUrl: string; lead: boolean }) {
  return (
    <Section style={lead ? styles.leadNotice : styles.section}>
      <Heading as={lead ? 'h1' : 'h2'} style={lead ? styles.noticeHeadline : styles.noticeTitle}>
        {notice.headline}
      </Heading>
      <Text style={styles.noticeText}>{notice.text}</Text>
      <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={styles.noticeLines}>
        <tbody>
          {notice.lines.map((line, i) => (
            <tr key={line.label}>
              <td style={i === 0 ? styles.lineLabel : styles.lineLabelRuled}>{line.label}</td>
              <td align="right" style={i === 0 ? styles.lineValue : styles.lineValueRuled}>{line.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Button href={`${appUrl}/notices/${notice.id}`} style={styles.wideCta}>
        {notice.action}
      </Button>
    </Section>
  );
}

// ── Email ──────────────────────────────────────────────────────────────

export function DailyDigest({
  displayName,
  todayShows,
  upcomingShows,
  newAnnouncements,
  notices,
  moreNotices,
  today,
  preamble,
  appUrl,
  noRegionNudge,
  unsubscribeUrl,
  physicalAddress,
}: DailyDigestProps) {
  const todayCount = todayShows.length;
  const upcomingCount = upcomingShows.length;
  const announcementCount = newAnnouncements.length;
  const [news, ...moreNews] = notices ?? [];
  // A show tonight comes before any news.
  const newsLeads = news !== undefined && todayCount === 0;

  const previewText =
    todayCount > 0
      ? `Tonight: ${todayShows.map((s) => s.headliner).join(', ')}`
      : news
        ? news.title
      : announcementCount > 0
        ? `${announcementCount} new show${announcementCount === 1 ? '' : 's'} for you`
        : `${upcomingCount} upcoming show${upcomingCount === 1 ? '' : 's'} this week`;

  const byVenue = newAnnouncements.filter((a) => a.reason === 'venue');
  const byArtist = newAnnouncements.filter((a) => a.reason === 'artist');
  const byRegion = newAnnouncements.filter((a) => a.reason === 'region');
  const onSaleSoon = newAnnouncements.filter((a) => a.onSaleSoon);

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

  // One plain sentence of counts, in place of a dotted strip.
  const countBits = [
    todayCount > 0 ? `${todayCount} tonight` : null,
    upcomingCount > 0 ? `${upcomingCount} this week` : null,
    announcementCount > 0 ? `${announcementCount} new for you` : null,
  ].filter((b): b is string => b !== null);

  const announcementRows = (
    list: DailyDigestProps['newAnnouncements'],
    prefix: string,
    chipAll = false,
  ): RowSpec[] =>
    list.map((a, i) => {
      // "Sep 12 – Sep 14 (3 dates)": the count moves to the quieter line so
      // the narrow date column stays two lines at most.
      const run = /^(.*\S)\s*\((\d+ dates)\)$/.exec(a.whenLabel);
      return {
        key: `${prefix}-${i}`,
        headliner: a.headliner,
        venueName: a.venueName,
        chip: chipAll || a.onSaleSoon ? 'On sale soon' : undefined,
        when: run ? run[1] : a.whenLabel,
        whenNote: run ? run[2] : undefined,
      };
    });

  return (
    <Html>
      <Head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
      </Head>
      <Preview>{previewText}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.hero}>
            {notices ? (
              <>
                <Img src={`${appUrl}/email-logo.png`} alt="Showbook" width={156} height={28} style={styles.logo} />
                <Text style={styles.date}>{today ? longDay(today) : todayDateLabel()}</Text>
              </>
            ) : (
              <Text style={styles.masthead}>
                <span style={styles.wordmark}>Showbook</span>
                <br />
                {todayDateLabel()}
              </Text>
            )}
            {newsLeads ? null : <>
            <Heading as="h1" style={styles.headline}>
              {headline}
            </Heading>
            {preamble ? (
              <>
                {splitPreamble(preamble).map((para, i) => (
                  <Text key={`preamble-${i}`} style={styles.preamble}>
                    {para}
                  </Text>
                ))}
                {countBits.length > 0 ? (
                  <Text style={styles.counts}>{`${capitalise(joinAnd(countBits))}.`}</Text>
                ) : null}
              </>
            ) : (
              // One sentence: the greeting carries the counts.
              <Text style={styles.greet}>
                {countBits.length > 0
                  ? `Hi ${displayName}, here's what's on: ${joinAnd(countBits)}.`
                  : `Hi ${displayName}, here's what's on.`}
              </Text>
            )}
            </>}
          </Section>

          {newsLeads ? <NoticeBlock notice={news} appUrl={appUrl} lead /> : null}

          {todayCount > 0 ? (
            <ShowList
              title="Tonight"
              rows={todayShows.map((s, i) => ({
                key: `today-${i}`,
                headliner: s.headliner,
                venueName: s.venueName,
                extra: s.seat ? `Seat ${s.seat}` : undefined,
                below: s.predictedSetlistTile ? (
                  <PredictedSetlist tile={s.predictedSetlistTile} appUrl={appUrl} />
                ) : undefined,
              }))}
            />
          ) : null}

          {news && !newsLeads ? <NoticeBlock notice={news} appUrl={appUrl} lead={false} /> : null}

          {moreNews.length > 0 ? (
            <ShowList
              title="More from artists and venues you follow"
              rows={moreNews.map((notice) => ({
                key: notice.id,
                headliner: notice.title,
                venueName: notice.where,
                href: `${appUrl}/notices/${notice.id}`,
              }))}
            />
          ) : null}

          {moreNotices ? (
            <Section style={styles.section}>
              <Link href={`${appUrl}/discover?tab=new`} style={styles.link}>See all that is new</Link>
            </Section>
          ) : null}

          {upcomingCount > 0 ? (
            <ShowList
              title="Coming up this week"
              rows={upcomingShows.map((s, i) => ({
                key: `upcoming-${i}`,
                headliner: s.headliner,
                venueName: s.venueName,
                when: s.dateLabel,
                whenNote: `in ${s.daysUntil} day${s.daysUntil === 1 ? '' : 's'}`,
              }))}
            />
          ) : null}

          {byVenue.length > 0 ? (
            <ShowList title="At venues you follow" rows={announcementRows(byVenue, 'venue')} />
          ) : null}

          {byArtist.length > 0 ? (
            <ShowList title="By artists you follow" rows={announcementRows(byArtist, 'artist')} />
          ) : null}

          {byRegion.length > 0 ? (
            <ShowList title="Near you" rows={announcementRows(byRegion, 'region')} />
          ) : null}

          {onSaleSoon.length > 0 &&
          byVenue.length === 0 &&
          byArtist.length === 0 &&
          byRegion.length === 0 ? (
            <ShowList
              title="On sale this week"
              rows={announcementRows(onSaleSoon, 'onsale', true)}
            />
          ) : null}

          {notices ? (
            <Section style={styles.ctaWrap}>
              {news ? null : (
                <Button href={`${appUrl}/discover?tab=digest`} style={styles.wideCta}>
                  Open Showbook
                </Button>
              )}
              <Text style={styles.manage}>
                <Link href={`${appUrl}/preferences/alerts`} style={styles.manageLink}>
                  Manage email preferences
                </Link>
              </Text>
            </Section>
          ) : (
            <Section style={styles.ctaWrap}>
              <Button href={`${appUrl}/discover?tab=digest`} style={styles.cta}>
                Open Showbook
              </Button>
            </Section>
          )}

          <Section style={styles.footer}>
            {noRegionNudge ? (
              <Text style={styles.footerText}>
                This digest covers shows everywhere.{' '}
                <Link href={`${appUrl}/discover?following=regions`} style={styles.link}>
                  Set a region
                </Link>{' '}
                to focus it near you.
              </Text>
            ) : null}
            <Text style={styles.footerText}>
              You get this because email notifications are on for your Showbook account.{' '}
              {notices ? null : (
                <Link href={`${appUrl}/preferences`} style={styles.link}>
                  Manage notifications
                </Link>
              )}
              {unsubscribeUrl ? (
                <>
                  {notices ? null : ' or '}
                  <Link href={unsubscribeUrl} style={styles.link}>
                    {notices ? 'Unsubscribe in one click' : 'unsubscribe in one click'}
                  </Link>
                </>
              ) : null}
              .
            </Text>
            {physicalAddress ? (
              <Text style={styles.address}>{physicalAddress}</Text>
            ) : null}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const row = {
  padding: '14px 0 14px 20px',
} as const;
const rowWhen = {
  width: '120px',
  padding: '14px 20px 14px 12px',
} as const;
const line = {
  padding: '14px 0',
  fontSize: '14px',
  lineHeight: '20px',
  color: C.muted,
} as const;
const lineValue = { ...line, color: C.ink, fontWeight: 600, whiteSpace: 'nowrap' as const } as const;
const ruled = { borderTop: `1px solid ${C.rule}` } as const;

const styles = {
  body: {
    backgroundColor: C.surface,
    fontFamily: FONT_STACK,
    color: C.ink,
    margin: 0,
    padding: '32px 12px',
  },
  container: {
    backgroundColor: C.bg,
    maxWidth: '600px',
    margin: '0 auto',
    borderRadius: R.lg,
  },
  hero: {
    padding: '32px 28px 4px',
  },
  logo: {
    display: 'block',
  },
  date: {
    fontSize: '12px',
    lineHeight: '18px',
    fontWeight: 600,
    letterSpacing: '0.12em',
    textTransform: 'uppercase' as const,
    color: C.muted,
    margin: '36px 0 0',
  },
  leadNotice: {
    padding: '4px 28px 0',
  },
  noticeHeadline: {
    fontSize: '22px',
    lineHeight: '28px',
    fontWeight: 700,
    color: C.ink,
    margin: '4px 0 0',
  },
  noticeTitle: {
    fontSize: '18px',
    lineHeight: '24px',
    fontWeight: 700,
    color: C.ink,
    margin: 0,
  },
  noticeText: {
    fontSize: '16px',
    lineHeight: '24px',
    color: C.muted,
    margin: '10px 0 0',
  },
  noticeLines: {
    margin: '12px 0 20px',
  },
  lineLabel: line,
  lineLabelRuled: { ...line, ...ruled },
  lineValue,
  lineValueRuled: { ...lineValue, ...ruled },
  wideCta: {
    display: 'block',
    padding: '14px 22px',
    fontSize: '16px',
    fontWeight: 600,
    textAlign: 'center' as const,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: R.md,
    textDecoration: 'none',
  },
  manage: {
    fontSize: '14px',
    lineHeight: '20px',
    textAlign: 'center' as const,
    margin: '16px 0 0',
  },
  manageLink: {
    color: '#7A5200',
    fontWeight: 600,
    textDecoration: 'none',
  },
  rowLink: {
    color: C.ink,
    textDecoration: 'none',
  },
  masthead: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: 0,
  },
  wordmark: {
    color: C.ink,
    fontWeight: 600,
  },
  headline: {
    fontSize: '28px',
    lineHeight: '34px',
    fontWeight: 700,
    letterSpacing: '-0.01em',
    color: C.ink,
    margin: '24px 0 0',
  },
  greet: {
    fontSize: '16px',
    lineHeight: '24px',
    color: C.muted,
    margin: '12px 0 0',
  },
  preamble: {
    fontSize: '16px',
    lineHeight: '24px',
    color: C.ink,
    margin: '14px 0 0',
  },
  counts: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '14px 0 0',
  },
  section: {
    padding: '24px 28px 0',
  },
  sectionTitle: {
    fontSize: '14px',
    lineHeight: '20px',
    fontWeight: 600,
    color: C.muted,
    margin: '0 0 10px',
  },
  listTable: {
    borderCollapse: 'separate' as const,
  },
  list: {
    backgroundColor: C.surface,
    borderRadius: R.md,
    padding: '2px 0',
  },
  rowMain: row,
  rowMainRuled: { ...row, ...ruled },
  rowWhen,
  rowWhenRuled: { ...rowWhen, ...ruled },
  rowHead: {
    fontSize: '16px',
    lineHeight: '22px',
    fontWeight: 600,
    color: C.ink,
    margin: 0,
  },
  rowMeta: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '2px 0 0',
  },
  rowExtra: {
    fontSize: '14px',
    lineHeight: '20px',
    fontWeight: 600,
    color: C.ink,
    margin: '4px 0 0',
  },
  when: {
    fontSize: '14px',
    lineHeight: '22px',
    fontWeight: 600,
    color: C.ink,
    margin: 0,
  },
  whenNote: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '2px 0 0',
  },
  chip: {
    display: 'inline-block',
    padding: '1px 8px',
    fontSize: '12px',
    lineHeight: '18px',
    fontWeight: 600,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: R.pill,
    whiteSpace: 'nowrap' as const,
  },
  chipLine: {
    margin: '6px 0 0',
    lineHeight: '20px',
  },
  setlistSummary: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '10px 0 0',
  },
  setlistTitles: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.ink,
    margin: '2px 0 0',
  },
  setlistMuted: {
    fontSize: '14px',
    lineHeight: '20px',
    color: C.muted,
    margin: '2px 0 0',
  },
  link: {
    color: C.ink,
    textDecoration: 'underline',
  },
  ctaWrap: {
    padding: '28px 28px 8px',
  },
  cta: {
    padding: '12px 22px',
    fontSize: '14px',
    fontWeight: 600,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: R.pill,
    textDecoration: 'none',
  },
  footer: {
    padding: '16px 28px 32px',
  },
  footerText: {
    fontSize: '12px',
    lineHeight: '18px',
    color: C.muted,
    margin: '0 0 8px',
  },
  address: {
    fontSize: '12px',
    lineHeight: '18px',
    color: C.muted,
    margin: '8px 0 0',
  },
} as const;

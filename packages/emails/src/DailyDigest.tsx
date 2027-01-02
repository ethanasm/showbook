// `React` must stay in scope: tsx's runtime transpiler still emits the
// classic JSX transform for this file (it ignores `jsx: "react-jsx"` in
// the package tsconfig), so JSX expressions compile to `React.createElement`
// calls that would throw `React is not defined` at render time without
// this import. The synthetic export below anchors the symbol so
// `noUnusedLocals` doesn't strip it — exports are exempt from the check
// and this alias is not re-exported from `src/index.ts`.
import * as React from 'react';
export type _JsxAnchor = React.CSSProperties;
import { Body, Button, Container, Head, Heading, Html, Img, Link, Preview, Section, Text } from '@react-email/components';

/** The likely setlist of a show tonight, made by the digest job's `renderPredictedSetlistTile`. */
export interface PredictedSetlistTilePayload {
  /** "{N} song setlist predicted ({P}%)" */
  summary: string;
  /** Empty when `blurred`. */
  topTitles: ReadonlyArray<string>;
  /** They hide spoilers: say that there is one, without the titles. */
  blurred: boolean;
}

/** One act, as the story on top or as a row under it. */
export interface DigestStory {
  key: string;
  /** Why it is here, over the title. */
  kicker: string;
  title: string;
  text: string | null;
  lines: ReadonlyArray<{ label: string; value: string; href?: string }>;
  action: string;
  /** Paths, as are all of its links. */
  href: string;
  /** A picture any mail app can load without signing in. */
  image: string | null;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival' | 'film' | 'unknown';
  /** Its first day, as YYYY-MM-DD. */
  date: string;
  name: string;
  where: string;
  /** How its tickets stand. */
  note: string | null;
}

export interface DailyDigestProps {
  todayShows: ReadonlyArray<{
    headliner: string;
    venueName: string;
    seat: string | null;
    predictedSetlistTile?: PredictedSetlistTilePayload | null;
  }>;
  upcomingShows: ReadonlyArray<{
    headliner: string;
    venueName: string;
    date: string;
    daysUntil: number;
  }>;
  /** Shows they watch whose tickets open before the next email. */
  opening: ReadonlyArray<DigestStory>;
  /** News about who they follow, the one to lead with first. */
  followed: ReadonlyArray<DigestStory>;
  /** There is more of it than these. */
  moreFollowed?: boolean;
  /** Just announced near them, the best first. */
  near: ReadonlyArray<DigestStory>;
  /** All that is new in Discover, by area. */
  areas: ReadonlyArray<{ name: string; count: number; href: string }>;
  /** The reader's day, as YYYY-MM-DD. */
  today: string;
  appUrl: string;
  /** They have no area yet. */
  noRegionNudge?: boolean;
  /** One click and it's off. The same link is in the List-Unsubscribe header. */
  unsubscribeUrl?: string;
  /** Required by CAN-SPAM. */
  physicalAddress?: string;
}

/** What leads when there is no show tonight. */
export function leadStory({ opening, followed, near }: Pick<DailyDigestProps, 'opening' | 'followed' | 'near'>): DigestStory | null {
  return opening[0] ?? followed[0] ?? near[0] ?? null;
}

// Datebook light tokens (docs/specs/design-system.md). Email has no dark theme.
const C = {
  bg: '#FFFFFF',
  surface: '#F6F7F9',
  ink: '#14151A',
  muted: '#5E6370',
  rule: '#E6E8EC',
  accent: '#FFD166',
  accentText: '#1A1408',
  gold: '#7A5200',
} as const;

const TINT = {
  concert: { backgroundColor: '#E3EEFF', color: '#1D4FA8' },
  comedy: { backgroundColor: '#EFE4FC', color: '#6527A8' },
  theatre: { backgroundColor: '#FFE5E6', color: '#A61F2A' },
  festival: { backgroundColor: '#DDF4EF', color: '#17695D' },
  other: { backgroundColor: C.surface, color: C.ink },
} as const;
const tintOf = (kind: DigestStory['kind']) => (kind in TINT ? TINT[kind as keyof typeof TINT] : TINT.other);

// Figtree is the app's one family. Few mail apps would load it, so a reader
// gets their own system's typeface.
const FONT_STACK =
  "'Figtree', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

const part = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });

/** "a", "a and b", "a, b and c". */
function joinAnd(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// Built from tables, which hold in every mail app.
function Table({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={style}>
      <tbody>{children}</tbody>
    </table>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Section style={styles.part}>
      <Heading as="h2" style={styles.partTitle}>{title}</Heading>
      {children}
    </Section>
  );
}

/** A date, what it is, and where. */
function Row({ date, kind, name, where, note, href, first }: {
  date: string; kind: DigestStory['kind']; name: string; where: string; note?: string | null; href?: string; first: boolean;
}) {
  const cell = first ? styles.rowCell : styles.rowCellRuled;
  return (
    <Table>
      <tr>
        <td width={56} valign="top" style={cell}>
          <div style={{ ...styles.tile, ...tintOf(kind) }}>
            <div style={styles.tileMonth}>{part(date, { month: 'short' })}</div>
            <div style={styles.tileDay}>{part(date, { day: 'numeric' })}</div>
          </div>
        </td>
        <td valign="middle" style={{ ...cell, paddingLeft: '14px' }}>
          <Text style={styles.rowName}>{href ? <Link href={href} style={styles.rowLink}>{name}</Link> : name}</Text>
          <Text style={styles.rowWhere}>{where}</Text>
          {note ? <Text style={styles.rowNote}>{note}</Text> : null}
        </td>
      </tr>
    </Table>
  );
}

function Stories({ title, stories, appUrl, children }: { title: string; stories: ReadonlyArray<DigestStory>; appUrl: string; children?: React.ReactNode }) {
  if (stories.length === 0) return null;
  return (
    <Part title={title}>
      {stories.map((story, i) => (
        <Row key={story.key} {...pick(story)} href={`${appUrl}${story.href}`} first={i === 0} />
      ))}
      {children}
    </Part>
  );
}
const pick = ({ date, kind, name, where, note }: DigestStory) => ({ date, kind, name, where, note });

/** The story on top: its picture, the news and a button to it. */
function Lead({ story, appUrl }: { story: DigestStory; appUrl: string }) {
  const href = `${appUrl}${story.href}`;
  return (
    <>
      {story.image ? (
        <Link href={href}>
          <Img src={story.image} alt={story.name} width="600" style={styles.picture} />
        </Link>
      ) : null}
      <Section style={story.image ? styles.lead : styles.leadPlain}>
        <Text style={styles.kicker}>{story.kicker}</Text>
        <Heading as="h1" style={styles.headline}>{story.title}</Heading>
        {story.text ? <Text style={styles.leadText}>{story.text}</Text> : null}
      </Section>
      <Section style={styles.leadRest}>
        <Table style={styles.lines}>
          {story.lines.map((line, i) => (
            <tr key={`${line.label}-${i}`}>
              <td style={i === 0 ? styles.line : styles.lineRuled}>
                {line.href ? <Link href={`${appUrl}${line.href}`} style={styles.lineLink}>{line.label}</Link> : line.label}
              </td>
              <td align="right" style={i === 0 ? styles.value : styles.valueRuled}>{line.value}</td>
            </tr>
          ))}
        </Table>
        <Button href={href} style={styles.button}>{story.action}</Button>
      </Section>
    </>
  );
}

/** Their ticket for tonight. */
function Tonight({ show, appUrl, first }: { show: DailyDigestProps['todayShows'][number]; appUrl: string; first: boolean }) {
  const tile = show.predictedSetlistTile;
  return (
    <Section style={styles.leadRest}>
      <Table style={styles.ticket}>
        <tr>
          <td style={styles.ticketCell}>
            <Text style={styles.ticketWhen}>Tonight</Text>
            <Heading as={first ? 'h1' : 'h2'} style={styles.ticketName}>{show.headliner}</Heading>
            <Text style={styles.ticketWhere}>{show.venueName}</Text>
            {show.seat ? <Text style={styles.ticketSeat}>{`Seat ${show.seat}`}</Text> : null}
          </td>
        </tr>
      </Table>
      {tile ? (
        <>
          <Text style={styles.setlistSummary}>{tile.summary}</Text>
          {tile.blurred ? (
            <Text style={styles.setlistMuted}>
              Titles hidden to avoid spoilers.{' '}
              <Link href={`${appUrl}/preferences`} style={styles.link}>Change this in settings</Link>.
            </Text>
          ) : tile.topTitles.length > 0 ? (
            <Text style={styles.setlistTitles}>{tile.topTitles.join(', ')}</Text>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}

export function DailyDigest(props: DailyDigestProps) {
  const { todayShows, upcomingShows, opening, followed, moreFollowed, near, areas, today, appUrl, noRegionNudge, unsubscribeUrl, physicalAddress } = props;
  const tonight = todayShows.length > 0;
  const lead = tonight ? null : leadStory(props);
  const rest = (stories: ReadonlyArray<DigestStory>) => stories.filter((story) => story !== lead);
  const others = [...opening, ...followed, ...near].filter((story) => story !== lead).map((story) => story.name);

  // After the subject in the inbox, so it says what the subject didn't.
  const preview = others.length > 0
    ? `${tonight ? 'New' : 'Also'}: ${joinAnd(others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} more`] : others)}`
    : tonight
      ? todayShows.map((show) => show.venueName).join(', ')
      : lead
        ? lead.where
        : upcomingShows.map((show) => show.headliner).join(', ');

  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.header}>
            <Table>
              <tr>
                <td><Img src={`${appUrl}/email-logo.png`} alt="Showbook" width={134} height={24} style={styles.logo} /></td>
                <td align="right" style={styles.date}>{part(today, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
              </tr>
            </Table>
          </Section>

          {todayShows.map((show, i) => <Tonight key={`tonight-${i}`} show={show} appUrl={appUrl} first={i === 0} />)}
          {lead ? <Lead story={lead} appUrl={appUrl} /> : null}
          {!tonight && !lead ? (
            <Section style={styles.leadRest}>
              <Heading as="h1" style={styles.headline}>
                {`${upcomingShows.length} ${upcomingShows.length === 1 ? 'show' : 'shows'} this week`}
              </Heading>
            </Section>
          ) : null}

          <Stories title="Tickets opening next" stories={rest(opening)} appUrl={appUrl} />
          <Stories title={lead && followed[0] === lead ? 'Also from who you follow' : 'From who you follow'} stories={rest(followed)} appUrl={appUrl}>
            {moreFollowed ? (
              <Text style={styles.more}><Link href={`${appUrl}/discover?tab=new`} style={styles.link}>See all that is new</Link></Text>
            ) : null}
          </Stories>

          {upcomingShows.length > 0 ? (
            <Part title="Your shows this week">
              {upcomingShows.map((show, i) => (
                <Table key={`upcoming-${i}`}>
                  <tr>
                    <td style={i === 0 ? styles.line : styles.lineRuled}>
                      <strong style={styles.strong}>{show.headliner}</strong>
                      <br />
                      {show.venueName}
                    </td>
                    <td align="right" valign="top" style={i === 0 ? styles.value : styles.valueRuled}>
                      {show.daysUntil === 1 ? 'Tomorrow' : part(show.date, { weekday: 'short', month: 'short', day: 'numeric' })}
                    </td>
                  </tr>
                </Table>
              ))}
            </Part>
          ) : null}

          <Stories title={lead && near[0] === lead ? 'Also just announced' : 'Just announced near you'} stories={rest(near)} appUrl={appUrl} />

          {areas.length > 0 ? (
            <Part title="All new in Discover">
              <Table>
                {areas.map((area, i) => (
                  <tr key={area.href}>
                    <td style={i === 0 ? styles.line : styles.lineRuled}>
                      <Link href={`${appUrl}${area.href}`} style={styles.areaLink}>{area.name}</Link>
                    </td>
                    <td align="right" style={i === 0 ? styles.count : styles.countRuled}>{`${area.count} ${area.count === 1 ? 'show' : 'shows'}`}</td>
                  </tr>
                ))}
              </Table>
            </Part>
          ) : null}

          <Section style={styles.footer}>
            {noRegionNudge ? (
              <Text style={styles.footerText}>
                <Link href={`${appUrl}/discover?following=regions`} style={styles.link}>Add your area</Link> to hear about new shows near you.
              </Text>
            ) : null}
            <Text style={styles.footerText}>
              <Link href={`${appUrl}/preferences/alerts`} style={styles.link}>Email settings</Link>
              {unsubscribeUrl ? <>{' '}&nbsp; <Link href={unsubscribeUrl} style={styles.link}>Unsubscribe</Link></> : null}
            </Text>
            <Text style={styles.footerText}>You get this because the daily email is on for your Showbook account.</Text>
            {physicalAddress ? <Text style={styles.footerText}>{physicalAddress}</Text> : null}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const ruled = { borderTop: `1px solid ${C.rule}` } as const;
const text = (size: number, line: number, color: string = C.ink, weight = 400, top = 0) =>
  ({ fontSize: `${size}px`, lineHeight: `${line}px`, color, fontWeight: weight, margin: `${top}px 0 0` }) as const;
const rowCell = { padding: '13px 0' } as const;
const line = { padding: '13px 12px 13px 0', fontSize: '16px', lineHeight: '22px', color: C.muted } as const;
const value = { padding: '13px 0', fontSize: '16px', lineHeight: '22px', color: C.ink, fontWeight: 700 } as const;
const count = { ...value, color: C.muted, fontWeight: 400 } as const;

const styles = {
  body: { backgroundColor: C.surface, fontFamily: FONT_STACK, color: C.ink, margin: 0, padding: '24px 0' },
  container: { backgroundColor: C.bg, maxWidth: '600px', margin: '0 auto' },
  header: { padding: '20px 24px' },
  logo: { display: 'block' },
  date: { fontSize: '13px', lineHeight: '18px', color: C.muted },
  picture: { display: 'block', width: '100%', height: 'auto' },
  lead: { padding: '22px 24px 0' },
  // Without a picture the news itself is the picture.
  leadPlain: { padding: '30px 24px 28px', backgroundColor: C.accent },
  kicker: text(14, 20, C.gold, 700),
  headline: { ...text(34, 38, C.ink, 800, 6), letterSpacing: '-0.02em' },
  leadText: text(17, 25, C.ink, 400, 10),
  leadRest: { padding: '8px 24px 0' },
  lines: { marginBottom: '12px' },
  line,
  lineRuled: { ...line, ...ruled },
  lineLink: { color: C.muted, textDecoration: 'underline' },
  value,
  valueRuled: { ...value, ...ruled },
  count,
  countRuled: { ...count, ...ruled },
  strong: { color: C.ink, fontWeight: 700 },
  areaLink: { color: C.ink, fontWeight: 600, textDecoration: 'underline' },
  button: {
    display: 'block',
    padding: '15px 20px',
    fontSize: '16px',
    lineHeight: '20px',
    fontWeight: 700,
    textAlign: 'center' as const,
    color: C.accentText,
    backgroundColor: C.accent,
    borderRadius: '999px',
    textDecoration: 'none',
  },
  part: { padding: '32px 24px 0' },
  partTitle: { ...text(20, 26, C.ink, 800), letterSpacing: '-0.01em', marginBottom: '6px' },
  rowCell,
  rowCellRuled: { ...rowCell, ...ruled },
  tile: { width: '56px', height: '47px', paddingTop: '9px', borderRadius: '14px', textAlign: 'center' as const },
  tileMonth: { fontSize: '12px', lineHeight: '14px', fontWeight: 600 },
  tileDay: { fontSize: '21px', lineHeight: '24px', fontWeight: 800 },
  rowName: text(17, 22, C.ink, 700),
  rowLink: { color: C.ink, textDecoration: 'none' },
  rowWhere: text(14, 20, C.muted, 400, 2),
  rowNote: text(14, 20, C.gold, 700, 2),
  more: text(14, 20, C.ink, 400, 8),
  ticket: { backgroundColor: C.accent, borderRadius: '24px' },
  ticketCell: { padding: '22px' },
  ticketWhen: text(15, 20, C.accentText, 700),
  ticketName: { ...text(38, 40, C.accentText, 800, 8), letterSpacing: '-0.03em' },
  ticketWhere: text(18, 24, C.accentText, 600, 8),
  ticketSeat: text(18, 24, C.accentText, 400, 2),
  setlistSummary: text(14, 20, C.muted, 400, 14),
  setlistTitles: text(14, 20, C.ink, 400, 2),
  setlistMuted: text(14, 20, C.muted, 400, 2),
  link: { color: C.ink, textDecoration: 'underline' },
  footer: { padding: '36px 24px 32px' },
  footerText: { ...text(12, 18, C.muted), marginBottom: '8px' },
} as const;

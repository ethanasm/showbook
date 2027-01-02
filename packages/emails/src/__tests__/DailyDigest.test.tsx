import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderDailyDigest } from '../render';
import type { DailyDigestProps } from '../DailyDigest';

const APP = 'https://showbook.example';

const fullProps: DailyDigestProps = {
  displayName: 'Ethan',
  todayShows: [
    { headliner: 'Phoebe Bridgers', venueName: 'Greek Theater', seat: 'GA' },
  ],
  upcomingShows: [
    {
      headliner: 'Hamilton',
      venueName: 'Richard Rodgers Theatre',
      dateLabel: 'Sat Sep 1',
      daysUntil: 14,
    },
  ],
  newAnnouncements: [
    {
      headliner: 'Olivia Rodrigo',
      venueName: 'Madison Square Garden',
      whenLabel: 'Sun Aug 16',
      reason: 'artist',
      onSaleSoon: true,
    },
    {
      headliner: 'Some Local Band',
      venueName: 'The Independent',
      whenLabel: 'Fri Sep 5',
      reason: 'venue',
      onSaleSoon: false,
    },
  ],
  appUrl: APP,
};

describe('renderDailyDigest', () => {
  it('renders all sections with sample data', async () => {
    const html = await renderDailyDigest(fullProps);
    assert.match(html, /Ethan/);
    assert.match(html, /Phoebe Bridgers/);
    assert.match(html, /Greek Theater/);
    assert.match(html, /Hamilton/);
    assert.match(html, /Richard Rodgers Theatre/);
    assert.match(html, /Olivia Rodrigo/);
    assert.match(html, /Madison Square Garden/);
    assert.match(html, /Some Local Band/);
    assert.match(html, /The Independent/);
  });

  it('leads with the news once the alerts are on', async () => {
    const notice = {
      id: 'n1', title: 'North Coast added Saturday', where: 'Apr 10 · 8 PM PT · The Independent', action: 'See Saturday',
      headline: 'North Coast added a night', text: 'You follow the artist.', lines: [{ label: 'Member presale', value: 'Mar 3 · 10 AM PT' }],
    };
    const html = await renderDailyDigest({
      ...fullProps, todayShows: [], today: '2027-03-02', unsubscribeUrl: `${APP}/u`, moreNotices: true,
      notices: [notice, { ...notice, id: 'n2', title: 'Rent runs longer' }],
    });
    assert.match(html, /March 2/);
    assert.match(html, /North Coast added a night/);
    assert.match(html, /Member presale/);
    assert.ok(html.includes(`href="${APP}/notices/n1"`) && html.includes('See Saturday'));
    assert.ok(html.includes(`href="${APP}/notices/n2"`) && html.includes('Rent runs longer'));
    assert.ok(html.includes(`href="${APP}/discover?tab=new"`));
    assert.match(html, /Unsubscribe in one click/);
  });

  it('outputs a complete HTML document', async () => {
    const html = await renderDailyDigest(fullProps);
    assert.match(html, /<html[^>]*>/i);
    assert.match(html, /<\/html>/i);
    assert.match(html, /<body[^>]*>/i);
  });

  it('handles empty digest with friendly fallback', async () => {
    const html = await renderDailyDigest({
      displayName: 'Ethan',
      todayShows: [],
      upcomingShows: [],
      newAnnouncements: [],
      appUrl: APP,
    });
    // Should still render a complete document; no crashing on empty arrays.
    assert.match(html, /<html/i);
    assert.match(html, /Ethan/);
  });

  it('marks on-sale announcements distinctly', async () => {
    const html = await renderDailyDigest({
      ...fullProps,
      newAnnouncements: [
        {
          headliner: 'On Sale Soon Artist',
          venueName: 'Venue X',
          whenLabel: 'Aug 1',
          reason: 'artist',
          onSaleSoon: true,
        },
      ],
    });
    assert.match(html, /On Sale Soon Artist/);
  });

  it('shows seat label only when present', async () => {
    const html = await renderDailyDigest({
      ...fullProps,
      todayShows: [
        { headliner: 'No Seat Show', venueName: 'V', seat: null },
        { headliner: 'Seated Show', venueName: 'V', seat: 'Row B Seat 3' },
      ],
      upcomingShows: [],
      newAnnouncements: [],
    });
    assert.match(html, /No Seat Show/);
    assert.match(html, /Seated Show/);
    assert.match(html, /Row B Seat 3/);
  });

  it('uses appUrl in CTA links', async () => {
    const html = await renderDailyDigest(fullProps);
    // Escape every regex metacharacter, not just `.`, so the assertion stays
    // robust if APP gains a `+`, `?`, etc.
    const escaped = APP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(html, new RegExp(escaped));
  });

  it('renders preamble paragraphs when provided', async () => {
    const html = await renderDailyDigest({
      ...fullProps,
      preamble:
        'Tonight you trade the office for the Greek — Phoebe Bridgers, GA, lights down soon.\n\nLater this week Hamilton is waiting at the Richard Rodgers, and Olivia Rodrigo just popped up at MSG.',
    });
    assert.match(html, /trade the office for the Greek/);
    assert.match(html, /Hamilton is waiting/);
    // The static greeting should be replaced when a preamble is present.
    // (react-email encodes apostrophes as &#x27; in the rendered HTML.)
    assert.doesNotMatch(html, /here(?:'|&#x27;)s what(?:'|&#x27;)s on\./);
  });

  it('falls back to static greeting when preamble is null', async () => {
    const html = await renderDailyDigest({ ...fullProps, preamble: null });
    // The greeting carries the counts in one sentence.
    assert.match(html, /Hi Ethan, here&#x27;s what&#x27;s on: 1 tonight, 1 this week and 2 new for you\./);
  });

  it('renders the at-a-glance summary strip with counts', async () => {
    const html = await renderDailyDigest(fullProps);
    assert.match(html, /tonight/);
    assert.match(html, /this week/);
    assert.match(html, /new for you/);
  });

  it('renders a "Near you" section for region-reason announcements', async () => {
    const html = await renderDailyDigest({
      ...fullProps,
      todayShows: [],
      upcomingShows: [],
      newAnnouncements: [
        {
          headliner: 'Region Only Artist',
          venueName: 'Webster Hall',
          whenLabel: 'Jun 21',
          reason: 'region',
          onSaleSoon: false,
        },
      ],
    });
    assert.match(html, /Near you/);
    assert.match(html, /Region Only Artist/);
    assert.match(html, /Webster Hall/);
  });

  it('does not render the "Near you" section when no region matches are present', async () => {
    const html = await renderDailyDigest(fullProps);
    assert.doesNotMatch(html, /Near you/);
  });

  it('declares a light-only colour scheme with no dark-palette leftovers', async () => {
    const html = await renderDailyDigest(fullProps);
    assert.match(html, /<meta name="color-scheme" content="light only"/);
    assert.doesNotMatch(html, /#0C0C0C|rgba\(245,245,243/);
  });

  it('draws the CTA in the gold accent with its dark label', async () => {
    const html = await renderDailyDigest(fullProps);
    assert.match(html, /color:#1A1408;[^"]*background-color:#FFD166/);
  });

  it('uses no middle-dot meta strings and puts the date in its own column', async () => {
    const html = await renderDailyDigest({ ...fullProps, noRegionNudge: true, unsubscribeUrl: `${APP}/u` });
    assert.doesNotMatch(html, /·/);
    assert.match(html, /Sat Sep 1/);
    assert.match(html, /in 14 days/);
    assert.match(html, /Set a region/);
    assert.match(html, /unsubscribe in one click/);
  });

  it('hides setlist titles behind a preferences link when spoilers are off', async () => {
    const html = await renderDailyDigest({
      ...fullProps,
      todayShows: [
        {
          headliner: 'Blurred Band',
          venueName: 'Somewhere',
          seat: null,
          predictedSetlistTile: { summary: '20 song setlist predicted (70%)', topTitles: [], blurred: true },
        },
        {
          headliner: 'Open Band',
          venueName: 'Elsewhere',
          seat: null,
          predictedSetlistTile: { summary: '12 song setlist predicted (90%)', topTitles: ['One', 'Two'], blurred: false },
        },
      ],
    });
    assert.match(html, /Titles hidden to avoid spoilers/);
    assert.match(html, /Change this in settings/);
    assert.match(html, /One, Two/);
  });

  it('puts the on-sale chip and a run of dates in the date column', async () => {
    const html = await renderDailyDigest({
      ...fullProps,
      newAnnouncements: [
        {
          headliner: 'Residency Artist',
          venueName: 'Kings Theatre',
          whenLabel: 'Sep 12 – Sep 19 (8 dates)',
          reason: 'venue',
          onSaleSoon: true,
        },
      ],
    });
    assert.match(html, /On sale soon/);
    assert.match(html, />Sep 12 – Sep 19</);
    assert.match(html, />8 dates</);
  });
});

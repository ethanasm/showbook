import type { DailyDigestProps, DigestStory } from '../DailyDigest';

const story = (s: Partial<DigestStory> & Pick<DigestStory, 'name' | 'date' | 'where'>): DigestStory => ({
  key: s.name, kicker: 'Just announced near you', title: s.name, text: null, lines: [], action: 'See the show',
  href: '/discover', image: null, kind: 'concert', note: null, ...s,
});

const calvin = story({
  name: 'Calvin Harris', date: '2027-05-07', where: 'Oakland May 7 – 9, Los Angeles May 27 – 30', note: 'On sale now',
  kicker: 'You follow Calvin Harris', title: 'Calvin Harris in Oakland and Los Angeles', action: 'See the dates',
  lines: [
    { label: 'Oakland Arena, Oakland', value: 'May 7 – 9', href: '/notices/1' },
    { label: 'Kia Forum, Los Angeles', value: 'May 27 – 30', href: '/notices/2' },
    { label: 'Tickets', value: 'On sale now' },
  ],
});
const near = [
  story({
    name: 'Foo Fighters', date: '2027-08-22', where: 'Dodger Stadium, Los Angeles', note: 'General sale Fri, Jan 8, 10 AM PT',
    title: 'Foo Fighters at Dodger Stadium',
    lines: [{ label: 'Los Angeles', value: 'Aug 22' }, { label: 'General sale', value: 'Fri, Jan 8, 10 AM PT' }],
  }),
  story({ name: 'Osees', date: '2027-08-27', where: 'The Chapel, San Francisco', note: 'Artist presale tomorrow, 10 AM PT' }),
  story({ name: 'Come From Away', kind: 'theatre', date: '2027-02-19', where: 'Berkeley Playhouse, Berkeley, through Mar 21', note: 'On sale now' }),
];

/** Made-up mornings, for `pnpm email:preview` and `pnpm email:smoke`. */
export const SAMPLE_DAYS = {
  tonight: {
    todayShows: [{
      headliner: 'Hadestown', venueName: 'Walter Kerr Theatre', seat: 'Orch G 14',
      predictedSetlistTile: { summary: '24 song setlist predicted (92%)', topTitles: [], blurred: true },
    }],
    upcomingShows: [{ headliner: 'Caroline Polachek', venueName: 'Brooklyn Steel', date: '2027-01-05', daysUntil: 3 }],
    opening: [], followed: [calvin], near,
  },
  news: {
    todayShows: [], upcomingShows: [], opening: [], near,
    followed: [
      calvin,
      story({ name: 'Bright Eyes', date: '2027-01-11', where: 'Brooklyn Paramount, Brooklyn, through Jan 14' }),
      story({ name: 'Saint Levant', date: '2027-03-30', where: 'Brooklyn Paramount, Brooklyn, through Apr 1' }),
    ],
  },
  near: { todayShows: [], upcomingShows: [], opening: [], followed: [], near },
} satisfies Record<string, Pick<DailyDigestProps, 'todayShows' | 'upcomingShows' | 'opening' | 'followed' | 'near'>>;

export const sampleDigest = (day: keyof typeof SAMPLE_DAYS, appUrl: string): DailyDigestProps => ({
  ...SAMPLE_DAYS[day],
  areas: [
    { name: 'San Francisco', count: 31, href: '/discover?tab=new&region=1' },
    { name: 'Los Angeles', count: 14, href: '/discover?tab=new&region=2' },
  ],
  today: '2027-01-02',
  appUrl,
  unsubscribeUrl: `${appUrl}/api/unsubscribe?t=sample`,
  physicalAddress: '123 Example St, City, State 00000',
});

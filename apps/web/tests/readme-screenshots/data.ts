// Fixture data for the README screenshots: about eighteen months of one New
// Yorker's live shows, a few tickets ahead, the venues and artists they
// follow, and what is newly announced at them. Every photo is a Wikimedia
// Commons file listed in ./photos.json and credited in
// docs/screenshots/CREDITS.md. Dates are relative to the capture day so the
// screens always read as "now".

import photos from './photos.json';

export function fromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

// The URL stored on performers, venues and shows. Special:Redirect/file
// answers with one redirect to the original on upload.wikimedia.org, which
// the image proxy follows. (Special:FilePath?width=N now takes two hops,
// the second to thumb.wikimedia.org, and the proxy refuses it.)
export function commonsUrl(file: string): string {
  return `https://commons.wikimedia.org/wiki/Special:Redirect/file/${encodeURIComponent(file.replace(/ /g, '_'))}`;
}

// A resized copy, for downloading the crowd photos the spec uploads.
export function commonsThumbUrl(file: string, width: 500 | 960 | 1280): string {
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file.replace(/ /g, '_'))}?width=${width}`;
}

export const USER = { email: 'alex.rivera@showbook.dev', name: 'Alex Rivera' };

type VenueName = keyof typeof photos.venues;
type PerformerName = keyof typeof photos.performers;
type CoverName = keyof typeof photos.covers;

export const VENUES: Record<VenueName, { city: string; lat: number; lng: number }> = {
  'Radio City Music Hall': { city: 'New York', lat: 40.76, lng: -73.98 },
  'Madison Square Garden': { city: 'New York', lat: 40.7505, lng: -73.9934 },
  'Beacon Theatre': { city: 'New York', lat: 40.7805, lng: -73.9812 },
  'Webster Hall': { city: 'New York', lat: 40.7318, lng: -73.9891 },
  'Forest Hills Stadium': { city: 'Queens', lat: 40.7197, lng: -73.8474 },
  'Comedy Cellar': { city: 'New York', lat: 40.7302, lng: -74.0005 },
  'Walter Kerr Theatre': { city: 'New York', lat: 40.7598, lng: -73.9867 },
  'Lyceum Theatre': { city: 'New York', lat: 40.7574, lng: -73.9843 },
  'Gershwin Theatre': { city: 'New York', lat: 40.7625, lng: -73.9853 },
  'Richard Rodgers Theatre': { city: 'New York', lat: 40.7591, lng: -73.9866 },
  'Belasco Theatre': { city: 'New York', lat: 40.7568, lng: -73.9836 },
  'Irving Plaza': { city: 'New York', lat: 40.7349, lng: -73.9883 },
  'Brooklyn Paramount': { city: 'Brooklyn', lat: 40.6904, lng: -73.9832 },
  'Music Hall of Williamsburg': { city: 'Brooklyn', lat: 40.7192, lng: -73.9617 },
  'Flushing Meadows Corona Park': { city: 'Queens', lat: 40.7397, lng: -73.8408 },
  'Bowery Ballroom': { city: 'New York', lat: 40.7204, lng: -73.9935 },
  'Apollo Theater': { city: 'New York', lat: 40.81, lng: -73.95 },
};

function venue(name: VenueName) {
  const v = VENUES[name];
  return { name, city: v.city, stateRegion: 'NY', country: 'US', lat: v.lat, lng: v.lng };
}

function artist(name: PerformerName, songs?: string[], encore?: string[]) {
  const p = photos.performers[name];
  return {
    name,
    imageUrl: commonsUrl(p.file),
    ...(p.mbid ? { musicbrainzId: p.mbid } : {}),
    ...(songs
      ? {
          setlist: {
            sections: [
              { kind: 'set' as const, songs: songs.map((title) => ({ title })) },
              ...(encore ? [{ kind: 'encore' as const, songs: encore.map((title) => ({ title })) }] : []),
            ],
          },
        }
      : {}),
  };
}

function support(name: PerformerName, sortOrder = 1) {
  const p = photos.performers[name];
  return { name, imageUrl: commonsUrl(p.file), role: 'support' as const, sortOrder };
}

function cover(name: CoverName) {
  return commonsUrl(photos.covers[name]);
}

type Kind = 'concert' | 'theatre' | 'comedy' | 'festival';

export type FixtureShow = {
  kind: Kind;
  headliner: ReturnType<typeof artist> | { name: string };
  venue: ReturnType<typeof venue>;
  date: string;
  endDate?: string;
  seat?: string;
  pricePaid?: string;
  ticketCount?: number;
  tourName?: string;
  productionName?: string;
  coverImageUrl?: string;
  notes?: string;
  performers?: { name: string; imageUrl?: string; role: 'headliner' | 'support'; sortOrder: number }[];
  hasTickets?: boolean;
};

// For the show night picture only; see the spec.
export const TONIGHT: FixtureShow = {
  kind: 'concert',
  headliner: artist('Wet Leg'),
  venue: venue('Brooklyn Paramount'),
  date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }),
  seat: 'GA',
  pricePaid: '62.00',
  hasTickets: true,
};

export const TONIGHT_PLAN = {
  start: '20:00',
  doors: '19:00',
  ends: '23:00',
  entrance: 'Main entrance',
  entryNotes: 'Meet Maya by the box office.',
};

// 42 minutes before doors, in New York.
export const TONIGHT_NOW = (() => {
  const noon = new Date(`${TONIGHT.date}T12:00:00Z`);
  const hour = Number(noon.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }));
  return new Date(Date.parse(`${TONIGHT.date}T18:18:00Z`) + (12 - hour) * 3_600_000);
})();

// Upcoming: the next show is a Mitski night with a predicted setlist.
export const UPCOMING: FixtureShow[] = [
  {
    kind: 'concert',
    headliner: artist('Mitski'),
    venue: venue('Radio City Music Hall'),
    date: fromNow(16),
    seat: 'MEZZ 2 · E12',
    pricePaid: '284.00',
    ticketCount: 2,
    tourName: 'The Land Is Inhospitable Tour',
    hasTickets: true,
  },
  {
    kind: 'theatre',
    headliner: { name: 'Maybe Happy Ending' },
    productionName: 'Maybe Happy Ending',
    coverImageUrl: cover('Maybe Happy Ending'),
    venue: venue('Belasco Theatre'),
    date: fromNow(27),
    seat: 'ORCH · J8',
    pricePaid: '179.00',
    hasTickets: true,
  },
  {
    kind: 'comedy',
    headliner: artist('John Mulaney'),
    venue: venue('Beacon Theatre'),
    date: fromNow(41),
    seat: 'ORCH · M3',
    pricePaid: '96.00',
    hasTickets: true,
  },
  {
    kind: 'concert',
    headliner: artist('Japanese Breakfast'),
    venue: venue('Brooklyn Paramount'),
    date: fromNow(58),
    seat: 'GA',
    pricePaid: '62.00',
    hasTickets: true,
  },
  {
    kind: 'concert',
    headliner: artist('Big Thief'),
    venue: venue('Forest Hills Stadium'),
    date: fromNow(176),
    hasTickets: false,
  },
  {
    kind: 'festival',
    headliner: { name: 'Governors Ball' },
    productionName: 'Governors Ball',
    coverImageUrl: cover('Governors Ball'),
    venue: venue('Flushing Meadows Corona Park'),
    date: fromNow(183),
    endDate: fromNow(185),
    hasTickets: false,
  },
];

export const PAST: FixtureShow[] = [
  {
    kind: 'concert',
    headliner: artist('Fontaines D.C.', ['Romance', 'Jackie Down the Line', 'Big Shot', 'Televised Mind', 'Boys in the Better Land', 'Roman Holiday', 'Bug', 'Favourite', 'In the Modern World', 'A Hero\'s Death', 'Here\'s the Thing', 'Death Kink', 'Starburster'], ['Desire', 'I Love You']),
    venue: venue('Brooklyn Paramount'),
    date: fromNow(-10),
    seat: 'GA',
    pricePaid: '138.00',
    ticketCount: 2,
    tourName: 'Romance Tour',
    notes: 'Went with Sam. Grian dedicated I Love You to "everyone who came out in the rain". Loudest crowd of the year during Starburster.',
  },
  {
    kind: 'comedy',
    headliner: artist('Sam Morril'),
    venue: venue('Comedy Cellar'),
    date: fromNow(-24),
    pricePaid: '28.00',
  },
  {
    kind: 'theatre',
    headliner: { name: 'Oh, Mary!' },
    productionName: 'Oh, Mary!',
    coverImageUrl: cover('Oh, Mary!'),
    venue: venue('Lyceum Theatre'),
    date: fromNow(-38),
    seat: 'ORCH · F7',
    pricePaid: '169.00',
  },
  {
    kind: 'concert',
    headliner: artist('Khruangbin', ['May Ninth', 'Mary Always', 'Maria También', 'Time (You and I)', 'Pelota', 'August 10', 'So We Won\'t Forget', 'Two Fish and an Elephant', 'Evan Finds the Third Room', 'White Gloves', 'People Everywhere (Still Alive)'], ['A Love International']),
    venue: venue('Forest Hills Stadium'),
    date: fromNow(-52),
    seat: 'SEC 6 · R14',
    pricePaid: '89.00',
    tourName: 'A LA SALA Tour',
  },
  {
    kind: 'concert',
    headliner: artist('The National', ['Eucalyptus', 'Don\'t Swallow the Cap', 'Bloodbuzz Ohio', 'Tropic Morning News', 'I Need My Girl', 'Fake Empire', 'Pink Rabbits', 'Light Years', 'Graceless', 'England'], ['Mr. November', 'Terrible Love', 'About Today']),
    venue: venue('Beacon Theatre'),
    date: fromNow(-66),
    seat: 'LOGE · B4',
    pricePaid: '115.00',
  },
  {
    kind: 'concert',
    headliner: artist('Waxahatchee', ['3 Sisters', 'Right Back to It', 'Can\'t Do Much', 'Fire', 'Lilacs', 'Much Ado', 'Bored', 'Tigers Blood', 'Ice Cold', 'Crowbar'], ['Lone Star Lake']),
    venue: venue('Webster Hall'),
    date: fromNow(-80),
    seat: 'GA',
    pricePaid: '48.00',
  },
  {
    kind: 'concert',
    headliner: artist('Hozier', ['De Selby (Part 1)', 'Jackie and Wilson', 'Nobody', 'Francesca', 'Movement', 'Cherry Wine', 'Like Real People Do', 'Too Sweet', 'Almost (Sweet Music)', 'Work Song', 'Unknown / Nth', 'Take Me to Church'], ['Swan Upon Leda', 'Work Song']),
    venue: venue('Madison Square Garden'),
    date: fromNow(-95),
    seat: 'SEC 107 · R12',
    pricePaid: '238.00',
    ticketCount: 2,
    tourName: 'Unreal Unearth Tour',
  },
  {
    kind: 'concert',
    headliner: artist('Lucy Dacus', ['Ankles', 'Limerence', 'Night Shift', 'Bus Stop', 'Hot & Heavy', 'Best Guess', 'Talk', 'Thumbs', 'Kissing Lessons', 'Most Wanted Man', 'I Don\'t Wanna Be Funny Anymore'], ['Forever Is a Feeling']),
    venue: venue('Brooklyn Paramount'),
    date: fromNow(-125),
    seat: 'GA',
    pricePaid: '64.00',
  },
  {
    kind: 'comedy',
    headliner: artist('Atsuko Okatsuka'),
    venue: venue('Apollo Theater'),
    date: fromNow(-140),
    seat: 'ORCH · R9',
    pricePaid: '55.00',
  },
  {
    kind: 'concert',
    headliner: artist('Vampire Weekend', ['Ice Cream Piano', 'Classical', 'White Sky', 'Holiday', 'Cape Cod Kwassa Kwassa', 'Connect', 'Harmony Hall', 'This Life', 'Capricorn', 'Hope', 'Oxford Comma', 'A-Punk'], ['Walcott']),
    venue: venue('Madison Square Garden'),
    date: fromNow(-155),
    seat: 'SEC 112 · R9',
    pricePaid: '160.00',
    tourName: 'Only God Was Above Us Tour',
  },
  {
    kind: 'theatre',
    headliner: { name: 'Hadestown' },
    productionName: 'Hadestown',
    coverImageUrl: cover('Hadestown'),
    venue: venue('Walter Kerr Theatre'),
    date: fromNow(-170),
    seat: 'ORCH · M9',
    pricePaid: '189.00',
  },
  {
    kind: 'festival',
    headliner: { name: 'Governors Ball' },
    productionName: 'Governors Ball',
    coverImageUrl: cover('Governors Ball'),
    performers: [
      { name: 'Olivia Rodrigo', imageUrl: commonsUrl(photos.performers['Olivia Rodrigo'].file), role: 'headliner', sortOrder: 0 },
      support('Hozier', 1),
      support('Wet Leg', 2),
      support('Clairo', 3),
    ],
    venue: venue('Flushing Meadows Corona Park'),
    date: fromNow(-190),
    endDate: fromNow(-188),
    seat: 'GA 3-DAY',
    pricePaid: '375.00',
  },
  {
    kind: 'concert',
    headliner: artist('Big Thief', ['Vampire Empire', 'Simulation Swarm', 'Not', 'Masterpiece', 'Change', 'Shark Smile', 'Paul', 'Certainty', 'Spud Infinity', 'Mythological Beauty'], ['Two Hands']),
    venue: venue('Music Hall of Williamsburg'),
    date: fromNow(-205),
    seat: 'GA',
    pricePaid: '45.00',
  },
  {
    kind: 'comedy',
    headliner: artist('Nate Bargatze'),
    venue: venue('Radio City Music Hall'),
    date: fromNow(-220),
    seat: 'ORCH · P11',
    pricePaid: '95.00',
  },
  {
    kind: 'concert',
    headliner: artist('Wet Leg', ['catch these fists', 'Being in Love', 'Wet Dream', 'Angelica', 'mangetout', 'Oh No', 'Ur Mum', 'CPR'], ['Chaise Longue']),
    venue: venue('Irving Plaza'),
    date: fromNow(-240),
    seat: 'GA',
    pricePaid: '42.00',
  },
  {
    kind: 'concert',
    headliner: artist('Caroline Polachek', ['Welcome to My Island', 'Pretty in Possible', 'Bunny Is a Rider', 'Sunset', 'Crude Drawing of an Angel', 'Hopedrunk Everasking', 'Billions', 'Smoke', 'So Hot You\'re Hurting My Feelings'], ['Door']),
    venue: venue('Webster Hall'),
    date: fromNow(-260),
    seat: 'GA',
    pricePaid: '58.00',
  },
  {
    kind: 'comedy',
    headliner: artist('Ali Wong'),
    venue: venue('Beacon Theatre'),
    date: fromNow(-280),
    seat: 'MEZZ · C4',
    pricePaid: '79.00',
  },
  {
    kind: 'concert',
    headliner: artist('LCD Soundsystem', ['Oh Baby', 'I Can Change', 'Get Innocuous!', 'Tribulations', 'Movement', 'Someone Great', 'Losing My Edge', 'Home', 'Dance Yrself Clean'], ['New York, I Love You but You\'re Bringing Me Down', 'All My Friends']),
    venue: venue('Webster Hall'),
    date: fromNow(-300),
    seat: 'GA',
    pricePaid: '95.00',
  },
  {
    kind: 'concert',
    headliner: artist('Jason Isbell', ['Save the World', 'Hope the High Road', 'Cover Me Up', '24 Frames', 'Elephant', 'If We Were Vampires', 'King of Oklahoma', 'Last of My Kind', 'Overseas'], ['Children of Children']),
    venue: venue('Beacon Theatre'),
    date: fromNow(-320),
    seat: 'ORCH · K14',
    pricePaid: '128.00',
  },
  {
    kind: 'theatre',
    headliner: { name: 'Hamilton' },
    productionName: 'Hamilton',
    coverImageUrl: cover('Hamilton'),
    venue: venue('Richard Rodgers Theatre'),
    date: fromNow(-345),
    seat: 'MEZZ · D11',
    pricePaid: '219.00',
  },
  {
    kind: 'concert',
    headliner: artist('Clairo', ['Nomad', 'Thank You', 'Sofia', 'Bags', 'Juna', 'Add Up My Love', 'Amoeba', 'Sexy to Someone', 'Pretty Girl'], ['Terrapin']),
    venue: venue('Radio City Music Hall'),
    date: fromNow(-365),
    seat: 'ORCH · S20',
    pricePaid: '89.00',
  },
  {
    kind: 'concert',
    headliner: artist('Fontaines D.C.', ['Romance', 'Jackie Down the Line', 'Big Shot', 'Televised Mind', 'Roman Holiday', 'Skinty Fia', 'Bug', 'In the Modern World', 'Boys in the Better Land', 'Favourite', 'Starburster'], ['I Love You']),
    venue: venue('Irving Plaza'),
    date: fromNow(-395),
    seat: 'GA',
    pricePaid: '55.00',
    tourName: 'Romance Tour',
  },
  {
    kind: 'concert',
    headliner: artist('Japanese Breakfast', ['Paprika', 'Be Sweet', 'Kokomo, IN', 'Road Head', 'Boyish', 'Posing in Bondage', 'Savage Good Boy', 'Everybody Wants to Love You'], ['Diving Woman']),
    venue: venue('Webster Hall'),
    date: fromNow(-410),
    seat: 'GA',
    pricePaid: '45.00',
  },
  {
    kind: 'concert',
    headliner: artist('Julien Baker', ['Appointments', 'Hardline', 'Sprained Ankle', 'Faith Healer', 'Shadowboxing', 'Turn Out the Lights', 'Rejoice'], ['Something']),
    venue: venue('Bowery Ballroom'),
    date: fromNow(-440),
    seat: 'GA',
    pricePaid: '35.00',
  },
  {
    kind: 'concert',
    headliner: artist('The War on Drugs', ['Old Skin', 'An Ocean in Between the Waves', 'Pain', 'Harmonia\'s Dream', 'Red Eyes', 'Under the Pressure', 'Living Proof', 'I Don\'t Live Here Anymore'], ['Thinking of a Place']),
    venue: venue('Forest Hills Stadium'),
    date: fromNow(-480),
    seat: 'SEC 3 · R22',
    pricePaid: '79.00',
  },
  {
    kind: 'theatre',
    headliner: { name: 'Wicked' },
    productionName: 'Wicked',
    coverImageUrl: cover('Wicked'),
    venue: venue('Gershwin Theatre'),
    date: fromNow(-520),
    seat: 'MEZZ · B10',
    pricePaid: '149.00',
  },
  {
    kind: 'concert',
    headliner: artist('Bon Iver', ['Perth', 'Minnesota, WI', 'Holocene', 'Towers', '715 - CRΣΣKS', 'Flume', 'Skinny Love', 'Re: Stacks'], ['The Wolves (Act I and II)']),
    venue: venue('Forest Hills Stadium'),
    date: fromNow(-560),
    seat: 'SEC 9 · R6',
    pricePaid: '99.00',
  },
];

// Mitski's recent nights, so the upcoming show gets a predicted setlist.
const MITSKI_CORE = [
  'Everyone', 'Buffalo Replaced', 'Dan the Dancer', 'Washing Machine Heart', 'Love Me More',
  'Heat Lightning', 'I Bet on Losing Dogs', 'Star', 'Nobody', 'My Love Mine All Mine',
  'Your Best American Girl', 'The Deal', 'Two Slow Dancers', 'Working for the Knife', 'I Don\'t Like My Mind',
  'Stay Soft',
];
const MITSKI_ROTATION = ['Townie', 'Geyser', 'Happy', 'Thursday Girl', 'Should\'ve Been Me', 'Me and My Husband', 'Brand New City', 'Fireworks'];
const MITSKI_ENCORE = ['Bug Like an Angel', 'I Don\'t Like My Mind'];

export function mitskiCorpus(): { date: string; city: string; venue: string; songs: string[]; encore: string[] }[] {
  const nights = [
    ['Philadelphia', 'The Met Philadelphia'], ['Boston', 'MGM Music Hall at Fenway'], ['Washington', 'The Anthem'],
    ['Chicago', 'Auditorium Theatre'], ['Chicago', 'Auditorium Theatre'], ['Toronto', 'Massey Hall'],
    ['Montreal', 'Place des Arts'], ['Detroit', 'Fox Theatre'], ['Nashville', 'Ryman Auditorium'],
    ['Atlanta', 'Fox Theatre'], ['Austin', 'ACL Live at the Moody Theater'], ['Denver', 'Mission Ballroom'],
  ];
  return nights.map(([city, venueName], i) => {
    // A fixed set with one rotating slot: the tour has been very stable.
    const rot = i % 3 === 0 ? MITSKI_ROTATION[(i / 3) % MITSKI_ROTATION.length] : MITSKI_ROTATION[0];
    const songs = [...MITSKI_CORE.slice(0, 10), rot!, ...MITSKI_CORE.slice(10)];
    return { date: fromNow(-1 - i * 2), city, venue: venueName, songs, encore: [MITSKI_ENCORE[0]] };
  });
}

export const FOLLOWED_VENUES: VenueName[] = ['Radio City Music Hall', 'Brooklyn Paramount', 'Webster Hall', 'Forest Hills Stadium', 'Beacon Theatre', 'Comedy Cellar'];
export const FOLLOWED_ARTISTS: PerformerName[] = ['Mitski', 'Big Thief', 'Fontaines D.C.', 'Japanese Breakfast', 'Waxahatchee', 'Caroline Polachek', 'Lucy Dacus'];

// Newly announced at followed venues and by followed artists (Discover).
export const ANNOUNCEMENTS: {
  kind: Kind;
  headliner: string;
  support?: string[];
  productionName?: string;
  venue: VenueName;
  days: number;
  runEndDays?: number;
  status: 'announced' | 'presale' | 'on_sale' | 'sold_out';
  onSaleInDays?: number;
}[] = [
  { kind: 'concert', headliner: 'Waxahatchee', support: ['MJ Lenderman'], venue: 'Webster Hall', days: 4, status: 'sold_out' },
  { kind: 'comedy', headliner: 'Sam Morril', venue: 'Comedy Cellar', days: 6, status: 'on_sale' },
  { kind: 'concert', headliner: 'Caroline Polachek', venue: 'Brooklyn Paramount', days: 19, status: 'presale', onSaleInDays: 3 },
  { kind: 'concert', headliner: 'Clairo', venue: 'Radio City Music Hall', days: 33, status: 'on_sale' },
  { kind: 'comedy', headliner: 'Ali Wong', venue: 'Beacon Theatre', days: 47, runEndDays: 49, status: 'on_sale' },
  { kind: 'concert', headliner: 'Lucy Dacus', support: ['Jay Som'], venue: 'Beacon Theatre', days: 64, status: 'announced', onSaleInDays: 5 },
  { kind: 'concert', headliner: 'Fontaines D.C.', support: ['Been Stellar'], venue: 'Forest Hills Stadium', days: 190, status: 'announced', onSaleInDays: 9 },
  { kind: 'concert', headliner: 'The National', venue: 'Forest Hills Stadium', days: 204, status: 'on_sale' },
];

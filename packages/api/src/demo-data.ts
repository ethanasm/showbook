/**
 * What the demo account holds. See `demo.ts`.
 *
 * Every show here is real: the artist, venue, date, tour and setlist match
 * the source in the comment above it. Seats, prices and notes are sample
 * data. Add nothing that didn't happen or isn't announced.
 */

/** A song title, or a title with its note ("Björk cover"). */
export type DemoSong = string | [title: string, note: string];

export interface DemoShow {
  /** Fixed, so links keep working. Use a new one for a different show. */
  id: string;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival';
  /** As of writing. `demoShowsOn` moves a show on once its date passes. */
  state: 'past' | 'ticketed' | 'watching';
  headliner?: string;
  support?: string[];
  venue: string;
  date: string;
  endDate?: string;
  seat?: string;
  pricePaid?: string;
  ticketCount?: number;
  tourName?: string;
  productionName?: string;
  setlist?: { main: DemoSong[]; encore?: DemoSong[] };
  notes?: string;
}

/**
 * MusicBrainz ids, so that a name shared by several artists (there are four
 * Turnstiles) can't bring in someone else's photo and songs. Null where
 * there is none to check against; the name alone decides then.
 */
export const DEMO_ARTISTS: Record<string, string | null> = {
  'Phoebe Bridgers': '96855c21-b832-4366-ba12-0d2330c36a86',
  'Alex G': '7df4c4de-3181-4a69-bd36-9d663970cebb',
  'False Flag': '69a3e489-01b4-41be-b504-635e14a42cf7',
  'Jack White': '3ae2fb37-8a23-429d-9920-bac811c4fc22',
  'Jeff Tweedy': '63287966-6021-474a-ba76-edc37a5f1b7c',
  'Macie Stewart': 'c10c4dbe-0680-4a2a-ae37-c3010b44c99a',
  'Big Thief': '9f81247f-7f57-42f3-a8ba-75bef554e591',
  'Steven van Betten': 'adc859f3-f599-4766-80b8-4804ee918b9c',
  'Japanese Breakfast': '8c529495-91f5-4e2f-b71b-adcb66878d04',
  'Ginger Root': '22dc2681-4260-437e-a570-c4e92e011f68',
  'The National': '664c3e0e-42d8-48c1-b209-1efca19c0325',
  'The War on Drugs': '87b9b3b8-ab93-426c-a200-4012d667a626',
  Lucius: '1676172f-657a-4771-96ff-4a1c2ef1997e',
  Khruangbin: 'aea4c9b9-9f8d-49dc-b2ca-57d6f26e8634',
  'Peter Cat Recording Co.': '6e0e0dca-d124-48d7-86e4-567280d83d32',
  'LCD Soundsystem': '2aaf7396-6ab8-40f3-9776-a41c42c8e26b',
  '2manydjs': '82dc508a-dbda-4954-aedc-28895edfa42e',
  Peaches: '270acfee-1fbe-413e-a0a8-6a35a8b3b66c',
  'Charli xcx': '260b6184-8828-48eb-945c-bc4cb6fc34ca',
  'The Strokes': 'f181961b-20f7-459e-89de-920ef03c7ed0',
  'RÜFÜS DU SOL': '1cfa6ee5-1189-4ade-97db-8f20a6ba5c76',
  Turnstile: '7b748dac-f5ce-45a7-9b95-c1d8b5b013ed',
  'The xx': 'c5c2ea1c-4bde-4f4d-bd0b-47b200bf99d6',
  'Death Cab for Cutie': '0039c7ae-e1a7-4a7d-9b49-0cbc716821a6',
  'Taylor Tomlinson': null,
  'Jeff Arcuri': 'c9c0cbeb-f054-476f-8e13-27506d7513e5',
  Wilco: '9e53f84d-ef44-4c16-9677-5fd4d78cbd7d',
  'Lizzy McAlpine': 'ee0b11de-0c8a-4267-9886-198f4579e1db',
  Searows: 'c1401838-551f-4176-8594-86f0ce28d3c2',
  'Post Animal': '40c857d5-6ab0-41f4-aa1d-7614a79a0686',
  'They Might Be Giants': '183d6ef6-e161-47ff-9085-063c8b897e97',
  'Fontaines D.C.': 'fd87acc7-e0a0-4a45-bc2a-d2ab5c10be68',
  'Westside Cowboy': '243e9a4d-f824-4ec2-8967-09907f954c56',
  'Jason Isbell and the 400 Unit': '857c2983-0a33-466f-8607-28504ba8a6c0',
  'Drive-By Truckers': '8eae1e0a-1696-4532-9e3c-0a072217ef4c',
};

export const DEMO_VENUES = [
  { name: 'The Fillmore', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.784, longitude: -122.4331 },
  { name: 'The Masonic', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7912, longitude: -122.4132 },
  { name: 'Orpheum Theatre', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7792, longitude: -122.4147 },
  { name: 'San Francisco Playhouse', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7886, longitude: -122.4089 },
  { name: 'Bill Graham Civic Auditorium', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7783, longitude: -122.4174 },
  { name: 'Chase Center', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.768, longitude: -122.3877 },
  { name: 'Golden Gate Park Polo Field', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7683, longitude: -122.4934 },
  { name: 'Paramount Theatre', city: 'Oakland', stateRegion: 'CA', country: 'US', latitude: 37.8098, longitude: -122.2683 },
  { name: 'Greek Theatre', city: 'Berkeley', stateRegion: 'CA', country: 'US', latitude: 37.8736, longitude: -122.2546 },
];

export const DEMO_REGION = {
  cityName: 'San Francisco',
  latitude: 37.7749,
  longitude: -122.4194,
  radiusMiles: 25,
};

export const DEMO_FOLLOWED_ARTISTS = ['Phoebe Bridgers', 'Big Thief', 'Wilco', 'Japanese Breakfast'];
export const DEMO_FOLLOWED_VENUES = ['The Fillmore', 'Greek Theatre', 'The Masonic'];

/**
 * Below this many upcoming shows, the demo adds real ones from the catalog's
 * listings, so it doesn't run dry as the dates below pass.
 */
export const DEMO_MIN_UPCOMING = 6;

export const DEMO_SHOWS: DemoShow[] = [
  {
    id: '00000000-0000-4000-8000-0000000de101',
    // https://www.setlist.fm/setlist/phoebe-bridgers/2026/chase-center-san-francisco-ca-43757707.html
    kind: 'concert',
    state: 'past',
    headliner: 'Phoebe Bridgers',
    support: ['Alex G'],
    venue: 'Chase Center',
    date: '2026-10-28',
    tourName: 'The Lost Tour 2026',
    seat: 'Sec 118',
    pricePaid: '196.00',
    ticketCount: 2,
    setlist: {
      main: [
        'The Outside',
        'Motion Sickness',
        'Kill Me',
        "The Governor's Waltz",
        'Lost Boys',
        'DVD Menu',
        'Garden Song',
        'Moon Song',
        'Liberty Tree',
        'Panorama',
        'Lost Weekend',
        'Funeral',
        'Graceland Too',
        'Haunted',
        'Still Standing',
        'As Above',
        'Bobby',
        'Sidelines',
        'Waiting Room',
        ["I Can't Wait", 'with Jackson Bridgers'],
        ['That Funny Feeling', 'Bo Burnham cover'],
        'Kyoto',
        'I Know the End',
      ],
      encore: [
        'Lost Weekend (Reprise)',
        'Scott Street',
        ['Never Going Back!', 'with Jay Som'],
      ],
    },
    notes: 'That Funny Feeling out of nowhere, right before Kyoto. Scott Street in the encore.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de102',
    // https://www.setlist.fm/setlist/jack-white/2026/the-fillmore-san-francisco-ca-437e6793.html
    kind: 'concert',
    state: 'past',
    headliner: 'Jack White',
    support: ['False Flag'],
    venue: 'The Fillmore',
    date: '2026-09-23',
    tourName: 'North American Tour 2026',
    seat: 'GA',
    pricePaid: '95.00',
    setlist: {
      main: [
        ['Teenage Head', "Flamin' Groovies cover"],
        'Old Scratch Blues',
        ['All Your Love (I Miss Loving)', 'Otis Rush & His Band cover'],
        ['Little Bird', 'The White Stripes song'],
        "It's Rough on Rats (If You're Asking)",
        ["The Same Boy You've Always Known", 'The White Stripes song'],
        'All Along the Way',
        ['Carolina Drama', 'The Raconteurs song'],
        'Derecho Demonico',
        "There's Nobody There",
        "I Can't Believe What I'm Hearing",
        ['Cannon', 'The White Stripes song'],
        ['The Union Forever', 'The White Stripes song'],
        ['I Cut Like a Buffalo', 'The Dead Weather song'],
        'G.O.D. and the Broken Ribs',
        'High Ball Stepper',
        'Archbishop Harold Holmes',
        ['Ball and Biscuit', 'The White Stripes song'],
      ],
      encore: [
        ['Steady, as She Goes', 'The Raconteurs song'],
        'Freedom at 21',
        'Dollar Bill',
        ['Seven Nation Army', 'The White Stripes song'],
      ],
    },
    notes: 'Seven Nation Army to close.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de103',
    // https://www.setlist.fm/setlist/jeff-tweedy/2026/the-fillmore-san-francisco-ca-534f5f41.html
    kind: 'concert',
    state: 'past',
    headliner: 'Jeff Tweedy',
    support: ['Macie Stewart'],
    venue: 'The Fillmore',
    date: '2026-03-25',
    tourName: 'Twilight Override',
    seat: 'GA',
    pricePaid: '110.00',
    ticketCount: 2,
    setlist: {
      main: [
        'One Tiny Flower',
        'Caught Up in the Past',
        'Parking Lot',
        'Forever Never Ends',
        'This Is How It Ends',
        ['Low Key', 'Tweedy song'],
        ['World Away', 'Tweedy song'],
        'Mirror',
        'KC Rain (No Wonder)',
        'Having Been Is No Way to Be',
        'Stray Cats in Spain',
        'Gwendolyn',
        'Love Is the King',
        'Out in the Dark',
        'Cry Baby Cry',
        ['Flowering', 'Tweedy song'],
        'New Orleans',
        ['Diamond Light, Pt. 1', 'Tweedy song'],
        "No One's Moving On",
        'Feel Free',
        'Lou Reed Was My Babysitter',
      ],
      encore: [
        'Family Ghost',
        ['Everyday People', 'Sly & the Family Stone cover'],
        ['Effigy', 'Creedence Clearwater Revival cover'],
        'Enough',
      ],
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000de104',
    // https://www.setlist.fm/setlist/big-thief/2025/william-randolph-hearst-greek-theatre-berkeley-ca-6b466a86.html
    kind: 'concert',
    state: 'past',
    headliner: 'Big Thief',
    support: ['Steven van Betten'],
    venue: 'Greek Theatre',
    date: '2025-09-25',
    tourName: 'Somersault Slide 360 Tour',
    seat: 'GA',
    pricePaid: '130.00',
    ticketCount: 2,
    setlist: {
      main: [
        'Change',
        'Masterpiece',
        'Not',
        'All Night All Day',
        'Incomprehensible',
        'Los Angeles',
        'Words',
        'Grandmother',
        'Double Infinity',
        'No Fear',
        'Beautiful World',
        'Dragon New Warm Mountain I Believe in You',
        'Carry',
        'Spud Infinity',
      ],
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000de105',
    // https://www.setlist.fm/setlist/japanese-breakfast/2025/masonic-auditorium-san-francisco-ca-2b5de80e.html
    kind: 'concert',
    state: 'past',
    headliner: 'Japanese Breakfast',
    support: ['Ginger Root'],
    venue: 'The Masonic',
    date: '2025-08-28',
    tourName: 'The Melancholy Tour',
    seat: 'GA',
    pricePaid: '62.00',
    setlist: {
      main: [
        'Here Is Someone',
        'Orlando in Love',
        'Honey Water',
        'Road Head',
        'Winter in LA',
        'Kokomo, IN',
        ['Boyish', 'Little Big League cover'],
        'The Body Is a Blade',
        'Mega Circuit',
        'My Baby (Got Nothing at All)',
        'Leda',
        'Men in Bars',
        'Picture Window',
        'Slide Tackle',
        'The Woman That Loves You',
        'Magic Mountain',
        ['All Is Full of Love', 'Björk cover; with SASAMI'],
        'Posing in Bondage',
      ],
      encore: [
        'Posing for Cars',
        'Paprika',
        'Be Sweet',
        'Diving Woman',
      ],
    },
    notes: 'Second of two nights. SASAMI came out for the Björk cover.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de106',
    // https://www.setlist.fm/setlist/the-national/2024/william-randolph-hearst-greek-theatre-berkeley-ca-33a88035.html
    kind: 'concert',
    state: 'past',
    headliner: 'The National',
    support: ['The War on Drugs', 'Lucius'],
    venue: 'Greek Theatre',
    date: '2024-10-06',
    tourName: 'Zen Diagram Tour',
    seat: 'Bench 12',
    pricePaid: '85.00',
    setlist: {
      main: [
        'Start a War',
        'Eucalyptus',
        'Tropic Morning News',
        "Don't Swallow the Cap",
        'Bloodbuzz Ohio',
        'The System Only Dreams in Total Darkness',
        'I Need My Girl',
        'This Is the Last Time',
        'Slow Show',
        'Conversation 16',
        'Space Invader',
        'Day I Die',
        ['Rylan', 'with Lucius'],
        'England',
        'Graceless',
        'Fake Empire',
      ],
      encore: [
        'Light Years',
        'Mr. November',
        'Terrible Love',
        'About Today',
      ],
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000de107',
    // https://www.setlist.fm/setlist/khruangbin/2024/william-randolph-hearst-greek-theatre-berkeley-ca-335500c5.html
    kind: 'concert',
    state: 'past',
    headliner: 'Khruangbin',
    support: ['Peter Cat Recording Co.'],
    venue: 'Greek Theatre',
    date: '2024-08-14',
    tourName: 'A LA SALA',
    seat: 'GA',
    pricePaid: '140.00',
    ticketCount: 2,
    setlist: {
      main: [
        'Fifteen Fifty-Three',
        'May Ninth',
        'Ada Jean',
        'Farolim de Felgueiras',
        'Pon Pón',
        'Todavía Viva',
        'Juegos y Nubes',
        'Hold Me Up (Thank You)',
        'Caja de la Sala',
        'Three From Two',
        'A Love International',
        'Les Petits Gris',
        'Cómo me quieres',
        'Father Bird, Mother Bird',
        'August 10',
        'White Gloves',
        'Two Fish and an Elephant',
        'The Infamous Bill',
        "So We Won't Forget",
        'Evan Finds the Third Room',
        'Time (You and I)',
        'Zionsville',
      ],
      encore: [
        'People Everywhere (Still Alive)',
      ],
    },
  },
  {
    id: '00000000-0000-4000-8000-0000000de108',
    // https://www.setlist.fm/setlist/lcd-soundsystem/2023/bill-graham-civic-auditorium-san-francisco-ca-6bafea2a.html
    kind: 'concert',
    state: 'past',
    headliner: 'LCD Soundsystem',
    support: ['2manydjs', 'Peaches'],
    venue: 'Bill Graham Civic Auditorium',
    date: '2023-12-31',
    seat: 'GA',
    pricePaid: '220.00',
    ticketCount: 2,
    setlist: {
      main: [
        'Us v Them',
        'I Can Change',
        'Time to Get Away',
        'new body rhumba',
        'One Touch',
        'Daft Punk Is Playing at My House',
        'You Wanted a Hit',
        'Tribulations',
        'Movement',
        'Tonite',
        'Someone Great',
        'Losing My Edge',
        'Home',
      ],
      encore: [
        'Dance Yrself Clean',
        "New York, I Love You but You're Bringing Me Down",
        ['Auld Lang Syne', 'Robert Burns cover'],
        'All My Friends',
      ],
    },
    notes: "New Year's Eve. Auld Lang Syne, then All My Friends to close.",
  },
  {
    id: '00000000-0000-4000-8000-0000000de109',
    // https://www.jambase.com/article/outside-lands-2026-lineup
    // https://sfoutsidelands.com/news/daily-lineups-are-here
    kind: 'festival',
    state: 'past',
    headliner: 'Charli xcx',
    support: ['The Strokes', 'RÜFÜS DU SOL', 'Turnstile', 'The xx', 'Death Cab for Cutie'],
    venue: 'Golden Gate Park Polo Field',
    date: '2026-08-07',
    endDate: '2026-08-09',
    productionName: 'Outside Lands',
    seat: '3-day GA',
    pricePaid: '525.00',
    notes: 'Bring the good jacket next time.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de110',
    // https://www.broadwayworld.com/san-francisco/article/MAYBE-HAPPY-ENDING-BUENA-VISTA-SOCIAL-CLUB-and-More-Set-for-ATG-SanFrancisco-202627-Broadway-Season-20260224 (Dec 9-27, 2026)
    kind: 'theatre',
    state: 'past',
    venue: 'Orpheum Theatre',
    date: '2026-12-19',
    productionName: 'The Outsiders',
    seat: 'Orch L 8',
    pricePaid: '164.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de111',
    // https://sfplayhouse.org/2025-2026-season/hairspray/ (Jul 10-Sep 12, 2026)
    kind: 'theatre',
    state: 'past',
    venue: 'San Francisco Playhouse',
    date: '2026-08-01',
    productionName: 'Hairspray',
    seat: 'C 14',
    pricePaid: '190.00',
    ticketCount: 2,
    notes: "Went for Mom's birthday.",
  },
  {
    id: '00000000-0000-4000-8000-0000000de112',
    // https://www.broadwayworld.com/san-francisco/article/THE-PHANTOM-OF-THE-OPERA-National-Tour-is-Coming-to-the-Orpheum-Theatre-20260408 (May 28-Jun 21, 2026)
    kind: 'theatre',
    state: 'past',
    venue: 'Orpheum Theatre',
    date: '2026-06-13',
    productionName: 'The Phantom of the Opera',
    seat: 'Mezz B 22',
    pricePaid: '129.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de113',
    // https://www.paramountoakland.org/events/detail/taylor-tomlinson-the-save-me-tour-1
    kind: 'comedy',
    state: 'past',
    headliner: 'Taylor Tomlinson',
    venue: 'Paramount Theatre',
    date: '2025-09-12',
    tourName: 'The Save Me Tour',
    seat: 'Orch R 11',
    pricePaid: '68.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de114',
    // Ticketmaster listing, checked 2027-01-01 (Jan 7-10)
    kind: 'theatre',
    state: 'ticketed',
    venue: 'Orpheum Theatre',
    date: '2027-01-09',
    productionName: 'Hadestown',
    seat: 'Orch R 6',
    pricePaid: '178.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de115',
    // Ticketmaster listing, checked 2027-01-01 (Jan 22-24)
    kind: 'comedy',
    state: 'ticketed',
    headliner: 'Jeff Arcuri',
    venue: 'The Masonic',
    date: '2027-01-23',
    seat: 'Balc F 6',
    pricePaid: '104.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de116',
    // https://www.jambase.com/article/wilco-tour-dates-spring-2027-us-europe
    kind: 'concert',
    state: 'ticketed',
    headliner: 'Wilco',
    venue: 'The Fillmore',
    date: '2027-05-10',
    seat: 'GA',
    pricePaid: '180.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de117',
    // https://seatgeek.com/blog/lizzy-mcalpine-announces-the-over-country-tour-dates-presales-tickets-and-openers
    kind: 'concert',
    state: 'ticketed',
    headliner: 'Lizzy McAlpine',
    support: ['Searows', 'Post Animal'],
    venue: 'Chase Center',
    date: '2027-07-13',
    seat: 'Sec 104',
    pricePaid: '89.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de118',
    // https://www.broadwayworld.com/san-francisco/article/MAYBE-HAPPY-ENDING-BUENA-VISTA-SOCIAL-CLUB-and-More-Set-for-ATG-SanFrancisco-202627-Broadway-Season-20260224 (Feb 2-21, 2027)
    kind: 'theatre',
    state: 'watching',
    venue: 'Orpheum Theatre',
    date: '2027-02-13',
    productionName: 'Buena Vista Social Club',
  },
  {
    id: '00000000-0000-4000-8000-0000000de119',
    // https://www.ticketnews.com/2026/10/they-might-be-giants-add-2027-west-coast-dates-to-the-bigger-show-tour/
    kind: 'concert',
    state: 'watching',
    headliner: 'They Might Be Giants',
    venue: 'The Fillmore',
    date: '2027-03-06',
  },
  {
    id: '00000000-0000-4000-8000-0000000de120',
    // Ticketmaster listing, checked 2027-01-01
    kind: 'concert',
    state: 'watching',
    headliner: 'Fontaines D.C.',
    support: ['Westside Cowboy'],
    venue: 'Bill Graham Civic Auditorium',
    date: '2027-05-12',
  },
  {
    id: '00000000-0000-4000-8000-0000000de121',
    // https://www.ticketnews.com/2026/11/jason-isbell-berkeley-tickets-on-sale-with-drive-by-truckers/
    kind: 'concert',
    state: 'watching',
    headliner: 'Jason Isbell and the 400 Unit',
    support: ['Drive-By Truckers'],
    venue: 'Greek Theatre',
    date: '2027-08-29',
  },
];

/**
 * The shows as they stand on a day (YYYY-MM-DD, San Francisco time). The same
 * rule as the nightly job: a ticket becomes a past show after its last day,
 * and a show that was only being watched drops off.
 */
export function demoShowsOn(today: string): DemoShow[] {
  return DEMO_SHOWS.flatMap((show) => {
    if (show.state === 'past' || (show.endDate ?? show.date) >= today) return [show];
    return show.state === 'ticketed' ? [{ ...show, state: 'past' as const }] : [];
  });
}

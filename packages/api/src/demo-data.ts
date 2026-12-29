/** What the demo account holds. See `demo.ts`. */

export interface DemoShow {
  /** Fixed, so refreshing the dates keeps every link working. */
  id: string;
  kind: 'concert' | 'theatre' | 'comedy' | 'festival';
  state: 'past' | 'ticketed' | 'watching';
  headliner?: string;
  support?: string[];
  venue: string;
  /** Days from today. */
  day: number;
  endDay?: number;
  seat?: string;
  pricePaid?: string;
  ticketCount?: number;
  tourName?: string;
  productionName?: string;
  setlist?: string[];
  notes?: string;
}

export const DEMO_VENUES = [
  { name: 'The Fillmore', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.784, longitude: -122.4331 },
  { name: 'The Warfield', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7827, longitude: -122.4102 },
  { name: 'The Masonic', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7912, longitude: -122.4132 },
  { name: 'Orpheum Theatre', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7792, longitude: -122.4147 },
  { name: 'San Francisco Playhouse', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7886, longitude: -122.4089 },
  { name: 'Bill Graham Civic Auditorium', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7783, longitude: -122.4174 },
  { name: 'Great American Music Hall', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.785, longitude: -122.4188 },
  { name: 'Chase Center', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.768, longitude: -122.3877 },
  { name: 'Golden Gate Park Polo Field', city: 'San Francisco', stateRegion: 'CA', country: 'US', latitude: 37.7683, longitude: -122.4934 },
  { name: 'Greek Theatre', city: 'Berkeley', stateRegion: 'CA', country: 'US', latitude: 37.8736, longitude: -122.2546 },
];

export const DEMO_REGION = {
  cityName: 'San Francisco',
  latitude: 37.7749,
  longitude: -122.4194,
  radiusMiles: 25,
};

export const DEMO_FOLLOWED_ARTISTS = ['Wolf Parade', 'Phoebe Bridgers', 'Big Thief', 'Radiohead'];
export const DEMO_FOLLOWED_VENUES = ['The Fillmore', 'Greek Theatre', 'The Masonic'];

export const DEMO_SHOWS: DemoShow[] = [
  {
    id: '00000000-0000-4000-8000-0000000de001',
    kind: 'concert',
    state: 'past',
    headliner: 'Wolf Parade',
    support: ['Land of Talk'],
    venue: 'The Fillmore',
    day: -41,
    seat: 'GA',
    pricePaid: '48.00',
    ticketCount: 2,
    setlist: ["Soldier's Grin", 'Shine a Light', 'Grounds for Divorce', "You Are a Runner and I Am My Father's Son", 'Modern World', "This Heart's on Fire", "I'll Believe in Anything"],
    notes: "Balcony rail, left side. I'll Believe in Anything closed the night and the whole floor sang it.",
  },
  {
    id: '00000000-0000-4000-8000-0000000de002',
    kind: 'concert',
    state: 'past',
    headliner: 'Khruangbin',
    venue: 'Greek Theatre',
    day: -96,
    seat: 'Bench 12',
    pricePaid: '140.00',
    ticketCount: 2,
    setlist: ['August 10', 'Friday Morning', 'Evan Finds the Third Room', 'White Gloves', 'People Everywhere (Still Alive)', 'Time (You and I)'],
    notes: 'Sunset during White Gloves.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de003',
    kind: 'concert',
    state: 'past',
    headliner: 'Japanese Breakfast',
    venue: 'The Fillmore',
    day: -168,
    seat: 'GA',
    pricePaid: '45.00',
    setlist: ['Paprika', 'Be Sweet', 'Road Head', 'Kokomo, IN', 'Everybody Wants to Love You', 'Diving Woman'],
  },
  {
    id: '00000000-0000-4000-8000-0000000de004',
    kind: 'concert',
    state: 'past',
    headliner: 'The National',
    venue: 'Bill Graham Civic Auditorium',
    day: -245,
    seat: 'Floor',
    pricePaid: '85.00',
    setlist: ['Bloodbuzz Ohio', 'I Need My Girl', 'The System Only Dreams in Total Darkness', 'Fake Empire', 'Mr. November', 'Terrible Love'],
  },
  {
    id: '00000000-0000-4000-8000-0000000de005',
    kind: 'concert',
    state: 'past',
    headliner: 'LCD Soundsystem',
    venue: 'The Warfield',
    day: -402,
    seat: 'GA',
    pricePaid: '110.00',
    ticketCount: 2,
    setlist: ['Us v Them', 'Tribulations', 'Someone Great', 'Losing My Edge', 'Dance Yrself Clean', 'All My Friends'],
    notes: 'Night two of the run. All My Friends to close, of course.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de006',
    kind: 'concert',
    state: 'past',
    headliner: 'Wolf Parade',
    venue: 'Great American Music Hall',
    day: -690,
    seat: 'GA',
    pricePaid: '32.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de007',
    kind: 'theatre',
    state: 'past',
    venue: 'San Francisco Playhouse',
    day: -58,
    productionName: 'Hairspray',
    seat: 'C 14',
    pricePaid: '95.00',
    ticketCount: 2,
    notes: "Went for Mom's birthday.",
  },
  {
    id: '00000000-0000-4000-8000-0000000de008',
    kind: 'theatre',
    state: 'past',
    venue: 'Orpheum Theatre',
    day: -213,
    productionName: 'Hadestown',
    seat: 'Orch L 8',
    pricePaid: '164.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de009',
    kind: 'theatre',
    state: 'past',
    venue: 'Orpheum Theatre',
    day: -540,
    productionName: 'Wicked',
    seat: 'Mezz B 22',
    pricePaid: '129.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de010',
    kind: 'comedy',
    state: 'past',
    headliner: 'Jeff Arcuri',
    venue: 'The Masonic',
    day: -27,
    seat: 'Balc F 6',
    pricePaid: '52.00',
    ticketCount: 2,
    notes: 'Half the set was crowd work with a dentist in row two.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de011',
    kind: 'comedy',
    state: 'past',
    headliner: 'Taylor Tomlinson',
    venue: 'The Masonic',
    day: -301,
    seat: 'Orch R 11',
    pricePaid: '68.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de012',
    kind: 'festival',
    state: 'past',
    headliner: 'LCD Soundsystem',
    support: ['Khruangbin', 'Japanese Breakfast'],
    venue: 'Golden Gate Park Polo Field',
    day: -140,
    endDay: -138,
    productionName: 'Outside Lands',
    seat: '3-day GA',
    pricePaid: '449.00',
    notes: 'Fog all three days. Bring the good jacket next time.',
  },
  {
    id: '00000000-0000-4000-8000-0000000de013',
    kind: 'concert',
    state: 'ticketed',
    headliner: 'Phoebe Bridgers',
    venue: 'Greek Theatre',
    day: 12,
    seat: 'Section C, row 9',
    pricePaid: '98.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de014',
    kind: 'theatre',
    state: 'ticketed',
    venue: 'Orpheum Theatre',
    day: 26,
    productionName: 'Hamilton',
    seat: 'Orch 112',
    pricePaid: '189.00',
    ticketCount: 2,
  },
  {
    id: '00000000-0000-4000-8000-0000000de015',
    kind: 'comedy',
    state: 'ticketed',
    headliner: 'Nate Bargatze',
    venue: 'Chase Center',
    day: 47,
    seat: 'Sec 118',
    pricePaid: '79.00',
  },
  {
    id: '00000000-0000-4000-8000-0000000de016',
    kind: 'concert',
    state: 'watching',
    headliner: 'Radiohead',
    venue: 'Chase Center',
    day: 63,
  },
  {
    id: '00000000-0000-4000-8000-0000000de017',
    kind: 'concert',
    state: 'watching',
    headliner: 'Big Thief',
    venue: 'The Fillmore',
    day: 34,
  },
];

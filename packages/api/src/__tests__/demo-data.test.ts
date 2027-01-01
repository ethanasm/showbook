import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_ARTISTS,
  DEMO_FOLLOWED_ARTISTS,
  DEMO_FOLLOWED_VENUES,
  DEMO_SHOWS,
  DEMO_VENUES,
  demoShowsOn,
} from '../demo-data';

/** Move this, and the states in the list, when you add a show that happened later. */
const WRITTEN_ON = '2027-01-01';
const showId = (suffix: string) => `00000000-0000-4000-8000-0000000de${suffix}`;

describe('demo data', () => {
  it('names only listed artists and venues, each show once', () => {
    const venues = new Set(DEMO_VENUES.map((v) => v.name));
    const named = [
      ...DEMO_SHOWS.flatMap((s) => [...(s.headliner ? [s.headliner] : []), ...(s.support ?? [])]),
      ...DEMO_FOLLOWED_ARTISTS,
    ];
    for (const name of named) assert.ok(name in DEMO_ARTISTS, name);
    for (const name of Object.keys(DEMO_ARTISTS)) assert.ok(named.includes(name), name);
    for (const name of [...DEMO_SHOWS.map((s) => s.venue), ...DEMO_FOLLOWED_VENUES]) {
      assert.ok(venues.has(name), name);
    }
    assert.equal(new Set(DEMO_SHOWS.map((s) => s.id)).size, DEMO_SHOWS.length);
  });

  it('has a setlist for every past concert and for nothing that has not happened', () => {
    for (const s of DEMO_SHOWS) {
      const past = (s.endDate ?? s.date) < WRITTEN_ON;
      assert.equal(s.state === 'past', past, s.id);
      if (s.kind === 'concert') assert.equal(Boolean(s.setlist), past, s.id);
      else assert.equal(s.setlist, undefined, s.id);
    }
  });

  it('moves a show on the day after it ends', () => {
    const stateOn = (suffix: string, day: string) =>
      demoShowsOn(day).find((s) => s.id === showId(suffix))?.state;
    // Hadestown, ticketed.
    assert.equal(stateOn('114', '2027-01-09'), 'ticketed');
    assert.equal(stateOn('114', '2027-01-10'), 'past');
    // Buena Vista Social Club, watched.
    assert.equal(stateOn('118', '2027-02-13'), 'watching');
    assert.equal(stateOn('118', '2027-02-14'), undefined);
  });
});

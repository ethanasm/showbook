import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fetchUpstream } from '../image-proxy';
import { DEMO_USER_ID } from '@showbook/shared';
import { demoSkipsVenuePhoto, fetchVenuePhoto, venuePhotoSrc } from '../venue-photo-fetch';

const CDN = 'https://lh3.googleusercontent.com/p/1';
const google = (name: string) => `https://places.googleapis.com/v1/${name}/media`;
const image = () => new Response('bytes', { headers: { 'content-type': 'image/jpeg' } });
const redirect = () => new Response(null, { status: 302, headers: { location: CDN } });

/** Runs the real `fetchUpstream` over scripted answers, recording every step in order. */
function harness(answers: Record<string, () => Response>, opts: { refuse?: Error; newName?: string | null } = {}) {
  const steps: string[] = [];
  const fetchImpl = (async (url: string) => {
    steps.push(`fetch ${url}`);
    return answers[url]!();
  }) as unknown as typeof fetch;
  const run = (photoName: string) =>
    fetchVenuePhoto(
      {
        url: photoName.startsWith('http') ? photoName : google(photoName),
        photoName,
        googlePlaceId: 'place-1',
      },
      {
        charge: async () => {
          steps.push('charge');
          if (opts.refuse) throw opts.refuse;
        },
        fetchUpstream: (url) => fetchUpstream(url, fetchImpl),
        lookupPhotoName: async () => opts.newName ?? null,
        mediaUrl: google,
        onRefresh: () => steps.push('refresh'),
        onRefreshFailed: () => steps.push('refresh failed'),
      },
    );
  return { steps, run };
}

describe('fetchVenuePhoto', () => {
  it('charges once, before asking Google', async () => {
    const { steps, run } = harness({ [google('old')]: redirect, [CDN]: image });
    assert.equal((await run('old')).ok, true);
    assert.deepEqual(steps, ['charge', `fetch ${google('old')}`, `fetch ${CDN}`]);
  });

  it('sends nothing to Google when the charge is refused', async () => {
    const refuse = new Error('daily limit');
    const { steps, run } = harness({}, { refuse });
    await assert.rejects(run('old'), refuse);
    assert.deepEqual(steps, ['charge']);
  });

  it('does not charge for a Ticketmaster image', async () => {
    const tm = 'https://s1.ticketm.net/a.jpg';
    const { steps, run } = harness({ [tm]: image });
    assert.equal((await run(tm)).ok, true);
    assert.deepEqual(steps, [`fetch ${tm}`]);
  });

  it('retries on the same charge when Google refused a stale name', async () => {
    const { steps, run } = harness(
      { [google('old')]: () => new Response('gone', { status: 400 }), [google('new')]: redirect, [CDN]: image },
      { newName: 'new' },
    );
    const result = await run('old');
    assert.equal(result.ok, true);
    assert.equal(result.photoName, 'new');
    assert.equal(steps.filter((s) => s === 'charge').length, 1);
  });

  it('does not ask Google again once it has answered, since that may be billed', async () => {
    const { steps, run } = harness(
      { [google('old')]: redirect, [CDN]: () => new Response('busy', { status: 503 }) },
      { newName: 'new' },
    );
    assert.equal((await run('old')).ok, false);
    assert.deepEqual(steps, ['charge', `fetch ${google('old')}`, `fetch ${CDN}`]);
  });
});

describe('demoSkipsVenuePhoto', () => {
  const byPlaceId = { photoUrl: null, googlePlaceId: 'place-1' };
  const byName = { photoUrl: 'places/1/photos/2', googlePlaceId: null };
  const ticketmaster = { photoUrl: 'https://s1.ticketm.net/a.jpg', googlePlaceId: 'place-1' };

  it('skips Google photos for the demo account', () => {
    assert.equal(demoSkipsVenuePhoto(DEMO_USER_ID, byPlaceId), true);
    assert.equal(demoSkipsVenuePhoto(DEMO_USER_ID, byName), true);
  });

  it('leaves the demo its free pictures, and everyone else every photo', () => {
    assert.equal(demoSkipsVenuePhoto(DEMO_USER_ID, ticketmaster), false);
    for (const venue of [byPlaceId, byName, ticketmaster]) {
      assert.equal(demoSkipsVenuePhoto('user-1', venue), false);
    }
  });
});

describe('venuePhotoSrc', () => {
  it('omits proxy URL for Google-backed venues in demo mode', () => {
    assert.equal(
      venuePhotoSrc({ id: 'v1', photoUrl: null, googlePlaceId: 'place-1' }, true),
      null,
    );
    assert.equal(
      venuePhotoSrc({ id: 'v2', photoUrl: 'places/1/photos/2', googlePlaceId: null }, true),
      null,
    );
  });

  it('keeps free http photos in demo mode and all photos for signed-in users', () => {
    assert.equal(
      venuePhotoSrc({ id: 'v3', photoUrl: 'https://s1.ticketm.net/a.jpg', googlePlaceId: 'place-1' }, true),
      '/api/venue-photo/v3',
    );
    assert.equal(
      venuePhotoSrc({ id: 'v1', photoUrl: null, googlePlaceId: 'place-1' }, false),
      '/api/venue-photo/v1',
    );
    assert.equal(
      venuePhotoSrc({ id: 'v4', photoUrl: null, googlePlaceId: null }, false),
      null,
    );
  });
});

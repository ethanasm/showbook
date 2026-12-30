/**
 * "Download your data" against a real database: what it holds, whose it is,
 * and that no secret gets in. `build-account-export.test.ts` checks that no
 * table is forgotten. Run with `pnpm test:integration`.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  accounts,
  announcements,
  db,
  emailForwardingAddresses,
  emailImports,
  inArray,
  mcpOauthClients,
  mcpOauthGrants,
  mediaAssetPerformers,
  mediaAssets,
  performers,
  pgClient,
  predictionSnapshots,
  showAnnouncementLinks,
  showPerformers,
  shows,
  userDigestEntries,
  userPerformerNames,
  userSpotifyTokens,
  users,
  userVenueNames,
  venues,
} from '@showbook/db';
import { buildAccountExport } from '../../lib/build-account-export';

const RUN = `export-${Date.now().toString(36)}`;
const ME = `${RUN}-me`;
const OTHER = `${RUN}-other`;
const NEW = `${RUN}-new`;
const savedEnv = { ...process.env };
const ids = { venues: [] as string[], performers: [] as string[], announcements: [] as string[] };

async function venue(name: string): Promise<string> {
  const [row] = await db.insert(venues).values({ name: `${RUN} ${name}`, city: 'X', country: 'US' }).returning();
  ids.venues.push(row!.id);
  return row!.id;
}
async function performer(name: string): Promise<string> {
  const [row] = await db.insert(performers).values({ name: `${RUN} ${name}` }).returning();
  ids.performers.push(row!.id);
  return row!.id;
}

/** The same data for each user, marked with whose it is. */
async function fill(userId: string): Promise<void> {
  const [club, hall, singer, band] = [
    await venue(`${userId} club`),
    await venue(`${userId} hall`),
    await performer(`${userId} singer`),
    await performer(`${userId} band`),
  ];
  await db.insert(accounts).values({
    userId, type: 'oidc', provider: 'google', providerAccountId: `${userId}-google`,
    refresh_token: 'SECRET-refresh', access_token: 'SECRET-access', id_token: 'SECRET-id',
  });
  const [show] = await db
    .insert(shows)
    .values({ userId, kind: 'concert', state: 'past', venueId: club, date: '2026-01-02', notes: `${userId} notes` })
    .returning();
  await db.insert(showPerformers).values({ showId: show!.id, performerId: singer, role: 'headliner', sortOrder: 0 });
  // Renamed, but on none of their shows.
  await db.insert(userVenueNames).values({ userId, venueId: hall, customName: `${userId} my hall` });
  await db.insert(userPerformerNames).values({ userId, performerId: band, customName: `${userId} my band` });
  const [asset] = await db
    .insert(mediaAssets)
    .values({ userId, showId: show!.id, mediaType: 'photo', storageKey: `${userId}/p`, mimeType: 'image/jpeg', bytes: 1 })
    .returning();
  await db.insert(mediaAssetPerformers).values({ assetId: asset!.id, performerId: singer });
  await db.insert(emailForwardingAddresses).values({ userId, token: `${userId}-token` });
  await db.insert(emailImports).values({
    userId,
    messageKey: 'k',
    status: 'pending',
    ticket: {
      headliner: `${userId} ticket`, production_name: null, venue_name: null, venue_city: null, venue_state: null,
      date: null, seat: null, price: null, ticket_count: null, kind_hint: null, confidence: 'low',
    },
  });
  await db.insert(mcpOauthClients).values({ id: `${userId}-client`, name: `${userId} assistant`, redirectUris: [] });
  await db.insert(mcpOauthGrants).values({ userId, clientId: `${userId}-client` });
  const [ann] = await db
    .insert(announcements)
    .values({
      venueId: hall, kind: 'concert', headliner: `${userId} announced`, showDate: '2030-01-01',
      onSaleStatus: 'announced', source: 'manual',
    })
    .returning();
  ids.announcements.push(ann!.id);
  await db.insert(userDigestEntries).values({ userId, announcementId: ann!.id, reason: 'venue', position: 0 });
  await db.insert(showAnnouncementLinks).values({ showId: show!.id, announcementId: ann!.id });
  await db.insert(predictionSnapshots).values({
    performerId: singer, showId: show!.id, targetDate: '2026-01-02', servedToUserId: userId,
    corpusSignature: 's', predictionJson: {},
  });
}

describe('buildAccountExport', { skip: !process.env.DATABASE_URL }, () => {
  before(async () => {
    process.env.INBOUND_EMAIL_DOMAIN = 'in.example.test';
    process.env.INBOUND_EMAIL_SECRET = 'x'.repeat(40);
    await db.insert(users).values(
      [ME, OTHER, NEW].map((id) => ({ id, email: `${id}@example.test`, name: id, image: 'https://example.test/a.png', stripeCustomerId: `cus_${id}` })),
    );
    await fill(ME);
    await fill(OTHER);
  });

  after(async () => {
    process.env = savedEnv;
    await db.delete(users).where(inArray(users.id, [ME, OTHER, NEW]));
    await db.delete(mcpOauthClients).where(inArray(mcpOauthClients.id, [`${ME}-client`, `${OTHER}-client`]));
    await db.delete(announcements).where(inArray(announcements.id, ids.announcements));
    await db.delete(performers).where(inArray(performers.id, ids.performers));
    await db.delete(venues).where(inArray(venues.id, ids.venues));
    await pgClient.end({ timeout: 5 });
  });

  it('holds what the user made and what we keep about them', async () => {
    const out = await buildAccountExport(ME);
    assert.equal(out.user.image, 'https://example.test/a.png');
    assert.equal(out.user.stripeCustomerId, `cus_${ME}`);
    assert.deepEqual(out.signIns, [{ provider: 'google', accountId: `${ME}-google`, scope: null }]);
    assert.equal(out.shows[0]!.notes, `${ME} notes`);
    assert.equal(out.venueNames[0]!.customName, `${ME} my hall`);
    assert.equal(out.performerNames[0]!.customName, `${ME} my band`);
    assert.equal(out.mediaPerformers.length, 1);
    assert.match(out.emailForwarding!.address!, new RegExp(`${ME}-token@in\\.example\\.test$`));
    assert.equal(out.forwardedEmails[0]!.ticket!.headliner, `${ME} ticket`);
    assert.equal(out.connectedAssistants[0]!.name, `${ME} assistant`);
    assert.equal(out.newForYou[0]!.headliner, `${ME} announced`);
    assert.equal(out.showAnnouncements[0]!.headliner, `${ME} announced`);
    assert.equal(out.predictedSetlistsSeen.length, 1);
    // Venues and artists that are only renamed are named too.
    assert.deepEqual(out.venues.map((v) => v.name).sort(), [`${RUN} ${ME} club`, `${RUN} ${ME} hall`]);
    assert.deepEqual(out.performers.map((p) => p.name).sort(), [`${RUN} ${ME} band`, `${RUN} ${ME} singer`]);
  });

  it("holds no secrets and nothing of anyone else's", async () => {
    await db.insert(userSpotifyTokens).values({
      userId: ME, accessTokenEnc: 'SECRET-a', refreshTokenEnc: 'SECRET-r', scope: 's',
      expiresAt: new Date(), spotifyUserId: 'me-there', displayName: 'Me',
    });
    const out = await buildAccountExport(ME);
    assert.equal((out.integrations.spotify as { accountId?: string }).accountId, 'me-there');
    const text = JSON.stringify(out);
    assert.doesNotMatch(text, /SECRET/);
    assert.ok(!text.includes(OTHER));
  });

  it('works for a brand new account', async () => {
    const out = await buildAccountExport(NEW);
    assert.deepEqual(out.shows, []);
    assert.equal(out.emailForwarding, null);
    assert.doesNotMatch(JSON.stringify(out), /spotify/i);
  });
});

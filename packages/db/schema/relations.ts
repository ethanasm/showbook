import { relations } from 'drizzle-orm';
import { users } from './users';
import { venues } from './venues';
import { performers } from './performers';
import { shows, showPerformers } from './shows';
import { announcements, showAnnouncementLinks } from './announcements';
import { userVenueFollows, userPerformerFollows } from './follows';
import { userVenueNames } from './user-venue-names';
import { userPerformerNames } from './user-performer-names';
import { userRegions } from './regions';
import { enrichmentQueue } from './enrichment';
import { userPreferences } from './preferences';
import { venueScrapeRuns } from './scrape-runs';
import { mediaAssets, mediaAssetPerformers } from './media';

// ── User relations ──────────────────────────────────────────────────
export const usersRelations = relations(users, ({ many, one }) => ({
  shows: many(shows),
  venueFollows: many(userVenueFollows),
  performerFollows: many(userPerformerFollows),
  regions: many(userRegions),
  preferences: one(userPreferences),
  mediaAssets: many(mediaAssets),
}));

// ── Venue relations ─────────────────────────────────────────────────
export const venuesRelations = relations(venues, ({ many }) => ({
  shows: many(shows),
  announcements: many(announcements),
  followers: many(userVenueFollows),
  scrapeRuns: many(venueScrapeRuns),
}));

export const venueScrapeRunsRelations = relations(
  venueScrapeRuns,
  ({ one }) => ({
    venue: one(venues, {
      fields: [venueScrapeRuns.venueId],
      references: [venues.id],
    }),
  })
);

// ── Performer relations ─────────────────────────────────────────────
export const performersRelations = relations(performers, ({ many }) => ({
  showPerformers: many(showPerformers),
  followers: many(userPerformerFollows),
  mediaAssetPerformers: many(mediaAssetPerformers),
}));

// ── Show relations ──────────────────────────────────────────────────
export const showsRelations = relations(shows, ({ one, many }) => ({
  user: one(users, {
    fields: [shows.userId],
    references: [users.id],
  }),
  venue: one(venues, {
    fields: [shows.venueId],
    references: [venues.id],
  }),
  showPerformers: many(showPerformers),
  announcementLinks: many(showAnnouncementLinks),
  enrichmentQueue: many(enrichmentQueue),
  mediaAssets: many(mediaAssets),
}));

// ── Media relations ─────────────────────────────────────────────────
export const mediaAssetsRelations = relations(mediaAssets, ({ one, many }) => ({
  user: one(users, {
    fields: [mediaAssets.userId],
    references: [users.id],
  }),
  show: one(shows, {
    fields: [mediaAssets.showId],
    references: [shows.id],
  }),
  mediaAssetPerformers: many(mediaAssetPerformers),
}));

export const mediaAssetPerformersRelations = relations(
  mediaAssetPerformers,
  ({ one }) => ({
    asset: one(mediaAssets, {
      fields: [mediaAssetPerformers.assetId],
      references: [mediaAssets.id],
    }),
    performer: one(performers, {
      fields: [mediaAssetPerformers.performerId],
      references: [performers.id],
    }),
  }),
);

// ── ShowPerformer relations ─────────────────────────────────────────
export const showPerformersRelations = relations(
  showPerformers,
  ({ one }) => ({
    show: one(shows, {
      fields: [showPerformers.showId],
      references: [shows.id],
    }),
    performer: one(performers, {
      fields: [showPerformers.performerId],
      references: [performers.id],
    }),
  })
);

// ── Announcement relations ──────────────────────────────────────────
export const announcementsRelations = relations(
  announcements,
  ({ one, many }) => ({
    venue: one(venues, {
      fields: [announcements.venueId],
      references: [venues.id],
    }),
    headlinerPerformer: one(performers, {
      fields: [announcements.headlinerPerformerId],
      references: [performers.id],
    }),
    showLinks: many(showAnnouncementLinks),
  })
);

// ── ShowAnnouncementLink relations ──────────────────────────────────
export const showAnnouncementLinksRelations = relations(
  showAnnouncementLinks,
  ({ one }) => ({
    show: one(shows, {
      fields: [showAnnouncementLinks.showId],
      references: [shows.id],
    }),
    announcement: one(announcements, {
      fields: [showAnnouncementLinks.announcementId],
      references: [announcements.id],
    }),
  })
);

// ── Follow relations ────────────────────────────────────────────────
export const userVenueFollowsRelations = relations(
  userVenueFollows,
  ({ one }) => ({
    user: one(users, {
      fields: [userVenueFollows.userId],
      references: [users.id],
    }),
    venue: one(venues, {
      fields: [userVenueFollows.venueId],
      references: [venues.id],
    }),
  })
);

export const userVenueNamesRelations = relations(
  userVenueNames,
  ({ one }) => ({
    user: one(users, {
      fields: [userVenueNames.userId],
      references: [users.id],
    }),
    venue: one(venues, {
      fields: [userVenueNames.venueId],
      references: [venues.id],
    }),
  })
);

export const userPerformerNamesRelations = relations(
  userPerformerNames,
  ({ one }) => ({
    user: one(users, {
      fields: [userPerformerNames.userId],
      references: [users.id],
    }),
    performer: one(performers, {
      fields: [userPerformerNames.performerId],
      references: [performers.id],
    }),
  })
);

export const userPerformerFollowsRelations = relations(
  userPerformerFollows,
  ({ one }) => ({
    user: one(users, {
      fields: [userPerformerFollows.userId],
      references: [users.id],
    }),
    performer: one(performers, {
      fields: [userPerformerFollows.performerId],
      references: [performers.id],
    }),
  })
);

// ── Region relations ────────────────────────────────────────────────
export const userRegionsRelations = relations(userRegions, ({ one }) => ({
  user: one(users, {
    fields: [userRegions.userId],
    references: [users.id],
  }),
}));

// ── Enrichment queue relations ──────────────────────────────────────
export const enrichmentQueueRelations = relations(
  enrichmentQueue,
  ({ one }) => ({
    show: one(shows, {
      fields: [enrichmentQueue.showId],
      references: [shows.id],
    }),
  })
);

// ── Preferences relations ───────────────────────────────────────────
export const userPreferencesRelations = relations(
  userPreferences,
  ({ one }) => ({
    user: one(users, {
      fields: [userPreferences.userId],
      references: [users.id],
    }),
  })
);

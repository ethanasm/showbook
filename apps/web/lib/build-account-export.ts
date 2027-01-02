import { eq, getTableColumns, inArray } from "drizzle-orm";
import { forwardingAddress, inboundEmailConfig } from "@showbook/api";
import {
  accounts,
  announcements,
  db,
  emailForwardingAddresses,
  emailImports,
  mcpOauthClients,
  mcpOauthGrants,
  mediaAssetPerformers,
  mediaAssets,
  performers,
  predictionSnapshots,
  showAnnouncementLinks,
  showAppleMusicPlaylists,
  showPerformers,
  showSpotifyPlaylists,
  pushDevices,
  pushNotifications,
  performanceSales,
  saleReminders,
  calendarFeeds,
  showChanges,
  showSchedules,
  showNotices,
  showPasses,
  showPlans,
  showPassUses,
  shows,
  userActivityDays,
  userAppleMusicSkippedArtists,
  userAppleMusicTokens,
  userDigestEntries,
  userPerformerFollows,
  userPerformerNames,
  userPreferences,
  userRegions,
  userSpotifySkippedArtists,
  userSpotifyTokens,
  userSubscriptions,
  userVenueFollows,
  userVenueNames,
  users,
  venueListingSuggestions,
  venues,
} from "@showbook/db";
import { hasSpotifyData, withoutSpotifyFields } from "./account-export";

/**
 * Everything the database holds about one user, for "Download your data".
 *
 * `build-account-export.test.ts` fails when a table or a `users` column that
 * belongs to a user is neither read here nor listed there with a reason.
 */
export async function buildAccountExport(userId: string) {
  // Walk the user-owned tables. Sequential awaits are fine here — a
  // typical user has < 1 k shows and a handful of follows; even at
  // the upper end this completes in a few hundred ms. Parallelising
  // would just add Promise.all noise without moving p95.
  const userShows = await db
    .select()
    .from(shows)
    .where(eq(shows.userId, userId));

  const showIds = userShows.map((s) => s.id);
  const showPerformerRows =
    showIds.length === 0
      ? []
      : await db
          .select()
          .from(showPerformers)
          .where(inArray(showPerformers.showId, showIds));

  const media = await db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.userId, userId));

  const venueFollows = await db
    .select()
    .from(userVenueFollows)
    .where(eq(userVenueFollows.userId, userId));

  const performerFollows = await db
    .select()
    .from(userPerformerFollows)
    .where(eq(userPerformerFollows.userId, userId));

  const regions = await db
    .select()
    .from(userRegions)
    .where(eq(userRegions.userId, userId));

  const prefsRows = await db
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1);

  const playlists = await db
    .select()
    .from(showSpotifyPlaylists)
    .where(eq(showSpotifyPlaylists.userId, userId));

  const spotifySkippedArtists = await db
    .select({
      spotifyArtistId: userSpotifySkippedArtists.spotifyArtistId,
      skippedAt: userSpotifySkippedArtists.skippedAt,
    })
    .from(userSpotifySkippedArtists)
    .where(eq(userSpotifySkippedArtists.userId, userId));

  // Tokens are never shipped, not even encrypted: only that the service is
  // connected, and as whom.
  const [spotifyToken] = await db
    .select({
      accountId: userSpotifyTokens.spotifyUserId,
      displayName: userSpotifyTokens.displayName,
      plan: userSpotifyTokens.product,
      scope: userSpotifyTokens.scope,
      revokedAt: userSpotifyTokens.revokedAt,
      revokedReason: userSpotifyTokens.revokedReason,
      connectedAt: userSpotifyTokens.createdAt,
      updatedAt: userSpotifyTokens.updatedAt,
      lastUsedAt: userSpotifyTokens.lastUsedAt,
    })
    .from(userSpotifyTokens)
    .where(eq(userSpotifyTokens.userId, userId))
    .limit(1);

  const appleMusicPlaylists = await db
    .select()
    .from(showAppleMusicPlaylists)
    .where(eq(showAppleMusicPlaylists.userId, userId));
  const appleMusicSkippedArtists = await db
    .select({
      artistName: userAppleMusicSkippedArtists.artistName,
      skippedAt: userAppleMusicSkippedArtists.skippedAt,
    })
    .from(userAppleMusicSkippedArtists)
    .where(eq(userAppleMusicSkippedArtists.userId, userId));
  const [appleMusicToken] = await db
    .select({
      country: userAppleMusicTokens.storefront,
      connectedAt: userAppleMusicTokens.createdAt,
      updatedAt: userAppleMusicTokens.updatedAt,
    })
    .from(userAppleMusicTokens)
    .where(eq(userAppleMusicTokens.userId, userId))
    .limit(1);
  const activeDays = await db
    .select({ day: userActivityDays.day })
    .from(userActivityDays)
    .where(eq(userActivityDays.userId, userId))
    .orderBy(userActivityDays.day);
  const subscriptions = await db
    .select({
      store: userSubscriptions.store,
      productId: userSubscriptions.productId,
      isTrial: userSubscriptions.isTrial,
      periodStartedAt: userSubscriptions.periodStartedAt,
      expiresAt: userSubscriptions.expiresAt,
      paymentFailedAt: userSubscriptions.paymentFailedAt,
      remindedFor: userSubscriptions.remindedFor,
      billedIn: userSubscriptions.billedIn,
      refundedIds: userSubscriptions.refundedIds,
      willRenew: userSubscriptions.willRenew,
      sandbox: userSubscriptions.sandbox,
    })
    .from(userSubscriptions)
    .where(eq(userSubscriptions.userId, userId));
  const [account] = await db
    .select({
      email: users.email,
      emailVerified: users.emailVerified,
      name: users.name,
      image: users.image,
      createdAt: users.createdAt,
      approved: users.approved,
      gmailEnabled: users.gmailEnabled,
      spotify: users.spotifyOn,
      appleMusic: users.appleMusicOn,
      spotifyEnabled: users.spotifyEnabled,
      spotifyYearPlaylists: users.spotifyYearPlaylists,
      stripeCustomerId: users.stripeCustomerId,
      checkoutStartedAt: users.checkoutStartedAt,
      billingCheckedAt: users.billingCheckedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const signIns = await db
    .select({
      provider: accounts.provider,
      accountId: accounts.providerAccountId,
      scope: accounts.scope,
    })
    .from(accounts)
    .where(eq(accounts.userId, userId));

  const venueNames = await db
    .select()
    .from(userVenueNames)
    .where(eq(userVenueNames.userId, userId));
  const performerNames = await db
    .select()
    .from(userPerformerNames)
    .where(eq(userPerformerNames.userId, userId));

  const mediaPerformers = await db
    .select({
      assetId: mediaAssetPerformers.assetId,
      performerId: mediaAssetPerformers.performerId,
    })
    .from(mediaAssetPerformers)
    .innerJoin(mediaAssets, eq(mediaAssets.id, mediaAssetPerformers.assetId))
    .where(eq(mediaAssets.userId, userId));

  const [forwarding] = await db
    .select()
    .from(emailForwardingAddresses)
    .where(eq(emailForwardingAddresses.userId, userId))
    .limit(1);
  const inbound = inboundEmailConfig();
  const forwardedEmails = await db
    .select({
      receivedAt: emailImports.receivedAt,
      outcome: emailImports.status,
      ticket: emailImports.ticket,
      update: emailImports.update,
      confirmation: emailImports.confirmation,
      showId: emailImports.showId,
      resolvedAt: emailImports.resolvedAt,
    })
    .from(emailImports)
    .where(eq(emailImports.userId, userId))
    .orderBy(emailImports.receivedAt);

  const connectedAssistants = await db
    .select({
      name: mcpOauthClients.name,
      connectedAt: mcpOauthGrants.createdAt,
      lastUsedAt: mcpOauthGrants.lastUsedAt,
      disconnectedAt: mcpOauthGrants.revokedAt,
    })
    .from(mcpOauthGrants)
    .innerJoin(mcpOauthClients, eq(mcpOauthClients.id, mcpOauthGrants.clientId))
    .where(eq(mcpOauthGrants.userId, userId));

  const announcement = {
    headliner: announcements.headliner,
    productionName: announcements.productionName,
    showDate: announcements.showDate,
    venueId: announcements.venueId,
  };
  const newForYou = await db
    .select({
      ...announcement,
      reason: userDigestEntries.reason,
      onSaleSoon: userDigestEntries.onSaleSoon,
    })
    .from(userDigestEntries)
    .innerJoin(announcements, eq(announcements.id, userDigestEntries.announcementId))
    .where(eq(userDigestEntries.userId, userId))
    .orderBy(userDigestEntries.position);
  const showAnnouncements = await db
    .select({ showId: showAnnouncementLinks.showId, ...announcement })
    .from(showAnnouncementLinks)
    .innerJoin(shows, eq(shows.id, showAnnouncementLinks.showId))
    .innerJoin(announcements, eq(announcements.id, showAnnouncementLinks.announcementId))
    .where(eq(shows.userId, userId));

  // Which predicted setlists they were shown. The prediction itself is about
  // the artist, not them.
  const predictedSetlistsSeen = await db
    .select({
      performerId: predictionSnapshots.performerId,
      showId: predictionSnapshots.showId,
      date: predictionSnapshots.targetDate,
      seenAt: predictionSnapshots.createdAt,
    })
    .from(predictionSnapshots)
    .where(eq(predictionSnapshots.servedToUserId, userId))
    .orderBy(predictionSnapshots.createdAt);

  const [pass] = await db
    .select({
      showId: showPasses.showId,
      claimedAt: showPasses.claimedAt,
      lastDay: showPasses.lastDay,
      ticketedAt: showPasses.ticketedAt,
    })
    .from(showPasses)
    .where(eq(showPasses.userId, userId));
  const passReads = await db
    .select({ kind: showPassUses.kind, readAt: showPassUses.createdAt })
    .from(showPassUses)
    .where(eq(showPassUses.userId, userId))
    .orderBy(showPassUses.createdAt);

  const phones = await db
    .select({
      signedInAt: pushDevices.createdAt,
      lastSeenAt: pushDevices.updatedAt,
      testBuild: pushDevices.sandbox,
    })
    .from(pushDevices)
    .where(eq(pushDevices.userId, userId));
  const notifications = await db
    .select({
      about: pushNotifications.kind,
      showId: pushNotifications.showId,
      sendAt: pushNotifications.sendAt,
      expiresAt: pushNotifications.expiresAt,
      outcome: pushNotifications.status,
      reason: pushNotifications.reason,
      queuedAt: pushNotifications.createdAt,
      finishedAt: pushNotifications.finishedAt,
    })
    .from(pushNotifications)
    .where(eq(pushNotifications.userId, userId))
    .orderBy(pushNotifications.sendAt);
  const ticketSaleReminders = await db
    .select({
      showId: saleReminders.showId,
      sale: performanceSales.kind,
      name: performanceSales.name,
      opensAt: performanceSales.startsAt,
      minutesBefore: saleReminders.minutesBefore,
      setAt: saleReminders.createdAt,
    })
    .from(saleReminders)
    .innerJoin(shows, eq(shows.id, saleReminders.showId))
    .innerJoin(performanceSales, eq(performanceSales.id, saleReminders.saleId))
    .where(eq(shows.userId, userId))
    .orderBy(saleReminders.createdAt);

  const scheduleChanges = await db
    .select({
      showId: showChanges.showId,
      change: showChanges.kind,
      source: showChanges.source,
      fromStatus: showChanges.fromStatus,
      fromDate: showChanges.fromDate,
      fromTime: showChanges.fromTime,
      fromVenueId: showChanges.fromVenueId,
      fromVenueName: showChanges.fromVenueName,
      toDate: showChanges.toDate,
      toTime: showChanges.toTime,
      toVenueId: showChanges.toVenueId,
      timeZone: showChanges.timeZone,
      checkedAt: showChanges.checkedAt,
      passRestored: showChanges.passRestored,
      acknowledgedAt: showChanges.seenAt,
    })
    .from(showChanges)
    .innerJoin(shows, eq(shows.id, showChanges.showId))
    .where(eq(shows.userId, userId))
    .orderBy(showChanges.createdAt);
  const showDetails = await db
    .select({
      showId: showSchedules.showId,
      date: showSchedules.forDate,
      status: showSchedules.status,
      startTime: showSchedules.startTime,
      timeZone: showSchedules.timeZone,
      refundDeadline: showSchedules.refundDate,
      refundTime: showSchedules.refundTime,
      refundZone: showSchedules.refundZone,
      refundLink: showSchedules.refundUrl,
      refundReminder: showSchedules.refundReminder,
      checkDeliveryOn: showSchedules.deliveryDate,
      inCalendarSince: showSchedules.calendarChangedAt,
    })
    .from(showSchedules)
    .innerJoin(shows, eq(shows.id, showSchedules.showId))
    .where(eq(shows.userId, userId));
  // The address is a key, so the file only says that there is one.
  const [privateCalendar] = await db
    .select({ createdAt: calendarFeeds.createdAt })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, userId));
  const showAlerts = await db
    .select({
      kind: showNotices.kind,
      because: showNotices.reasons,
      title: showNotices.title,
      venueId: showNotices.venueId,
      performerIds: showNotices.performerIds,
      dates: showNotices.dates,
      foundAt: showNotices.createdAt,
    })
    .from(showNotices)
    .where(eq(showNotices.userId, userId))
    .orderBy(showNotices.createdAt);

  const suggestedListings = await db
    .select({
      venueId: venueListingSuggestions.venueId,
      venue: venueListingSuggestions.venueName,
      url: venueListingSuggestions.url,
      suggestedAt: venueListingSuggestions.createdAt,
    })
    .from(venueListingSuggestions)
    .where(eq(venueListingSuggestions.userId, userId))
    .orderBy(venueListingSuggestions.createdAt);

  const showPlanRows = await db
    .select({
      showId: showPlans.showId,
      forDate: showPlans.forDate,
      doorsTime: showPlans.doorsTime,
      endsTime: showPlans.endsTime,
      entrance: showPlans.entrance,
      entryNotes: showPlans.entryNotes,
      updatedAt: showPlans.updatedAt,
    })
    .from(showPlans)
    .innerJoin(shows, eq(shows.id, showPlans.showId))
    .where(eq(shows.userId, userId));

  // Everything above names venues and artists by id, so include those rows:
  // the file has to make sense on its own.
  const venueIds = unique([
    userShows,
    venueFollows,
    venueNames,
    newForYou,
    showAnnouncements,
    scheduleChanges.flatMap((c) => [{ venueId: c.fromVenueId }, { venueId: c.toVenueId }]),
    showAlerts,
    suggestedListings,
  ].flatMap((rows) => rows.map((r) => r.venueId)));
  // How the operator has the venue's website read, and who took its photo, are
  // not about the user.
  const { scrapeConfig: _, photoCredit: _credit, ...venueColumns } = getTableColumns(venues);
  const venueRows =
    venueIds.length === 0
      ? []
      : await db.select(venueColumns).from(venues).where(inArray(venues.id, venueIds));
  const performerIds = unique([
    showPerformerRows,
    performerFollows,
    performerNames,
    mediaPerformers,
    predictedSetlistsSeen,
    showAlerts.flatMap((alert) => alert.performerIds.map((performerId) => ({ performerId }))),
  ].flatMap((rows) => rows.map((r) => r.performerId)));
  const performerRows =
    performerIds.length === 0
      ? []
      : await db.select().from(performers).where(inArray(performers.id, performerIds));

  const full = {
    exportedAt: new Date().toISOString(),
    schemaVersion: 1,
    user: {
      id: userId,
      email: account?.email ?? null,
      name: account?.name ?? null,
      image: account?.image ?? null,
      emailVerified: account?.emailVerified ?? null,
      createdAt: account?.createdAt ?? null,
      approved: account?.approved ?? null,
      gmailEnabled: account?.gmailEnabled ?? null,
      spotifyEnabled: account?.spotifyEnabled ?? null,
      stripeCustomerId: account?.stripeCustomerId ?? null,
      checkoutStartedAt: account?.checkoutStartedAt ?? null,
      billingCheckedAt: account?.billingCheckedAt ?? null,
    },
    signIns,
    shows: userShows,
    showPerformers: showPerformerRows,
    ...(showPlanRows.length > 0 ? { showPlans: showPlanRows } : {}),
    showAnnouncements,
    venues: venueRows,
    performers: performerRows,
    media,
    mediaPerformers,
    venueFollows,
    performerFollows,
    venueNames,
    performerNames,
    regions,
    preferences: prefsRows[0] ?? null,
    newForYou,
    predictedSetlistsSeen,
    activeDays: activeDays.map((r) => r.day),
    ...(subscriptions.length > 0 ? { subscriptions } : {}),
    ...(pass ? { showPass: { ...pass, reads: passReads } } : {}),
    ...(phones.length + notifications.length > 0 ? { phones, notifications } : {}),
    ...(ticketSaleReminders.length > 0 ? { ticketSaleReminders } : {}),
    ...(scheduleChanges.length > 0 ? { scheduleChanges } : {}),
    ...(showDetails.length > 0 ? { showDetails } : {}),
    ...(privateCalendar ? { privateCalendar } : {}),
    ...(showAlerts.length > 0 ? { showAlerts } : {}),
    ...(suggestedListings.length > 0 ? { suggestedListings } : {}),
    emailForwarding: forwarding
      ? {
          address: inbound ? forwardingAddress(forwarding.token, inbound) : null,
          createdAt: forwarding.createdAt,
          addressChangedAt: forwarding.rotatedAt,
        }
      : null,
    forwardedEmails,
    connectedAssistants,
    spotifyPlaylists: playlists,
    spotifyYearPlaylists: account?.spotifyYearPlaylists ?? null,
    spotifySkippedArtists,
    appleMusicPlaylists,
    appleMusicSkippedArtists,
    musicServices: account
      ? { spotify: account.spotify, appleMusic: account.appleMusic }
      : null,
    integrations: {
      spotify: spotifyToken ? { connected: true, ...spotifyToken } : { connected: false },
      appleMusic: appleMusicToken
        ? { connected: true, ...appleMusicToken }
        : { connected: false },
    },
  };

  return account?.spotifyEnabled || hasSpotifyData(full) ? full : withoutSpotifyFields(full);
}

function unique(ids: (string | null)[]): string[] {
  return [...new Set(ids.filter((id) => id !== null))];
}

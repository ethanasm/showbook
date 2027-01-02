/**
 * Venue-follow typeahead body rendered inside the Discover add sheet.
 *
 * Mirrors `apps/web/components/VenueSearchModal.tsx`:
 *   - Debounced input (250 ms, ≥ 2 chars to fire).
 *   - Parallel local + Google Places suggestions via
 *     `useVenueSearch`. Local hits surface first; Places hits sit
 *     under a "From Google Places" sub-header.
 *   - Tap a row → follow. Places hits go through
 *     `venues.createFromPlace` → `venues.follow`; local hits go
 *     straight to `venues.follow` (outbox-queued).
 */

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Plus, Search } from '@/lib/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useNetwork } from '@/lib/network';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { FollowLimitSheet } from '../alerts/FollowLimitSheet';
import { askFollowLimit } from '@/lib/follow-limit';
import { isTerminal } from '@/lib/write-errors';
import { runOptimisticMutation } from '@/lib/mutations';
import { cacheSession, getCacheOutbox, invalidateDiscoverFeeds } from '@/lib/cache';
import { useVenueSearch } from '@/lib/useVenueSearch';
import { newPlacesSessionToken } from '@/lib/places-token';
import { getDailyLimit } from '@/lib/daily-limit';
import { DailyLimitNotice } from '../DailyLimitNotice';
import { useDebouncedValue } from '@showbook/shared/hooks';
import { entityLimitReachedHint } from '@showbook/shared';
import type { VenueSuggestion } from '../VenueTypeahead';

export function FollowVenueSheetBody({
  onFollowed,
  onClose,
  atCap = false,
}: {
  /** Called with the followed venue's id after a successful follow lands
   *  so the parent can dismiss the sheet and select the new chip. The
   *  sheet stays mounted on cancel to preserve in-flight state. */
  onFollowed: (venueId: string) => void;
  onClose: () => void;
  /** When true the user is at the followed-venue cap: the search UI is
   *  replaced by a persistent cap message, mirroring the region sheet. */
  atCap?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const network = useNetwork();
  const { showToast } = useFeedback();

  const venueSearch = useVenueSearch(utils.client, { mintToken: newPlacesSessionToken });
  const [query, setQuery] = React.useState('');
  const debounced = useDebouncedValue(query, 250);
  const [pending, setPending] = React.useState(false);

  // Depend on the stable `runSearch` callback, NOT the whole
  // `venueSearch` object. `venueSearch` is a useMemo keyed on
  // `suggestions` + `loading`, so its identity changes every time a
  // search toggles loading / sets results — depending on it here made
  // the effect re-fire after each search, looping runSearch forever
  // (the "Searching… ↔ No venues found" flicker even after the user
  // stopped typing). `runSearch` is memoized on the tRPC client alone.
  const { runSearch, resetSession } = venueSearch;
  React.useEffect(() => {
    const trimmed = debounced.trim();
    if (trimmed.length < 2) return;
    runSearch(trimmed);
  }, [debounced, runSearch]);
  // An emptied box ends the Places session; the next search starts its own.
  React.useEffect(() => {
    if (query.trim().length === 0) resetSession();
  }, [query, resetSession]);

  const localSuggestions = venueSearch.suggestions.filter((s) => !s.placeId);
  const placesSuggestions = venueSearch.suggestions.filter((s) => Boolean(s.placeId));

  const followVenue = React.useCallback(
    async (venueId: string, displayName: string) => {
      type FollowedCache = { id: string; name?: string }[] | undefined;
      const followedKey = ['mobile', 'venues', 'followed'];
      try {
        await runOptimisticMutation({
          mutation: 'venues.follow',
          input: { venueId },
          outbox: getCacheOutbox(),
          call: (input) => utils.client.venues.follow.mutate(input),
          optimistic: {
            snapshot: () => ({
              followed: queryClient.getQueryData<FollowedCache>(followedKey),
            }),
            apply: () => {
              queryClient.setQueryData<FollowedCache>(followedKey, (prev) => {
                const list = prev ?? [];
                if (list.some((v) => v.id === venueId)) return list;
                return [...list, { id: venueId, name: displayName }];
              });
            },
            rollback: (snap) => {
              queryClient.setQueryData(followedKey, snap.followed);
            },
          },
          reconcile: () => {
            void utils.venues.list.invalidate();
            // The Discover tab reads feeds / followed-lists / ingestStatus
            // under `['mobile', …]` keys, not these tRPC-native ones —
            // fan out across them so the just-followed venue appears and
            // the scoped ingest poll arms without a pull-to-refresh.
            invalidateDiscoverFeeds(queryClient);
          },
        });
        showToast({ kind: 'success', text: `Following ${displayName}` });
        onFollowed(venueId);
      } catch (err) {
        const asked = await askFollowLimit(err, (replacing) =>
          utils.client.venues.follow.mutate({ venueId, replacing }),
        );
        if (asked) {
          onFollowed(venueId);
        } else if (asked === null) {
          showToast(
            isTerminal(err)
              ? { kind: 'error', text: toUserMessage(err, `Couldn't follow ${displayName}. Try again.`) }
              : { kind: 'info', text: "We'll follow when you're back online." },
          );
        }
      }
    },
    [queryClient, utils, showToast, onFollowed],
  );

  const onPick = React.useCallback(
    async (suggestion: VenueSuggestion) => {
      if (pending) return;
      setPending(true);
      try {
        let venueId = suggestion.id;
        let displayName = suggestion.name;
        if (suggestion.placeId) {
          // Materializing a Google Places hit needs the network — both
          // the createFromPlace mutation (geocode + insert) and the
          // follow that chases it. We surface the error and bail rather
          // than queuing a half-done state.
          const session = cacheSession();
          const created = await venueSearch.resolvePlace(suggestion.placeId, suggestion.name);
          // They signed out meanwhile. Don't follow it as the next person.
          if (cacheSession() !== session) return;
          venueId = created.id;
          displayName = created.name;
        }
        await followVenue(venueId, displayName);
      } catch (err) {
        // A daily limit shows as the notice in the results, not a toast.
        if (suggestion.placeId && !getDailyLimit(err)) {
          showToast({
            kind: 'error',
            text: err instanceof Error ? err.message : 'Could not add venue',
          });
        }
      } finally {
        setPending(false);
      }
    },
    [pending, venueSearch, followVenue, showToast],
  );

  const tooShort = debounced.trim().length < 2;
  const noResults =
    !tooShort &&
    !venueSearch.dailyLimit &&
    !venueSearch.loading &&
    localSuggestions.length === 0 &&
    placesSuggestions.length === 0;

  return (
    <View style={styles.body}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.ink }]}>Follow a venue</Text>
      </View>
      <FollowLimitSheet />

      {atCap ? (
        <Text
          style={[styles.capMessage, { color: colors.danger }]}
          testID="discover-venue-cap-message"
        >
          {entityLimitReachedHint('venues')}
        </Text>
      ) : (
      <>
      <View
        style={[
          styles.searchRow,
          { borderColor: colors.rule, backgroundColor: colors.bg },
        ]}
      >
        <Search size={14} color={colors.muted} strokeWidth={2} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search venues…"
          placeholderTextColor={colors.faint}
          autoCorrect={false}
          autoCapitalize="words"
          autoFocus
          editable={!pending}
          testID="discover-add-venue-input"
          style={[styles.searchInput, { color: colors.ink }]}
          returnKeyType="search"
        />
      </View>

      {!network.online ? (
        <Text style={[styles.hint, { color: colors.muted }]}>
          Search unavailable offline.
        </Text>
      ) : tooShort ? (
        <Text style={[styles.hint, { color: colors.muted }]}>
          Type at least 2 characters to search.
        </Text>
      ) : (
        <ScrollView
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          keyboardShouldPersistTaps="handled"
        >
          {venueSearch.loading && venueSearch.suggestions.length === 0 ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={colors.muted} />
              <Text style={[styles.hint, { color: colors.muted }]}>Searching…</Text>
            </View>
          ) : null}

          {venueSearch.dailyLimit ? (
            <DailyLimitNotice
              compact
              limit={venueSearch.dailyLimit}
              hint="Venues already in Showbook still appear here."
            />
          ) : null}

          {localSuggestions.map((s) => (
            <ResultRow
              key={s.id}
              suggestion={s}
              disabled={pending}
              onPress={() => void onPick(s)}
            />
          ))}

          {placesSuggestions.length > 0 && localSuggestions.length > 0 ? (
            <Text style={[styles.sectionHeader, { color: colors.muted }]}>
              From Google Places
            </Text>
          ) : null}

          {placesSuggestions.map((s) => (
            <ResultRow
              key={s.id}
              suggestion={s}
              disabled={pending}
              onPress={() => void onPick(s)}
            />
          ))}

          {noResults ? (
            <Text style={[styles.hint, { color: colors.faint }]}>
              No venues found.
            </Text>
          ) : null}
        </ScrollView>
      )}

      </>
      )}

      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close"
        testID="discover-add-venue-cancel"
        style={({ pressed }) => [
          styles.cancelButton,
          { borderColor: colors.rule },
          pressed && { opacity: 0.7 },
        ]}
      >
        <Text style={[styles.cancelLabel, { color: colors.muted }]}>Cancel</Text>
      </Pressable>
    </View>
  );
}

function ResultRow({
  suggestion,
  disabled,
  onPress,
}: {
  suggestion: VenueSuggestion;
  disabled: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const meta =
    suggestion.formattedAddress ??
    [suggestion.city, suggestion.stateRegion].filter(Boolean).join(', ');
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Follow ${suggestion.name}`}
      testID={`discover-add-venue-result-${suggestion.id}`}
      style={({ pressed }) => [
        styles.row,
        { borderColor: colors.rule, backgroundColor: colors.surface },
        pressed && { opacity: 0.7 },
        disabled && { opacity: 0.5 },
      ]}
    >
      <View style={styles.rowBody}>
        <Text style={[styles.rowName, { color: colors.ink }]} numberOfLines={1}>
          {suggestion.name}
        </Text>
        {meta ? (
          <Text style={[styles.rowMeta, { color: colors.muted }]} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
      </View>
      <View style={[styles.rowAction, { borderColor: colors.accentStrong }]}>
        <Plus size={12} color={colors.accentStrong} strokeWidth={2.5} />
        <Text style={[styles.rowActionLabel, { color: colors.accentStrong }]}>
          Follow
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 12,
  },
  header: {
    paddingTop: 4,
    paddingBottom: 4,
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: 18,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADII.lg,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Figtree 400',
    fontSize: 14,
    padding: 0,
  },
  results: {
    flex: 1,
  },
  resultsContent: {
    gap: 8,
    paddingBottom: 8,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  sectionHeader: {
    fontFamily: 'Figtree 600',
    fontSize: 10.5,
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    paddingTop: 8,
    paddingBottom: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADII.lg,
    borderWidth: 1,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  rowMeta: {
    fontFamily: 'Figtree 400',
    fontSize: 11,
    marginTop: 2,
  },
  rowAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  rowActionLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 11,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  hint: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    fontStyle: 'italic',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  capMessage: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  cancelButton: {
    paddingVertical: 12,
    borderRadius: RADII.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
});

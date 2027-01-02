/**
 * Edit show — same form shape as Add, prefilled from `shows.detail`,
 * persisted via the optimistic mutation runner.
 *
 * The "dirty" indicator in the top bar lights up the moment any field
 * diverges from the server snapshot. Save calls `saveOrQueue`
 * which writes the patched detail into the React Query cache before
 * the network round-trip and rolls back on failure. The cache is
 * reconciled with the server payload on success.
 */

import React from 'react';
import {
  View,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { NestableScrollContainer } from 'react-native-draggable-flatlist';
import { useQueryClient } from '@tanstack/react-query';
import { validateShowDate, validateShowEndDate, validateTicketCount } from '@showbook/shared';

import { EditorHeader, SavePill } from '../../../components/show-tabs/EditorHeader';
import { useBannerOffset } from '../../../components/BannerLayout';
import { ContentColumn } from '../../../components/design-system/ContentColumn';
import {
  ShowFormFields,
  type ShowFormErrors,
} from '../../../components/ShowFormFields';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { priceError } from '@/lib/price';
import { getCacheOutbox, invalidateAllShowsLists, savedCopy } from '@/lib/cache';
import {
  buildShowFormFromDetail,
  serializeShowFormForKind,
  type ShowDetailLite,
  type ShowFormValues,
} from '@/lib/showForm';
import { isYmd, normalizeDateInput } from '@/lib/dateInput';
import { useVenueSearch } from '@/lib/useVenueSearch';
import { newPlacesSessionToken } from '@/lib/places-token';
import { getDailyLimit } from '@/lib/daily-limit';
import { newPerformerRowId } from '../../../components/LineupEditor';
import { FestivalPosterHowToSheet } from '../../../components/FestivalPosterHowToSheet';
import { PlaybillExtractSheet } from '../../../components/PlaybillExtractSheet';
import { mergeCastRows } from '@/lib/playbill/castToPerformerRows';
import { clientToday, DATE_ERROR } from '@/lib/addShow';

const SCREEN_OPTIONS = { presentation: 'modal', gestureEnabled: true } as const;

export default function EditShowScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const bannerOffset = useBannerOffset();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const showId = typeof params.id === 'string' ? params.id : '';
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  const detailQuery = trpc.shows.detail.useQuery(
    { showId },
    { enabled: showId.length > 0 },
  );
  const detail = detailQuery.data as ShowDetailLite | undefined;

  const [initial, setInitial] = React.useState<ShowFormValues | null>(null);
  const [values, setValues] = React.useState<ShowFormValues | null>(null);
  // What the form started from. The show can move while it is open, or while the save waits offline.
  const [opened, setOpened] = React.useState<{ date: string | null; venueId: string }>();

  React.useEffect(() => {
    if (detail && initial === null) {
      const next = buildShowFormFromDetail(detail, newPerformerRowId);
      setInitial(next);
      if (detail.venue) setOpened({ date: detail.date, venueId: detail.venue.id });
      setValues(next);
    }
  }, [detail, initial]);

  const set = React.useCallback(
    <K extends keyof ShowFormValues>(key: K, next: ShowFormValues[K]) =>
      setValues((prev) => (prev ? { ...prev, [key]: next } : prev)),
    [],
  );

  const dirty = React.useMemo(() => {
    if (!initial || !values) return false;
    const keys = Object.keys(initial) as (keyof ShowFormValues)[];
    return keys.some((k) => {
      if (k === 'venue') {
        return (initial.venue?.id ?? null) !== (values.venue?.id ?? null);
      }
      if (k === 'performers') {
        // Shallow structural compare keyed by name/role/character/tier —
        // the row `id` is client-generated so two equivalent rows from
        // the same load won't show false dirty after they survive a
        // round-trip.
        if (initial.performers.length !== values.performers.length) return true;
        return initial.performers.some((row, i) => {
          const next = values.performers[i];
          return (
            row.name !== next.name ||
            (row.characterName ?? '') !== (next.characterName ?? '') ||
            (row.tier ?? 'support') !== (next.tier ?? 'support') ||
            (row.tmAttractionId ?? '') !== (next.tmAttractionId ?? '')
          );
        });
      }
      return initial[k] !== values[k];
    });
  }, [initial, values]);

  const venueSearch = useVenueSearch(utils.client, { mintToken: newPlacesSessionToken });

  const onSelectPlace = React.useCallback(
    async (placeId: string, suggestion?: { name: string }) => {
      try {
        const created = await venueSearch.resolvePlace(placeId, suggestion?.name);
        set('venue', {
          id: created.id,
          name: created.name,
          city: created.city,
          stateRegion: created.stateRegion,
          country: created.country,
        });
        set('venueQuery', created.name);
      } catch (err) {
        // A daily limit shows as the notice under the venue field.
        if (getDailyLimit(err)) return;
        showToast({
          kind: 'error',
          text: toUserMessage(err, 'Could not load venue details'),
        });
      }
    },
    [venueSearch, set, showToast],
  );

  const [saving, setSaving] = React.useState(false);
  const [posterSheetOpen, setPosterSheetOpen] = React.useState(false);
  const [playbillSheetOpen, setPlaybillSheetOpen] = React.useState(false);
  const [errors, setErrors] = React.useState<ShowFormErrors>({});
  const clearError = React.useCallback((key: keyof ShowFormErrors) => {
    setErrors((prev) => {
      if (prev[key] === undefined) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const submit = React.useCallback(async () => {
    if (!values || !detail) return;

    const normalizedDate = normalizeDateInput(values.date);
    if (normalizedDate !== values.date) set('date', normalizedDate);
    const normalizedEndDate = normalizeDateInput(values.endDate);
    if (normalizedEndDate !== values.endDate) set('endDate', normalizedEndDate);

    const fieldErrors: ShowFormErrors = {};
    if (!values.title.trim()) {
      fieldErrors.title = 'Title can’t be empty';
    }
    // A show still without a night can be corrected before one is picked.
    const undated = (opened ?? detail).date === null && !values.date.trim();
    const dateProblem = undated ? null : isYmd(normalizedDate) ? validateShowDate(normalizedDate) : DATE_ERROR;
    if (dateProblem) fieldErrors.date = dateProblem;
    if (!undated && values.kind === 'festival' && values.endDate.trim()) {
      const endProblem = isYmd(normalizedEndDate)
        ? validateShowEndDate(normalizedDate, normalizedEndDate)
        : DATE_ERROR;
      if (endProblem) fieldErrors.endDate = endProblem;
    }
    const count = undated ? null : validateTicketCount(values.ticketCount);
    if (count) fieldErrors.ticketCount = count;
    const price = undated ? null : priceError(values.pricePaid);
    if (price) fieldErrors.pricePaid = price;
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      return;
    }
    setErrors({});

    const serialized = serializeShowFormForKind({
      ...values,
      date: normalizedDate,
      endDate: normalizedEndDate,
    });
    // clientToday: the server files the show against the device's day.
    const input = {
      showId,
      ...serialized,
      // A seat and a price are for a night.
      ...(undated && { date: null, endDate: undefined, seat: undefined, pricePaid: undefined }),
      clientToday: clientToday(),
      opened,
    };

    setSaving(true);
    // Mirror what tRPC's useQuery uses internally so optimistic
    // setQueryData hits the same cache slot as the screen's read.
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    const saved = savedCopy(queryClient, detailKey);
    try {
      const outcome = await saveOrQueue({
        mutation: 'shows.update',
        input,
        outbox: getCacheOutbox(),
        call: (i) => utils.client.shows.update.mutate(i),
        optimistic: {
          snapshot: saved.snapshot,
          apply: () => {
            saved.change((prev) => {
              if (!prev || typeof prev !== 'object') return prev;
              return {
                ...prev,
                kind: input.kind,
                date: input.date,
                endDate: input.endDate ?? null,
                seat: input.seat ?? null,
                pricePaid: input.pricePaid ?? null,
                ticketCount: input.ticketCount,
                tourName: input.tourName ?? null,
                productionName:
                  input.productionName ??
                  (prev as { productionName?: string | null }).productionName ??
                  null,
                notes: input.notes ?? null,
              };
            });
          },
          rollback: saved.rollback,
        },
        reconcile: () => {
          void utils.shows.detail.invalidate({ showId });
          invalidateAllShowsLists(queryClient, utils);
        },
      });
      showToast({
        kind: 'success',
        text: outcome.status === 'queued' ? queuedMessage(outcome) : 'Saved',
      });
      router.back();
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, 'Could not save changes') });
    } finally {
      setSaving(false);
    }
  }, [values, detail, set, queryClient, utils, showId, router, showToast]);

  const stackOptions = <Stack.Screen options={SCREEN_OPTIONS} />;

  if (!detail || !values) {
    return (
      <>
        {stackOptions}
        <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
          <EditorHeader title="Edit show" onBack={() => router.back()} />
          <View style={styles.center}>
            <ActivityIndicator color={colors.muted} />
          </View>
        </View>
      </>
    );
  }

  return (
    <>
      {stackOptions}
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        <EditorHeader
          title="Edit show"
          subtitle={dirty ? 'Unsaved changes' : null}
          onBack={() => router.back()}
          right={
            <SavePill
              onPress={() => void submit()}
              saving={saving}
              disabled={!dirty}
            />
          }
        />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={bannerOffset}
          style={{ flex: 1 }}
        >
          <NestableScrollContainer
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
          >
            <ContentColumn kind="form" style={styles.column}>
            <ShowFormFields
              values={values}
              set={set}
              venueSuggestions={venueSearch.suggestions}
              venueLoading={venueSearch.loading}
              onVenueSearch={venueSearch.runSearch}
              venueDailyLimit={venueSearch.dailyLimit}
              onVenueSearchCleared={venueSearch.resetSession}
              onSelectPlace={onSelectPlace}
              errors={errors}
              clearError={clearError}
              showTicketFields={detail.date !== null || values.date.trim() !== ''}
              onExtractLineup={() => setPosterSheetOpen(true)}
              onExtractCast={() => setPlaybillSheetOpen(true)}
            />
            </ContentColumn>
          </NestableScrollContainer>
        </KeyboardAvoidingView>
        <FestivalPosterHowToSheet
          open={posterSheetOpen}
          onClose={() => setPosterSheetOpen(false)}
        />
        <PlaybillExtractSheet
          open={playbillSheetOpen}
          onClose={() => setPlaybillSheetOpen(false)}
          onExtracted={(rows) =>
            set('performers', mergeCastRows(values.performers, rows))
          }
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    paddingBottom: 64,
  },
  column: {
    gap: 16,
  },
});

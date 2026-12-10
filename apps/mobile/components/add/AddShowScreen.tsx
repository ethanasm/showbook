/**
 * Add a show — one screen. The form is the record; the chat bar docked
 * at the bottom fills it (decision 2026-12-09, mobile half).
 *
 * Rendered by two routes:
 *   - `(tabs)/add` (`variant="tab"`): blank form. Saving resets the form
 *     in place and shows the saved-show confirmation card above it, so
 *     the user can describe the next show straight away. The card also
 *     appears when the `/add/form` modal routes back with
 *     `?savedShowId=<id>`.
 *   - `/add/form` (`variant="modal"`): the same screen prefilled from
 *     route params (search, map, discover, venue / artist pages, Wallet
 *     and festival-poster hand-offs). Saving routes back to the Add tab
 *     with `savedShowId`, as before.
 *
 * The date decides past vs upcoming: a status line under the date says
 * where the show lands, an upcoming date asks Got tickets?, and the save
 * button names the destination. `hasTickets` only goes to `shows.create`
 * for an upcoming date. Edit (`show/[id]/edit`) uses `ShowFormFields`
 * directly and has none of this.
 */

import React from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  type ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { NestableScrollContainer } from 'react-native-draggable-flatlist';
import { useQueryClient } from '@tanstack/react-query';

import { TopBar } from '../TopBar';
import { SearchTopBarAction } from '../SearchTopBarAction';
import { ImportSourceBanner, type ImportSourceVariant } from '../ImportSourceBanner';
import { ShowFormFields, type ShowFormErrors } from '../ShowFormFields';
import { newPerformerRowId } from '../LineupEditor';
import { FestivalPosterHowToSheet } from '../FestivalPosterHowToSheet';
import { PlaybillExtractSheet } from '../PlaybillExtractSheet';
import { WalletShareHowToSheet } from '../WalletShareHowToSheet';
import { AddChatDock } from './AddChatDock';
import { AddTimingSection } from './AddTimingSection';
import { SavedShowCard } from './SavedShowCard';
import { useSavedShowConfirmation } from './useSavedShowConfirmation';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { useFormState } from '@/lib/useFormState';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox, invalidateShowsList } from '@/lib/cache';
import { emptyShowFormValues, serializeShowFormForKind, type ShowFormValues } from '@/lib/showForm';
import { useVenueSearch } from '@/lib/useVenueSearch';
import { mergeCastRows } from '@/lib/playbill/castToPerformerRows';
import { appendRecent, type SessionRecentShow } from '@/lib/conversationMemory';
import {
  addSaveLabel,
  applyChatParse,
  applyTmMatch,
  clientToday,
  dateStatus,
  describeFill,
  hasTicketsForCreate,
  paramString,
  validateShowForm,
  type ChatFilledField,
  type ChatParse,
} from '@/lib/addShow';
import type { TmChatMatch } from '@/lib/chat-tm-match';

const FILLED_HIGHLIGHT_MS = 2000;

export interface AddShowScreenProps {
  variant: 'tab' | 'modal';
  initialValues: ShowFormValues;
  importSource?: ImportSourceVariant | null;
  wallet?: { serialNumber: string; passTypeIdentifier: string } | null;
}

/** The tab bar's raised Add button pokes 16pt above the bar (see (tabs)/_layout). */
const TAB_FAB_CLEARANCE = 12;

type CreateInput = Parameters<
  ReturnType<typeof trpc.useUtils>['client']['shows']['create']['mutate']
>[0];

export function AddShowScreen({
  variant,
  initialValues,
  importSource = null,
  wallet = null,
}: AddShowScreenProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  // NestableScrollContainer's ref type is gesture-handler's ScrollView
  // component type, not the instance; we only need scrollTo.
  const scrollRef = React.useRef<Pick<ScrollView, 'scrollTo'> | null>(null);

  const { values, set, reset } = useFormState<ShowFormValues>(initialValues);
  // Default Yes: watching-only shows mostly come from Discover, not Add.
  const [hasTickets, setHasTickets] = React.useState(true);
  const [errors, setErrors] = React.useState<ShowFormErrors>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [posterSheetOpen, setPosterSheetOpen] = React.useState(false);
  const [playbillSheetOpen, setPlaybillSheetOpen] = React.useState(false);
  const [walletSheetOpen, setWalletSheetOpen] = React.useState(false);
  const [recentShows, setRecentShows] = React.useState<SessionRecentShow[]>([]);

  // Chat callbacks read the latest form through a ref, so a parse that
  // resolves after the user kept typing merges into what's there now.
  const valuesRef = React.useRef(values);
  valuesRef.current = values;

  const clearError = React.useCallback((key: keyof ShowFormErrors) => {
    setErrors((prev) => {
      if (prev[key] === undefined) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Saved-show confirmation (tab only)
  // ---------------------------------------------------------------------------
  const remember = React.useCallback((entry: SessionRecentShow) => {
    setRecentShows((prev) => appendRecent(prev, entry));
  }, []);
  const saved = useSavedShowConfirmation(remember);

  const savedShowIdParam = variant === 'tab' ? paramString(params.savedShowId) : '';
  React.useEffect(() => {
    if (!savedShowIdParam) return;
    saved.show(savedShowIdParam);
    // Strip the param so a later focus / re-mount doesn't re-fire.
    router.setParams({ savedShowId: '' });
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedShowIdParam]);

  // ---------------------------------------------------------------------------
  // Venue search
  // ---------------------------------------------------------------------------
  const venueSearch = useVenueSearch(utils.client);
  const onSelectPlace = React.useCallback(
    async (placeId: string) => {
      try {
        const created = await venueSearch.resolvePlace(placeId);
        set('venue', {
          id: created.id,
          name: created.name,
          city: created.city,
          stateRegion: created.stateRegion,
          country: created.country,
        });
        set('venueQuery', created.name);
        clearError('venue');
      } catch (err) {
        showToast({ kind: 'error', text: toUserMessage(err, 'Could not load venue details') });
      }
    },
    [venueSearch, set, clearError, showToast],
  );

  // ---------------------------------------------------------------------------
  // Chat → form
  // ---------------------------------------------------------------------------
  // Fields the chat just filled stay highlighted for a moment, as on web.
  const [recentlyFilled, setRecentlyFilled] = React.useState<ReadonlySet<ChatFilledField>>(
    () => new Set(),
  );
  const filledTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (filledTimerRef.current) clearTimeout(filledTimerRef.current);
    },
    [],
  );

  const onParsed = React.useCallback(
    (parsed: ChatParse) => {
      const fill = applyChatParse(valuesRef.current, parsed);
      reset(fill.values);
      setErrors({});
      if (fill.filled.length > 0) {
        setRecentlyFilled(new Set(fill.filled));
        if (filledTimerRef.current) clearTimeout(filledTimerRef.current);
        filledTimerRef.current = setTimeout(
          () => setRecentlyFilled(new Set()),
          FILLED_HIGHLIGHT_MS,
        );
      }
      return describeFill(parsed, fill);
    },
    [reset],
  );

  const onPickMatch = React.useCallback(
    (match: TmChatMatch) => {
      const result = applyTmMatch(valuesRef.current, match, newPerformerRowId);
      reset(result.values);
      setErrors({});
      return result.message;
    },
    [reset],
  );

  // ---------------------------------------------------------------------------
  // Save
  // ---------------------------------------------------------------------------
  const status = dateStatus(values.date);
  const label = addSaveLabel(values.date);

  const submit = React.useCallback(async () => {
    const checked = validateShowForm(values);
    // Write canonical dates back so the user sees what we're sending.
    if (checked.date !== values.date) set('date', checked.date);
    if (checked.endDate !== values.endDate) set('endDate', checked.endDate);
    if (Object.keys(checked.errors).length > 0) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});

    const payload = serializeShowFormForKind({
      ...values,
      date: checked.date,
      endDate: checked.endDate,
    });
    const tickets = hasTicketsForCreate(checked.date, hasTickets);
    const sourceRefs =
      importSource === 'wallet' && wallet?.serialNumber
        ? {
            wallet: {
              passTypeIdentifier: wallet.passTypeIdentifier || null,
              serialNumber: wallet.serialNumber,
              importedAt: new Date().toISOString(),
            },
          }
        : undefined;
    const input: CreateInput = {
      ...payload,
      sourceRefs,
      ...(tickets !== undefined ? { hasTickets: tickets } : {}),
      clientToday: clientToday(),
    };

    setSubmitting(true);
    try {
      const { result } = await runOptimisticMutation<
        CreateInput,
        void,
        Awaited<ReturnType<typeof utils.client.shows.create.mutate>>
      >({
        mutation: 'shows.create',
        input,
        outbox: getCacheOutbox(),
        call: (i) => utils.client.shows.create.mutate(i),
        reconcile: () => {
          void utils.shows.list.invalidate();
          invalidateShowsList(queryClient);
        },
      });
      const newId = result?.id;
      if (variant === 'modal') {
        if (newId) {
          // Back to the Add tab, which shows the confirmation card.
          router.replace({ pathname: '/add', params: { savedShowId: newId } });
        } else {
          showToast({ kind: 'success', text: 'Saved offline — will sync' });
          router.back();
        }
        return;
      }
      // Tab: clear the form for the next show and confirm in place.
      reset(emptyShowFormValues());
      setHasTickets(true);
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      if (newId) {
        saved.show(newId);
      } else {
        showToast({ kind: 'success', text: 'Saved offline — will sync' });
      }
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, 'Could not save show') });
    } finally {
      setSubmitting(false);
    }
  }, [
    values,
    set,
    reset,
    hasTickets,
    importSource,
    wallet,
    utils,
    queryClient,
    variant,
    router,
    showToast,
    saved,
  ]);

  const saveButton = (
    <Pressable
      onPress={() => void submit()}
      hitSlop={8}
      disabled={submitting}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="save-show"
      style={({ pressed }) => [
        styles.saveBtn,
        { backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      {submitting ? (
        <ActivityIndicator size="small" color={colors.accentText} />
      ) : (
        <Text style={[styles.saveLabel, { color: colors.accentText }]} numberOfLines={1}>
          {label}
        </Text>
      )}
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      {variant === 'tab' ? (
        <TopBar
          title="Add a show"
          rightAction={
            <View style={styles.headerActions}>
              <SearchTopBarAction />
              {saveButton}
            </View>
          }
        />
      ) : (
        <TopBar
          title="New show"
          leading={
            <Pressable
              onPress={() => router.back()}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <ChevronLeft size={22} color={colors.ink} strokeWidth={2} />
            </Pressable>
          }
          rightAction={saveButton}
        />
      )}

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <NestableScrollContainer
          ref={scrollRef as never}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        >
          {saved.confirmation ? (
            <SavedShowCard
              confirmation={saved.confirmation}
              chips={saved.chips}
              onOpen={() => router.push(`/show/${saved.confirmation!.showId}`)}
              onFollow={(chip) => void saved.follow(chip)}
              onDismiss={saved.dismiss}
            />
          ) : null}
          {importSource ? <ImportSourceBanner variant={importSource} /> : null}
          <ShowFormFields
            values={values}
            set={set}
            venueSuggestions={venueSearch.suggestions}
            venueLoading={venueSearch.loading}
            onVenueSearch={venueSearch.runSearch}
            onSelectPlace={onSelectPlace}
            errors={errors}
            clearError={clearError}
            onExtractLineup={() => setPosterSheetOpen(true)}
            onExtractCast={() => setPlaybillSheetOpen(true)}
            highlightedFields={recentlyFilled}
            belowDateSlot={
              <AddTimingSection
                status={status}
                hasTickets={hasTickets}
                onChangeTickets={setHasTickets}
              />
            }
          />
        </NestableScrollContainer>

        <AddChatDock
          onParsed={onParsed}
          onPickMatch={onPickMatch}
          recentShows={recentShows}
          setRecentShows={setRecentShows}
          onOpenPoster={() => router.push('/add/festival-poster')}
          onOpenWallet={Platform.OS === 'ios' ? () => setWalletSheetOpen(true) : undefined}
          // The modal has no tab bar, so it clears the home indicator. On
          // the tab, the bar handles that but its Add button rises 16pt
          // above it, so leave room for that instead.
          bottomInset={variant === 'modal' ? insets.bottom : TAB_FAB_CLEARANCE}
        />
      </KeyboardAvoidingView>

      <FestivalPosterHowToSheet open={posterSheetOpen} onClose={() => setPosterSheetOpen(false)} />
      <PlaybillExtractSheet
        open={playbillSheetOpen}
        onClose={() => setPlaybillSheetOpen(false)}
        onExtracted={(rows) => set('performers', mergeCastRows(values.performers, rows))}
      />
      <WalletShareHowToSheet open={walletSheetOpen} onClose={() => setWalletSheetOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  saveBtn: {
    minWidth: 92,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 13,
  },
  scroll: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    paddingBottom: 32,
    gap: 16,
  },
});

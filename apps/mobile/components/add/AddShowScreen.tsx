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
 *
 * Datebook layout, by the width this screen actually gets (measured, so
 * the iPad page-sheet modal and the tablet rail are accounted for):
 *   - phone: the form, with the chat dock flush on the tab bar.
 *   - medium: a 640pt column, the dock floating under it at the same width.
 *   - tablet: the form beside a 380pt column holding the live preview
 *     ticket and the chat as an always-open card.
 */

import React from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft } from '@/lib/icons';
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
import { TabBarSafeArea, usesNativeTabBar } from '../TabBarSafeArea';
import { AddTimingSection } from './AddTimingSection';
import { SavedShowCard } from './SavedShowCard';
import { FollowLimitSheet } from '../alerts/FollowLimitSheet';
import { useSavedShowConfirmation } from './useSavedShowConfirmation';
import { Ticket, useTicketInk } from '../design-system/Ticket';
import { ContentColumn } from '../design-system/ContentColumn';
import { useKeyboardOffset } from '../useKeyboardOffset';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { breakpointForWidth, type Breakpoint } from '@/lib/responsive';
import { useFormState } from '@/lib/useFormState';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { getCacheOutbox, invalidateShowsList } from '@/lib/cache';
import { emptyShowFormValues, serializeShowFormForKind, type ShowFormValues } from '@/lib/showForm';
import { useVenueSearch } from '@/lib/useVenueSearch';
import { newPlacesSessionToken } from '@/lib/places-token';
import { getDailyLimit } from '@/lib/daily-limit';
import { mergeCastRows } from '@/lib/playbill/castToPerformerRows';
import { appendRecent, type SessionRecentShow } from '@/lib/conversationMemory';
import {
  addPreview,
  addSaveLabel,
  chatDockWidth,
  applyChatParse,
  applyTmMatch,
  clientToday,
  dateStatus,
  describeFill,
  hasTicketsForCreate,
  walletSourceRefs,
  type WalletPass,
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
  wallet?: WalletPass | null;
}

/** The tab bar's raised Add button pokes 16pt above the bar (see (tabs)/_layout). */
const TAB_FAB_CLEARANCE = 12;

const FORM_COLUMN = 640;
const TOPBAR_INSET = 20;
const SIDE_COLUMN_WIDTH = 380;
const TABLET_GUTTER = 32;
const TABLET_PADDING = 36;
/**
 * Readable widths per class: the 640 form column on medium; on tablet the
 * whole two-column page, sized so the form column reaches 640 exactly.
 */
const COLUMN_MAX: Record<Breakpoint, number | undefined> = {
  phone: undefined,
  medium: FORM_COLUMN,
  tablet: FORM_COLUMN + TABLET_GUTTER + SIDE_COLUMN_WIDTH + TABLET_PADDING * 2,
};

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
  const keyboard = useKeyboardOffset({ modal: variant === 'modal' });
  const measureKeyboardRoot = keyboard.onRootLayout;
  const window = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = React.useState(0);
  const onRootLayout = React.useCallback((e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    setMeasuredWidth((prev) => (prev === w ? prev : w));
    measureKeyboardRoot(e);
  }, [measureKeyboardRoot]);
  const width = measuredWidth || window.width;
  const layout = breakpointForWidth(width);
  const columnMax = COLUMN_MAX[layout];
  const isTablet = layout === 'tablet';
  const router = useRouter();
  const params = useLocalSearchParams();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  // NestableScrollContainer's ref type is gesture-handler's ScrollView
  // component type, not the instance; we only need scrollTo.
  const scrollRef = React.useRef<Pick<ScrollViewInstance, 'scrollTo'> | null>(null);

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
  }, [setRecentShows]);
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
        clearError('venue');
      } catch (err) {
        // A daily limit shows as the notice under the venue field.
        if (getDailyLimit(err)) return;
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
  // Only a festival's end date is saved.
  const endDate = values.kind === 'festival' ? values.endDate : '';
  const status = dateStatus(values.date, undefined, endDate);
  const label = addSaveLabel(values.date, undefined, endDate);

  // The show's id, made here so that sending it twice can't add it twice. A
  // new one after each show that is saved or queued.
  const showIdRef = React.useRef<string | null>(null);
  const submittingRef = React.useRef(false);

  const submit = React.useCallback(async () => {
    if (submittingRef.current) return;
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
    const tickets = hasTicketsForCreate(checked.date, hasTickets, undefined, payload.endDate);
    const sourceRefs =
      importSource === 'wallet' && wallet?.serialNumber
        ? walletSourceRefs(wallet, checked.date)
        : undefined;
    showIdRef.current ??= randomUUID();
    const input: CreateInput = {
      id: showIdRef.current,
      ...payload,
      sourceRefs,
      ...(tickets !== undefined ? { hasTickets: tickets } : {}),
      clientToday: clientToday(),
    };

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const outcome = await saveOrQueue<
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
          // A Wallet pass can land on a show that is already open behind this.
          void utils.shows.detail.invalidate();
          invalidateShowsList(queryClient);
        },
      });
      showIdRef.current = null;
      const newId = outcome.status === 'saved' ? outcome.result?.id : undefined;
      const savedText = outcome.status === 'queued' ? queuedMessage(outcome) : 'Saved';
      if (variant === 'modal') {
        if (newId) {
          // Back to the Add tab, which shows the confirmation card.
          router.replace({ pathname: '/add', params: { savedShowId: newId } });
        } else {
          showToast({ kind: 'success', text: savedText });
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
        showToast({ kind: 'success', text: savedText });
      }
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, 'Could not save show') });
    } finally {
      submittingRef.current = false;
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

  const form = (
    <>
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
        venueDailyLimit={venueSearch.dailyLimit}
        onVenueSearchCleared={venueSearch.resetSession}
        onSelectPlace={onSelectPlace}
        errors={errors}
        clearError={clearError}
        onExtractLineup={() => setPosterSheetOpen(true)}
        onExtractCast={() => setPlaybillSheetOpen(true)}
        highlightedFields={recentlyFilled}
        belowDateSlot={
          <AddTimingSection status={status} hasTickets={hasTickets} onChangeTickets={setHasTickets} />
        }
      />
    </>
  );

  const chat = (
    <AddChatDock
      onParsed={onParsed}
      onPickMatch={onPickMatch}
      recentShows={recentShows}
      setRecentShows={setRecentShows}
      onOpenPoster={() => router.push('/add/festival-poster')}
      onOpenWallet={Platform.OS === 'ios' ? () => setWalletSheetOpen(true) : undefined}
      // The modal has no tab bar, so it clears the home indicator. On
      // the tab, the bar handles that but its Add button rises 16pt
      // above it, so leave room for that instead. The system (Liquid
      // Glass) tab bar has no raised button, and TabBarSafeArea below
      // already lifts the dock over it (on the tab only).
      bottomInset={
        variant === 'modal' ? insets.bottom : usesNativeTabBar ? 0 : TAB_FAB_CLEARANCE
      }
      underTabBar={variant === 'tab' && usesNativeTabBar}
      layout={layout === 'tablet' ? 'panel' : 'dock'}
      dockWidth={chatDockWidth(layout, width)}
    />
  );

  return (
    <View
      style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}
      onLayout={onRootLayout}
      testID="add-screen"
    >
      <FollowLimitSheet />
      <View
        onLayout={keyboard.onHeaderLayout}
        style={[
          styles.headerWrap,
          // TopBar pads its content 20pt; on medium widen the header by that
          // much so the title lines up with the 640 form column below.
          { maxWidth: layout === 'medium' ? FORM_COLUMN + TOPBAR_INSET * 2 : columnMax },
          layout === 'tablet' && styles.headerWrapTablet,
        ]}
      >
        {variant === 'tab' ? (
          <TopBar
            title="Add a show"
            large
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
      </View>

      {/* The modal covers the bar and pads its own inset (bottomInset above). */}
      <TabBarSafeArea enabled={variant === 'tab'} style={styles.fill}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={keyboard.offset}
          style={{ flex: 1 }}
        >
          {/*
            One tree at every width: crossing 900pt only restyles these
            views, so the chat thread, an open lineup sheet and the scroll
            position survive an iPad rotation.
          */}
          <View
            style={isTablet ? [styles.tabletRow, { maxWidth: columnMax }] : styles.stackBody}
            testID={isTablet ? 'add-tablet-layout' : undefined}
          >
            <NestableScrollContainer
              ref={scrollRef as never}
              style={styles.formScroll}
              contentContainerStyle={
                isTablet
                  ? styles.tabletFormContent
                  : [styles.scroll, layout === 'medium' && styles.scrollMedium]
              }
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            >
              <ContentColumn kind="form" style={styles.formColumn}>
                {form}
              </ContentColumn>
            </NestableScrollContainer>
            <View
              style={isTablet ? styles.sideColumn : styles.dockWrap}
              testID={isTablet ? 'add-side-column' : undefined}
            >
              {isTablet ? <AddPreviewTicket values={values} hasTickets={hasTickets} /> : null}
              {chat}
            </View>
          </View>
        </KeyboardAvoidingView>
      </TabBarSafeArea>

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

/**
 * Tablet side column: the record as it will be saved, on the Datebook
 * ticket (accent fill in both themes), with where it goes on the stub.
 */
function AddPreviewTicket({
  values,
  hasTickets,
}: {
  values: ShowFormValues;
  hasTickets: boolean;
}): React.JSX.Element {
  const ink = useTicketInk();
  const preview = addPreview(values, hasTickets);
  return (
    <Ticket
      testID="add-preview-ticket"
      body={
        <View style={styles.previewBody}>
          <Text style={[styles.previewEyebrow, { color: ink }]}>Live preview</Text>
          <Text
            style={[styles.previewTitle, { color: ink, opacity: preview.hasTitle ? 1 : 0.7 }]}
            numberOfLines={2}
          >
            {preview.title}
          </Text>
          <Text style={[styles.previewDate, { color: ink }]}>{preview.dateLine}</Text>
          {preview.venueLine ? (
            <Text style={[styles.previewMeta, { color: ink }]} numberOfLines={1}>
              {preview.venueLine}
            </Text>
          ) : null}
          <Text style={[styles.previewMeta, { color: ink }]}>{preview.detailLine}</Text>
        </View>
      }
      stub={
        <Text style={[styles.previewStub, { color: ink }]}>
          {preview.destination ? (
            <>
              Goes to <Text style={styles.previewStubStrong}>{preview.destination}</Text>
            </>
          ) : (
            'The date decides where it goes'
          )}
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  headerWrap: {
    width: '100%',
    alignSelf: 'center',
  },
  headerWrapTablet: {
    paddingHorizontal: 16,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  // Datebook primary button: accent pill, 44pt tall.
  saveBtn: {
    minWidth: 92,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  scroll: {
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 24,
    gap: 16,
  },
  scrollMedium: {
    paddingBottom: 32,
  },
  tabletRow: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: TABLET_GUTTER,
    paddingHorizontal: TABLET_PADDING,
  },
  formColumn: { gap: 16 },
  stackBody: {
    flex: 1,
  },
  // The keyboard can leave less room than the chat wants: shrink the thread
  // rather than push the composer under it.
  dockWrap: {
    flexShrink: 1,
    minHeight: 0,
  },
  formScroll: {
    flex: 1,
    minWidth: 0,
  },
  tabletFormContent: {
    paddingTop: 4,
    paddingBottom: 32,
    gap: 16,
  },
  sideColumn: {
    width: SIDE_COLUMN_WIDTH,
    paddingTop: 4,
    paddingBottom: 24,
    gap: 16,
  },
  previewBody: {
    gap: 4,
  },
  previewEyebrow: {
    fontFamily: 'Figtree 700',
    fontSize: 12,
    opacity: 0.75,
  },
  previewTitle: {
    fontFamily: TYPE_RAMP.screenTitle.fontFamily,
    fontSize: TYPE_RAMP.screenTitle.fontSize,
    lineHeight: TYPE_RAMP.screenTitle.lineHeight,
    marginTop: 2,
    marginBottom: 4,
  },
  previewDate: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  previewMeta: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    opacity: 0.8,
  },
  previewStub: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
  previewStubStrong: {
    fontFamily: 'Figtree 800',
    fontSize: 16,
  },
});

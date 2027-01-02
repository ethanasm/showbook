/**
 * Add a show, in two steps: the show, then the ticket and a note. "Import"
 * and "Use chat" fill the same form and stay closed until asked for.
 *
 * Rendered by two routes:
 *   - `(tabs)/add` (`variant="tab"`): blank form. Saving resets the form
 *     in place and shows the saved-show confirmation card above it, so
 *     the user can add the next show straight away. The card also
 *     appears when the `/add/form` modal routes back with
 *     `?savedShowId=<id>`.
 *   - `/add/form` (`variant="modal"`): the same screen prefilled from
 *     route params (search, map, discover, venue / artist pages, Wallet
 *     and festival-poster hand-offs). Saving routes back to the Add tab
 *     with `savedShowId`, as before.
 *
 * The date decides past vs upcoming. "Save watch" works from the first step,
 * with or without a date; `hasTickets` only goes to `shows.create` for an
 * upcoming one. Edit (`show/[id]/edit`) uses `ShowFormFields` directly and has
 * none of this.
 *
 * Datebook layout, by the width this screen actually gets (measured, so
 * the iPad page-sheet modal and the tablet rail are accounted for):
 *   - phone: one column; the preview ticket heads the second step.
 *   - medium: the same in a 640pt column, the chat floating under it.
 *   - tablet: the form beside a 380pt column holding the preview ticket and,
 *     once opened, the chat. The ticket moves to the left for the second step.
 */

import React from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  BackHandler,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, ArrowRight, Check, X } from '@/lib/icons';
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
import { AddPreviewTicket } from './AddPreviewTicket';
import { AddStarters } from './AddStarters';
import { ImportList } from '../import/ImportList';
import { takeByHand } from '@/lib/import-by-hand';
import { SavedShowCard } from './SavedShowCard';
import { FollowLimitSheet } from '../alerts/FollowLimitSheet';
import { useSavedShowConfirmation } from './useSavedShowConfirmation';
import { CheckRow } from '../CheckRow';
import { TimeField } from '../TimeField';
import { Button } from '../design-system';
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
import { emptyShowFormValues, type ShowFormValues } from '@/lib/showForm';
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
  createFields,
  startTimeFor,
  type WalletPass,
  paramString,
  validateShowForm,
  type ChatFilledField,
  type ChatParse,
} from '@/lib/addShow';
import { closeOnHardwareBack } from '@/lib/map-inspector';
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
  // No until the user says so, or a pass or a seat says it for them.
  const [hasTickets, setHasTickets] = React.useState(
    () => importSource === 'wallet' || initialValues.seat !== '',
  );
  const [step, setStep] = React.useState<1 | 2>(1);
  const [importOpen, setImportOpen] = React.useState(false);
  const [chatOpen, setChatOpen] = React.useState(false);
  const [dateLater, setDateLater] = React.useState(false);
  const [localTime, setLocalTime] = React.useState(wallet?.startTime ?? '');
  // A time typed by hand is for whatever day is picked, unlike the pass's own.
  const [timeTyped, setTimeTyped] = React.useState(false);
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
      if (fill.filled.includes('seat')) setHasTickets(true);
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
  const { timing } = dateStatus(values.date, undefined, endDate);
  // Any date, typed or filled in, ends "Choose the performance later".
  const undated = dateLater && !values.date;
  const showTicketFields = !undated && (timing !== 'upcoming' || hasTickets);
  const startTime = startTimeFor(localTime, values.date, timeTyped ? null : wallet);
  const label = addSaveLabel(values.date, hasTickets, undefined, endDate);

  const chooseDateLater = (later: boolean) => {
    setDateLater(later);
    if (!later) return;
    set('date', '');
    set('endDate', '');
    setLocalTime('');
    clearError('date');
  };

  const goToStep = React.useCallback((next: 1 | 2) => {
    setStep(next);
    AccessibilityInfo.announceForAccessibility(next === 1 ? 'Add a show' : 'Ticket details');
    setChatOpen(false);
    Keyboard.dismiss();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, []);
  useFocusEffect(
    React.useCallback(
      () => (step === 2 ? closeOnHardwareBack(Platform.OS, BackHandler, () => goToStep(1)) : undefined),
      [step, goToStep],
    ),
  );

  useFocusEffect(
    React.useCallback(() => {
      if (takeByHand()) setImportOpen(false);
    }, [setImportOpen]),
  );
  useFocusEffect(
    React.useCallback(
      () => (importOpen ? closeOnHardwareBack(Platform.OS, BackHandler, () => setImportOpen(false)) : undefined),
      [importOpen, setImportOpen],
    ),
  );

  /** The form as it will be sent, or null with what is wrong on screen. */
  const check = (): ShowFormValues | null => {
    // A price or count typed before "I have tickets" was unticked isn't sent.
    const sending = showTicketFields ? values : { ...values, pricePaid: '', ticketCount: '' };
    const checked = validateShowForm(sending, undefined, { undated, startTime });
    // Write canonical dates back so the user sees what we're sending.
    if (checked.date !== values.date) set('date', checked.date);
    if (checked.endDate !== values.endDate) set('endDate', checked.endDate);
    setErrors(checked.errors);
    const wrong = Object.keys(checked.errors);
    if (wrong.length === 0) return { ...sending, date: checked.date, endDate: checked.endDate };
    // The price and count are on the second step; the rest is on the first.
    if (wrong.every((key) => key === 'pricePaid' || key === 'ticketCount')) setStep(2);
    else if (step === 2) goToStep(1);
    return null;
  };

  // The show's id, made here so that sending it twice can't add it twice. A
  // new one after each show that is saved or queued.
  const showIdRef = React.useRef<string | null>(null);
  const submittingRef = React.useRef(false);

  const submit = async () => {
    if (submittingRef.current) return;
    const checked = check();
    if (!checked) return;
    showIdRef.current ??= randomUUID();
    const input: CreateInput = {
      id: showIdRef.current,
      ...createFields(checked, { hasTickets, undated, startTime, wallet }),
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
      setHasTickets(false);
      setDateLater(false);
      setLocalTime('');
      setImportOpen(false);
      goToStep(1);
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
  };

  const preview = (
    <AddPreviewTicket preview={addPreview(values, hasTickets && !undated, startTime)} />
  );

  const fields = {
    values,
    set,
    venueSuggestions: venueSearch.suggestions,
    venueLoading: venueSearch.loading,
    onVenueSearch: venueSearch.runSearch,
    venueDailyLimit: venueSearch.dailyLimit,
    onVenueSearchCleared: venueSearch.resetSession,
    onSelectPlace,
    errors,
    clearError,
    onExtractLineup: () => setPosterSheetOpen(true),
    onExtractCast: () => setPlaybillSheetOpen(true),
    highlightedFields: recentlyFilled,
  };

  // On either step: a show saved from Search comes back here with another
  // one half typed.
  const savedCard = saved.confirmation ? (
    <SavedShowCard
      confirmation={saved.confirmation}
      chips={saved.chips}
      onOpen={() => router.push(`/show/${saved.confirmation!.showId}`)}
      onFollow={(chip) => void saved.follow(chip)}
      onDismiss={saved.dismiss}
    />
  ) : null;

  const showStep = (
    <>
      {importSource ? <ImportSourceBanner variant={importSource} /> : null}
      <AddStarters
        onImport={() => {
          Keyboard.dismiss();
          setImportOpen(true);
        }}
        chatOpen={chatOpen}
        onToggleChat={() => setChatOpen((v) => !v)}
      />
      <View style={styles.stepHead}>
        <Text style={[styles.stepTitle, { color: colors.ink }]} accessibilityRole="header">
          Show details
        </Text>
        <Text style={[styles.stepCount, { color: colors.muted }]}>Step 1 of 2</Text>
      </View>
      <ShowFormFields
        {...fields}
        part="show"
        timeSlot={
          <TimeField
            label="Local time"
            flex={1}
            value={startTime}
            onChange={(v) => {
              setLocalTime(v);
              setTimeTyped(true);
              clearError('time');
            }}
            error={errors.time}
            testID="time-input"
          />
        }
        belowDateSlot={
          <CheckRow
            label="Choose the performance later"
            checked={undated}
            onChange={chooseDateLater}
            testID="add-date-later"
          />
        }
      />
      <View style={styles.actions}>
        <Button
          label={label}
          variant="secondary"
          onPress={() => void submit()}
          loading={submitting}
          testID="add-quick-save"
        />
        <Button
          label={timing === 'past' ? 'Continue to details' : 'Continue to tickets'}
          rightIcon={<ArrowRight size={18} color={colors.accentText} strokeWidth={2.4} />}
          onPress={() => {
            if (check()) goToStep(2);
          }}
          disabled={submitting}
          style={styles.grow}
          testID="add-continue"
        />
      </View>
    </>
  );

  const ticketStep = (
    <>
      {isTablet ? null : preview}
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.rule }]}>
        <ShowFormFields
          {...fields}
          part="ticket"
          ticketSlot={
            timing === 'upcoming' ? (
              <CheckRow
                label="I have tickets"
                checked={hasTickets}
                onChange={setHasTickets}
                testID="add-have-tickets"
              />
            ) : null
          }
          showTicketFields={showTicketFields}
        />
        <Button
          label={label}
          leftIcon={<Check size={18} color={colors.accentText} strokeWidth={2.6} />}
          onPress={() => void submit()}
          loading={submitting}
          fullWidth
          testID="save-show"
        />
      </View>
    </>
  );

  const chat = (
    <AddChatDock
      open={chatOpen}
      onClose={() => setChatOpen(false)}
      onParsed={onParsed}
      onPickMatch={onPickMatch}
      recentShows={recentShows}
      setRecentShows={setRecentShows}
      onOpenPoster={() => router.push('/add/festival-poster')}
      // The modal has no tab bar, so it clears the home indicator. On
      // the tab, the bar handles that but its Add button rises 16pt
      // above it, so leave room for that instead. The system (Liquid
      // Glass) tab bar has no raised button, and TabBarSafeArea below
      // already lifts the dock over it (on the tab only).
      bottomInset={
        variant === 'modal' ? insets.bottom : usesNativeTabBar ? 0 : TAB_FAB_CLEARANCE
      }
      underTabBar={variant === 'tab' && usesNativeTabBar}
      layout={isTablet ? 'panel' : 'dock'}
      dockWidth={chatDockWidth(layout, width)}
    />
  );

  return (
    <View
      style={{ flex: 1, backgroundColor: colors.bg, paddingTop: importOpen ? 0 : insets.top }}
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
          importOpen && styles.hidden,
        ]}
      >
        {step === 2 ? (
          <Pressable
            onPress={() => goToStep(1)}
            accessibilityRole="button"
            accessibilityLabel="Back"
            testID="add-back"
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <ArrowLeft size={20} color={colors.ink} strokeWidth={2} />
            <Text style={[styles.backLabel, { color: colors.ink }]}>Back</Text>
          </Pressable>
        ) : null}
        <TopBar
          title={step === 1 ? 'Add a show' : 'Ticket details'}
          large
          rightAction={
            variant === 'tab' ? (
              <SearchTopBarAction />
            ) : (
              <Pressable
                onPress={() => router.back()}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                style={({ pressed }) => [
                  styles.close,
                  { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
                ]}
              >
                <X size={20} color={colors.ink} strokeWidth={2} />
              </Pressable>
            )
          }
        />
      </View>

      {/* Hidden and not gone under the import list: the chat and the scroll position are kept. */}
      <View style={[styles.fill, importOpen && styles.hidden]}>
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
            style={
              isTablet
                ? [styles.tabletRow, step === 2 && styles.tabletRowTicket, { maxWidth: columnMax }]
                : styles.stackBody
            }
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
                {savedCard}
                {step === 1 ? showStep : ticketStep}
              </ContentColumn>
            </NestableScrollContainer>
            <View
              style={isTablet ? styles.sideColumn : styles.dockWrap}
              testID={isTablet ? 'add-side-column' : undefined}
            >
              {isTablet ? preview : null}
              {chat}
            </View>
          </View>
        </KeyboardAvoidingView>
      </TabBarSafeArea>
      </View>

      {importOpen ? (
        <TabBarSafeArea enabled={variant === 'tab'} style={styles.fill}>
          <ImportList
            draft={preview}
            onClose={() => setImportOpen(false)}
            onWallet={() => setWalletSheetOpen(true)}
            onEvent={(event) => {
              const message = onPickMatch(event);
              setImportOpen(false);
              showToast({ kind: 'success', text: message });
            }}
          />
        </TabBarSafeArea>
      ) : null}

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
  fill: { flex: 1 },
  hidden: { display: 'none' },
  headerWrap: {
    width: '100%',
    alignSelf: 'center',
  },
  headerWrapTablet: {
    paddingHorizontal: 16,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 20,
  },
  backLabel: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize },
  pressed: { opacity: 0.7 },
  close: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepTitle: { ...TYPE_RAMP.sectionTitle, fontFamily: 'Figtree 800' },
  stepCount: { fontFamily: 'Figtree 500', fontSize: TYPE_RAMP.bodySmall.fontSize },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  grow: { flexGrow: 1 },
  card: {
    gap: 16,
    padding: 18,
    borderRadius: RADII.lg,
    borderWidth: 1,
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
  tabletRowTicket: { flexDirection: 'row-reverse' },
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
});

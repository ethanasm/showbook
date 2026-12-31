/**
 * Chat bar docked under the Add form. Collapsed it is just the
 * composer; sending a message (or tapping the chat button) expands the
 * thread above it. Each message goes through `enrichment.parseChat` and
 * is written into the form via `onParsed`. Chat never saves: the form
 * is the record, and the header button saves it.
 *
 * For upcoming shows it also searches Ticketmaster and offers a "did
 * you mean one of these?" list; a pick fills the form through
 * `onPickMatch`. Past shows skip the lookup (Ticketmaster only lists
 * upcoming events).
 *
 * The parent keeps the conversation memory (`recentShows`) so a saved
 * show's canonical headliner can be added after the save round-trip.
 */

import React from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { ChevronDown, ChevronRight, Image as ImageIcon, Sparkles, Ticket } from '@/lib/icons';

import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { getDailyLimit, type DailyLimitInfo } from '@/lib/daily-limit';
import { AiConsentSheet, useAiConsent } from '@/components/AiConsent';
import { DailyLimitNotice } from '@/components/DailyLimitNotice';
import { toUserMessage } from '@/lib/errors';
import {
  isUpcomingDateHint,
  tmDateWindow,
  type TmChatMatch,
} from '@/lib/chat-tm-match';
import {
  appendRecent,
  isConversationKind,
  type SessionRecentShow,
} from '@/lib/conversationMemory';
import { chatThreadMaxHeight, clientToday, type ChatParse } from '@/lib/addShow';

const GREETING =
  'Describe the show: headliner, venue, date, in any order. I’ll fill in the form for you to check and save.';

const SUGGESTIONS = [
  'Phoebe Bridgers at the Greek 8/15 GA',
  'Hadestown at Walter Kerr Aug 14 8pm',
  'Tyler the Creator MSG Sep 22 sec 224',
];

const PARSE_ERROR = 'Sorry, I had trouble understanding that. Could you try again with more details?';

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  /** Set on a reply that is the daily-limit notice rather than a bubble. */
  dailyLimit?: DailyLimitInfo;
}

export interface AddChatDockProps {
  /** Writes a parse into the form; returns the assistant's reply. */
  onParsed: (parsed: ChatParse) => string;
  /** Fills the form from a Ticketmaster pick; returns the reply. */
  onPickMatch: (match: TmChatMatch) => string;
  recentShows: SessionRecentShow[];
  setRecentShows: React.Dispatch<React.SetStateAction<SessionRecentShow[]>>;
  onOpenPoster: () => void;
  /** iOS only: explains the Wallet share-sheet import. */
  onOpenWallet?: () => void;
  /**
   * Space under the composer: the home indicator when nothing sits
   * below, or clearance for the tab bar's raised Add button.
   */
  bottomInset: number;
  /**
   * The dock sits right above the system (Liquid Glass) tab bar, so
   * carry its surface on down behind the glass. Otherwise the bar floats
   * over a strip of empty page.
   */
  underTabBar?: boolean;
  /**
   * `dock` (phone, medium): a floating bar under the form whose thread
   * expands above the composer. `panel` (tablet side column): a card
   * that is always open and fills the height it is given.
   */
  layout?: 'dock' | 'panel';
  /** Dock width on medium, centred (the 640pt form column). Full width when unset. */
  dockWidth?: number;
}

export function AddChatDock({
  onParsed,
  onPickMatch,
  recentShows,
  setRecentShows,
  onOpenPoster,
  onOpenWallet,
  bottomInset,
  underTabBar = false,
  layout = 'dock',
  dockWidth,
}: AddChatDockProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { height } = useWindowDimensions();
  // The thread shows the daily-limit notice itself.
  const parse = trpc.enrichment.parseChat.useMutation({ meta: { dailyLimitToast: false } });
  const { ask: askAi, asking, open: askingAi, panel: aiPanel } = useAiConsent();
  const utils = trpc.useUtils();

  const isPanel = layout === 'panel';
  const [expandedState, setExpanded] = React.useState(false);
  // The tablet panel has room to stay open.
  const expanded = isPanel || expandedState;
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);
  const [text, setText] = React.useState('');
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [tmMatches, setTmMatches] = React.useState<TmChatMatch[] | null>(null);
  const [tmSearching, setTmSearching] = React.useState(false);
  const nextId = React.useRef(0);
  const threadRef = React.useRef<ScrollViewInstance>(null);

  // The thread's height cap depends on whether the keyboard is up, so
  // the composer never ends up underneath it.
  React.useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) => setKeyboardHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    // iOS animates the thread shorter along with the keyboard, and a scroll
    // sent before that ends is measured against the old height. So bring the
    // newest reply into view once both have settled.
    let settle: ReturnType<typeof setTimeout> | undefined;
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      clearTimeout(settle);
      settle = setTimeout(() => threadRef.current?.scrollToEnd({ animated: true }), 150);
    });
    return () => {
      show.remove();
      hide.remove();
      shown.remove();
      clearTimeout(settle);
    };
  }, []);

  // Read through a ref so `send` doesn't rebuild on every memory change.
  const recentRef = React.useRef(recentShows);
  recentRef.current = recentShows;

  const busy = parse.isPending || tmSearching;

  const say = React.useCallback((role: ChatMessage['role'], body: string) => {
    nextId.current += 1;
    const id = nextId.current;
    setMessages((prev) => [...prev, { id, role, text: body }]);
  }, []);

  const sayLimit = React.useCallback((limit: DailyLimitInfo, hint: string) => {
    nextId.current += 1;
    const id = nextId.current;
    setMessages((prev) => [...prev, { id, role: 'assistant', text: hint, dailyLimit: limit }]);
  }, []);

  const send = React.useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    // On a no, the message stays in the box, unsent.
    if (!(await askAi())) return;
    say('user', trimmed);
    // Keep anything typed while the saved answer was loading.
    setText((now) => (now === text ? '' : now));
    setTmMatches(null);
    setExpanded(true);

    let parsed: ChatParse;
    try {
      parsed = await parse.mutateAsync({
        freeText: trimmed,
        aiConsent: true,
        // Resolves dates given without a year against the device's day.
        clientToday: clientToday(),
        // In-session memory lets the server resolve "him" / "again"
        // to a headliner named earlier.
        recentShows: recentRef.current.length > 0 ? recentRef.current : undefined,
      });
    } catch (err) {
      const limit = getDailyLimit(err);
      if (limit) sayLimit(limit, 'You can still fill in the form by hand.');
      else say('assistant', toUserMessage(err, PARSE_ERROR));
      return;
    }

    const headliner = parsed.headliner?.trim();
    if (headliner) {
      setRecentShows((prev) =>
        appendRecent(prev, {
          headliner,
          date: parsed.date_hint,
          venue: parsed.venue_hint,
          kind: isConversationKind(parsed.kind_hint) ? parsed.kind_hint : null,
        }),
      );
    }
    say('assistant', onParsed(parsed));

    if (headliner && isUpcomingDateHint(parsed.date_hint)) {
      setTmSearching(true);
      try {
        const { startDate, endDate } = tmDateWindow(parsed.date_hint);
        const matches = (await utils.client.enrichment.searchTM.query({
          headliner,
          startDate,
          endDate,
        })) as TmChatMatch[];
        if (matches.length > 0) {
          setTmMatches(matches);
          say(
            'assistant',
            'I also found these on Ticketmaster. Pick one to fill in the exact venue and lineup.',
          );
        }
      } catch (err) {
        // Best-effort: the form is already filled from the parse. A daily
        // limit is worth saying, so the missing matches are explained.
        const limit = getDailyLimit(err);
        if (limit) sayLimit(limit, 'The form keeps what you told me.');
      } finally {
        setTmSearching(false);
      }
    }
  }, [askAi, text, busy, say, sayLimit, parse, setRecentShows, onParsed, utils]);

  const pickMatch = React.useCallback(
    (match: TmChatMatch) => {
      setTmMatches(null);
      say('assistant', onPickMatch(match));
    },
    [onPickMatch, say],
  );

  const rejectMatches = React.useCallback(() => {
    setTmMatches(null);
    say('assistant', 'OK, the form keeps what you told me.');
  }, [say]);

  const canSend = text.trim().length > 0 && !busy && !asking;
  const starting = messages.length === 0;
  const floating = !isPanel && dockWidth !== undefined;

  const shortcuts = (
    <ScrollView
      horizontal
      style={styles.shortcutsRow}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.shortcuts}
      keyboardShouldPersistTaps="handled"
    >
      <Pressable
        onPress={onOpenPoster}
        accessibilityRole="button"
        accessibilityLabel="Upload a festival poster"
        accessibilityHint="Reads the lineup, name and dates."
        testID="add-festival-poster"
        style={({ pressed }) => [
          styles.shortcut,
          { backgroundColor: pressed ? colors.surfaceHover : colors.surface },
        ]}
      >
        <ImageIcon size={16} color={colors.ink} strokeWidth={1.8} />
        <Text style={[styles.shortcutText, { color: colors.ink }]}>Upload a festival poster</Text>
      </Pressable>
      {onOpenWallet ? (
        <Pressable
          onPress={onOpenWallet}
          accessibilityRole="button"
          accessibilityLabel="Import from Apple Wallet"
          accessibilityHint="Share a .pkpass to Showbook to fill the form."
          testID="add-wallet-import"
          style={({ pressed }) => [
            styles.shortcut,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surface },
          ]}
        >
          <Ticket size={16} color={colors.ink} strokeWidth={1.8} />
          <Text style={[styles.shortcutText, { color: colors.ink }]}>Import from Apple Wallet</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );

  const thread = (
    <ScrollView
      ref={threadRef}
      style={isPanel ? styles.panelThread : undefined}
      contentContainerStyle={styles.thread}
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={() => threadRef.current?.scrollToEnd({ animated: true })}
    >
      {isPanel ? null : <Bubble role="assistant" text={GREETING} />}
      {starting ? (
        <View style={styles.starters}>
          {SUGGESTIONS.map((sug) => (
            <Pressable
              key={sug}
              onPress={() => setText(sug)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.suggestion,
                { backgroundColor: pressed ? colors.surfaceHover : isPanel ? colors.bg : colors.surface },
              ]}
            >
              <Text style={[styles.suggestionText, { color: colors.ink }]}>{sug}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {messages.map((m) =>
        m.dailyLimit ? (
          <DailyLimitNotice key={m.id} compact limit={m.dailyLimit} hint={m.text} />
        ) : (
          <Bubble key={m.id} role={m.role} text={m.text} onPanel={isPanel} />
        ),
      )}
      {busy ? (
        <View style={styles.pending}>
          <ActivityIndicator size="small" color={colors.muted} />
          <Text style={[styles.pendingText, { color: colors.muted }]}>
            {tmSearching ? 'Checking Ticketmaster…' : 'Reading that…'}
          </Text>
        </View>
      ) : null}
      {tmMatches && tmMatches.length > 0 ? (
        <View style={styles.matches}>
          {tmMatches.map((m) => (
            <Pressable
              key={m.tmEventId}
              onPress={() => pickMatch(m)}
              accessibilityRole="button"
              accessibilityLabel={`Use ${m.name} from Ticketmaster`}
              testID="chat-tm-match"
              style={({ pressed }) => [
                styles.match,
                {
                  backgroundColor: pressed
                    ? colors.surfaceHover
                    : isPanel
                      ? colors.bg
                      : colors.surface,
                },
              ]}
            >
              <View style={[styles.matchIcon, { backgroundColor: tokens.kindTint('concert') }]}>
                <Ticket size={16} color={tokens.kindInk('concert')} strokeWidth={1.8} />
              </View>
              <View style={styles.matchBody}>
                <Text numberOfLines={1} style={[styles.matchTitle, { color: colors.ink }]}>
                  {m.name}
                </Text>
                <Text numberOfLines={1} style={[styles.matchSub, { color: colors.muted }]}>
                  {[m.venueName, m.venueCity, m.date].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
            </Pressable>
          ))}
          <Pressable
            onPress={rejectMatches}
            accessibilityRole="button"
            accessibilityLabel="None of these"
            testID="chat-tm-reject"
            style={({ pressed }) => [
              styles.reject,
              { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
            ]}
          >
            <Text style={[styles.rejectText, { color: colors.ink }]}>None of these</Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );

  const composer = (
    <View
      style={[
        styles.composerPill,
        { backgroundColor: isPanel ? colors.bg : colors.surface },
      ]}
    >
      {isPanel ? (
        <Sparkles size={18} color={colors.muted} strokeWidth={1.8} style={styles.panelSpark} />
      ) : (
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Hide chat' : 'Show chat'}
          testID="add-chat-toggle"
          style={({ pressed }) => [
            styles.iconBtn,
            (pressed || expanded) && { backgroundColor: colors.surfaceHover },
          ]}
        >
          <Sparkles size={18} color={expanded ? colors.ink : colors.muted} strokeWidth={1.8} />
          {!expanded && messages.length > 0 ? (
            <View style={[styles.dot, { backgroundColor: colors.accent, borderColor: colors.surface }]} />
          ) : null}
        </Pressable>
      )}
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={isPanel ? 'Describe your show' : 'Describe the show'}
        placeholderTextColor={colors.muted}
        multiline
        numberOfLines={1}
        // Return sends, like the web composer's Enter. The input stays
        // multiline so a long description still wraps.
        returnKeyType="send"
        submitBehavior="submit"
        onSubmitEditing={() => void send()}
        editable={!busy}
        style={[styles.input, { color: colors.ink }]}
        testID="add-chat-input"
      />
      {/* The poster shortcut above covers this until the chat starts. */}
      {starting ? null : (
        <Pressable
          onPress={onOpenPoster}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel="Attach a festival poster"
          style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: colors.surfaceHover }]}
        >
          <ImageIcon size={18} color={colors.muted} strokeWidth={1.8} />
        </Pressable>
      )}
      <Pressable
        onPress={() => void send()}
        disabled={!canSend}
        accessibilityRole="button"
        accessibilityLabel="Send"
        accessibilityState={{ disabled: !canSend }}
        testID="add-chat-send"
        style={({ pressed }) => [
          styles.sendBtn,
          {
            backgroundColor: canSend || busy ? colors.ink : colors.surfaceHover,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.bg} />
        ) : (
          <Text style={[styles.sendText, { color: canSend ? colors.bg : colors.muted }]}>Send</Text>
        )}
      </Pressable>
    </View>
  );

  if (isPanel) {
    return (
      <View style={[styles.panel, { backgroundColor: colors.surface }]} testID="add-chat-dock">
        <Text style={[styles.panelTitle, { color: colors.ink }]}>Fill it in by chat</Text>
        <Text style={[styles.panelSub, { color: colors.muted }]}>
          Describe the show or attach a poster, and the form fills itself.
        </Text>
        {starting ? shortcuts : null}
        <View style={styles.panelThreadWrap} testID="add-chat-thread">
          {thread}
        </View>
        {composer}
        <AiConsentSheet open={askingAi} panel={aiPanel} />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.dockOuter,
        floating && { paddingHorizontal: 0, alignItems: 'center', paddingBottom: 10 },
      ]}
      pointerEvents="box-none"
    >
      <AiConsentSheet open={askingAi} panel={aiPanel} />
      <View
        style={[
          styles.dock,
          FLOAT_SHADOW,
          { backgroundColor: colors.float, borderColor: colors.rule },
          floating
            ? { width: dockWidth, borderRadius: RADII.lg }
            : { alignSelf: 'stretch', borderTopLeftRadius: RADII.lg, borderTopRightRadius: RADII.lg },
        ]}
        testID="add-chat-dock"
      >
        {expanded ? (
          <View
            style={[styles.dockThread, { maxHeight: chatThreadMaxHeight(height, keyboardHeight) }]}
            testID="add-chat-thread"
          >
            <View style={styles.threadHeader}>
              <Text style={[styles.threadTitle, { color: colors.ink }]}>Chat</Text>
              <Pressable
                onPress={() => setExpanded(false)}
                accessibilityRole="button"
                accessibilityLabel="Hide chat"
                testID="add-chat-collapse"
                style={({ pressed }) => [
                  styles.iconBtn,
                  pressed && { backgroundColor: colors.surfaceHover },
                ]}
              >
                <ChevronDown size={20} color={colors.muted} strokeWidth={2} />
              </Pressable>
            </View>
            {thread}
          </View>
        ) : null}
        {starting ? shortcuts : null}
        {/* The keyboard covers the tab bar and home indicator, so the inset
            only applies while it is down. */}
        <View style={{ paddingBottom: 8 + (keyboardHeight > 0 || floating ? 0 : bottomInset) }}>
          {composer}
        </View>
        {underTabBar && !floating ? (
          <View
            pointerEvents="none"
            style={[styles.underBar, { backgroundColor: colors.float }]}
          />
        ) : null}
      </View>
    </View>
  );
}

function Bubble({
  role,
  text,
  onPanel = false,
}: {
  role: ChatMessage['role'];
  text: string;
  onPanel?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const mine = role === 'user';
  return (
    <View
      style={[
        styles.bubble,
        mine
          ? { alignSelf: 'flex-end', backgroundColor: colors.ink }
          : { alignSelf: 'flex-start', backgroundColor: onPanel ? colors.bg : colors.surface },
      ]}
    >
      <Text style={[styles.bubbleText, { color: mine ? colors.bg : colors.ink }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // The dock, its column and the thread all shrink, so a short window takes
  // height from the thread and never from the composer.
  dockOuter: { flexShrink: 1, minHeight: 0 },
  // Datebook `.float`: the chat sits on the page as a floating surface.
  dock: {
    flexShrink: 1,
    minHeight: 0,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingTop: 10,
    paddingHorizontal: 16,
    gap: 8,
  },
  // Overflows the dock's bottom edge to fill the space behind the glass
  // tab bar; taller than any bar so it always reaches the screen edge.
  // Pinned by `bottom`, not `top: '100%'`: Yoga resolves that against the
  // padded height and would start it over the composer. The -1 sides
  // cover the dock's side borders.
  underBar: {
    position: 'absolute',
    bottom: -160,
    left: -1,
    right: -1,
    height: 160,
  },
  dockThread: { flexShrink: 1, minHeight: 0 },
  threadHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  threadTitle: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  thread: {
    paddingVertical: 8,
    gap: 8,
  },
  bubble: {
    maxWidth: '88%',
    borderRadius: RADII.md,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  bubbleText: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 20,
  },
  starters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  suggestion: {
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: RADII.pill,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  suggestionText: {
    fontFamily: 'Figtree 500',
    fontSize: 14,
  },
  shortcutsRow: { flexShrink: 0 },
  shortcuts: {
    gap: 6,
  },
  shortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
  },
  shortcutText: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
  },
  pending: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pendingText: {
    fontFamily: 'Figtree 400',
    fontSize: 13,
  },
  matches: {
    gap: 8,
  },
  match: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    borderRadius: RADII.md,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  matchIcon: {
    width: 34,
    height: 34,
    borderRadius: RADII.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  matchTitle: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  matchSub: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
  },
  reject: {
    alignSelf: 'flex-start',
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
  },
  rejectText: {
    fontFamily: 'Figtree 600',
    fontSize: 13,
  },
  // Composer: one pill holding the chat toggle, input, attach and Send.
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    borderRadius: RADII.lg,
    padding: 4,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelSpark: {
    marginLeft: 12,
    marginBottom: 11,
  },
  dot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 9,
    height: 9,
    borderRadius: RADII.pill,
    borderWidth: 2,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 110,
    fontFamily: 'Figtree 400',
    fontSize: 15,
    lineHeight: 20,
    paddingHorizontal: 6,
    paddingTop: Platform.OS === 'ios' ? 10 : 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
  },
  sendBtn: {
    minWidth: 64,
    height: 40,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  // Tablet side column card.
  panel: {
    flex: 1,
    minHeight: 0,
    borderRadius: RADII.lg,
    padding: 20,
    gap: 12,
  },
  panelTitle: {
    fontFamily: 'Figtree 800',
    fontSize: 16,
  },
  panelSub: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 20,
  },
  panelThreadWrap: {
    flex: 1,
    minHeight: 0,
  },
  panelThread: {
    flex: 1,
  },
});

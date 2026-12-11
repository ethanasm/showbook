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
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  MessageCircle,
  Ticket,
} from 'lucide-react-native';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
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
}

export function AddChatDock({
  onParsed,
  onPickMatch,
  recentShows,
  setRecentShows,
  onOpenPoster,
  onOpenWallet,
  bottomInset,
}: AddChatDockProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { height } = useWindowDimensions();
  const parse = trpc.enrichment.parseChat.useMutation();
  const utils = trpc.useUtils();

  const [expanded, setExpanded] = React.useState(false);
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);
  const [text, setText] = React.useState('');
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [tmMatches, setTmMatches] = React.useState<TmChatMatch[] | null>(null);
  const [tmSearching, setTmSearching] = React.useState(false);
  const nextId = React.useRef(0);
  const threadRef = React.useRef<ScrollView>(null);

  // The thread's height cap depends on whether the keyboard is up, so
  // the composer never ends up underneath it.
  React.useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) => setKeyboardHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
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

  const send = React.useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    say('user', trimmed);
    setText('');
    setTmMatches(null);
    setExpanded(true);

    let parsed: ChatParse;
    try {
      parsed = await parse.mutateAsync({
        freeText: trimmed,
        // Resolves dates given without a year against the device's day.
        clientToday: clientToday(),
        // In-session memory lets the server resolve "him" / "again"
        // to a headliner named earlier.
        recentShows: recentRef.current.length > 0 ? recentRef.current : undefined,
      });
    } catch (err) {
      say('assistant', toUserMessage(err, PARSE_ERROR));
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
      } catch {
        // Best-effort: the form is already filled from the parse.
      } finally {
        setTmSearching(false);
      }
    }
  }, [text, busy, say, parse, setRecentShows, onParsed, utils]);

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

  const canSend = text.trim().length > 0 && !busy;

  return (
    <View
      style={[styles.dock, { borderTopColor: colors.rule, backgroundColor: colors.surface }]}
      testID="add-chat-dock"
    >
      {expanded ? (
        <View
          style={{ maxHeight: chatThreadMaxHeight(height, keyboardHeight) }}
          testID="add-chat-thread"
        >
          <View style={[styles.threadHeader, { borderBottomColor: colors.rule }]}>
            <Text style={[styles.threadTitle, { color: colors.muted }]}>CHAT</Text>
            <Pressable
              onPress={() => setExpanded(false)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Hide chat"
              testID="add-chat-collapse"
            >
              <ChevronDown size={18} color={colors.muted} strokeWidth={2} />
            </Pressable>
          </View>
          <ScrollView
            ref={threadRef}
            contentContainerStyle={styles.thread}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => threadRef.current?.scrollToEnd({ animated: true })}
          >
            <Bubble role="assistant" text={GREETING} />
            {messages.length === 0 ? (
              <View style={styles.starters}>
                {SUGGESTIONS.map((s) => (
                  <Pressable
                    key={s}
                    onPress={() => setText(s)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.suggestion,
                      { borderColor: colors.rule, backgroundColor: colors.bg },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Text style={[styles.suggestionText, { color: colors.muted }]}>{s}</Text>
                  </Pressable>
                ))}
                <Door
                  icon={<ImageIcon size={16} color={colors.accentStrong} strokeWidth={1.8} />}
                  title="Upload a festival poster"
                  sub="Reads the lineup, name and dates."
                  onPress={onOpenPoster}
                  testID="add-festival-poster"
                />
                {onOpenWallet ? (
                  <Door
                    icon={<Ticket size={16} color={colors.accentStrong} strokeWidth={1.8} />}
                    title="Import from Apple Wallet"
                    sub="Share a .pkpass to Showbook to fill the form."
                    onPress={onOpenWallet}
                    testID="add-wallet-import"
                  />
                ) : null}
              </View>
            ) : null}
            {messages.map((m) => (
              <Bubble key={m.id} role={m.role} text={m.text} />
            ))}
            {busy ? (
              <View style={styles.pending}>
                <ActivityIndicator size="small" color={colors.accentStrong} />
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
                      styles.door,
                      { borderColor: colors.rule, backgroundColor: colors.bg },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View style={[styles.doorIcon, { backgroundColor: colors.surfaceRaised }]}>
                      <Ticket size={16} color={colors.accentStrong} strokeWidth={1.8} />
                    </View>
                    <View style={styles.doorBody}>
                      <Text numberOfLines={1} style={[styles.doorTitle, { color: colors.ink }]}>
                        {m.name}
                      </Text>
                      <Text numberOfLines={1} style={[styles.doorSub, { color: colors.muted }]}>
                        {[m.venueName, m.venueCity, m.date].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
                  </Pressable>
                ))}
                <Pressable
                  onPress={rejectMatches}
                  accessibilityRole="button"
                  accessibilityLabel="None of these"
                  testID="chat-tm-reject"
                  style={({ pressed }) => [styles.reject, pressed && { opacity: 0.7 }]}
                >
                  <Text style={[styles.rejectText, { color: colors.accentStrong }]}>None of these</Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
        </View>
      ) : null}

      {/* The keyboard covers the tab bar and home indicator, so the inset
          only applies while it is down. */}
      <View
        style={[styles.composer, { paddingBottom: 10 + (keyboardHeight > 0 ? 0 : bottomInset) }]}
      >
        <Pressable
          onPress={() => setExpanded((v) => !v)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Hide chat' : 'Show chat'}
          testID="add-chat-toggle"
          style={[styles.iconBtn, expanded && { backgroundColor: colors.accentFaded }]}
        >
          <MessageCircle size={18} color={expanded ? colors.accentStrong : colors.muted} strokeWidth={2} />
          {!expanded && messages.length > 0 ? (
            <View style={[styles.dot, { backgroundColor: colors.accent }]} />
          ) : null}
        </Pressable>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Describe the show…"
          placeholderTextColor={colors.faint}
          multiline
          numberOfLines={1}
          // Return sends, like the web composer's Enter. The input stays
          // multiline so a long description still wraps.
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={() => void send()}
          editable={!busy}
          style={[
            styles.input,
            { color: colors.ink, backgroundColor: colors.bg, borderColor: colors.rule },
          ]}
          testID="add-chat-input"
        />
        <Pressable
          onPress={onOpenPoster}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Attach a festival poster"
          style={styles.iconBtn}
        >
          <ImageIcon size={18} color={colors.muted} strokeWidth={2} />
        </Pressable>
        <Pressable
          onPress={() => void send()}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Send"
          testID="add-chat-send"
          style={({ pressed }) => [
            styles.sendBtn,
            {
              backgroundColor: text.trim().length > 0 ? colors.accent : colors.rule,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={colors.accentText} />
          ) : (
            <ArrowRight size={18} color={colors.accentText} strokeWidth={2.4} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

function Bubble({ role, text }: { role: ChatMessage['role']; text: string }): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const mine = role === 'user';
  return (
    <View
      style={[
        styles.bubble,
        mine
          ? { alignSelf: 'flex-end', backgroundColor: colors.accentFaded }
          : { alignSelf: 'flex-start', backgroundColor: colors.bg },
      ]}
    >
      <Text style={[styles.bubbleText, { color: colors.ink }]}>{text}</Text>
    </View>
  );
}

function Door({
  icon,
  title,
  sub,
  onPress,
  testID,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
  onPress: () => void;
  testID: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      testID={testID}
      style={({ pressed }) => [
        styles.door,
        { borderColor: colors.rule, backgroundColor: colors.bg },
        pressed && { opacity: 0.85 },
      ]}
    >
      <View style={[styles.doorIcon, { backgroundColor: colors.surfaceRaised }]}>{icon}</View>
      <View style={styles.doorBody}>
        <Text style={[styles.doorTitle, { color: colors.ink }]}>{title}</Text>
        <Text style={[styles.doorSub, { color: colors.muted }]}>{sub}</Text>
      </View>
      <ChevronRight size={16} color={colors.faint} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dock: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  threadHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  threadTitle: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
  },
  thread: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  bubble: {
    maxWidth: '88%',
    borderRadius: RADII.lg,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  bubbleText: {
    fontFamily: 'Geist Sans',
    fontSize: 14,
    lineHeight: 19,
  },
  starters: {
    gap: 8,
    marginTop: 4,
  },
  suggestion: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  suggestionText: {
    fontFamily: 'Geist Sans',
    fontSize: 13,
    lineHeight: 18,
  },
  pending: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pendingText: {
    fontFamily: 'Geist Sans',
    fontSize: 13,
  },
  matches: {
    gap: 8,
  },
  reject: {
    paddingVertical: 6,
    alignSelf: 'flex-start',
  },
  rejectText: {
    fontFamily: 'Geist Sans 600',
    fontSize: 13,
  },
  door: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.lg,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  doorIcon: {
    width: 32,
    height: 32,
    borderRadius: RADII.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doorBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  doorTitle: {
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
  },
  doorSub: {
    fontFamily: 'Geist Sans',
    fontSize: 12,
    lineHeight: 16,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  iconBtn: {
    width: 36,
    height: 40,
    borderRadius: RADII.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: 8,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 110,
    fontFamily: 'Geist Sans',
    fontSize: 15,
    lineHeight: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.lg,
    paddingHorizontal: 12,
    paddingTop: Platform.OS === 'ios' ? 10 : 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

/**
 * NotesTab (mobile) — single multiline TextInput bound to `shows.notes`
 * with quick-prompt buttons that append a labeled prompt at the cursor.
 * Auto-saves on a debounce, and on the way out, so the user never has to
 * hit a Save button.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { SaveOutcome } from '@/lib/mutations';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { SectionFrame } from './SectionFrame';

const PROMPTS_PRE = [
  'Songs I want to hear',
  "Who I'm going with",
  'Pre-show plan',
  'What this show means to me',
];
const PROMPTS_POST = [
  'My favorite moment',
  'Who I went with · vibe',
  "A song I'll never forget",
  'Would I see them again?',
];

export interface NotesTabProps {
  isPast: boolean;
  notes: string;
  onSave: (next: string) => Promise<SaveOutcome<unknown>>;
}

export function NotesTab({
  isPast,
  notes,
  onSave,
}: NotesTabProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const [draft, setDraft] = React.useState(notes);
  const [status, setStatus] = React.useState<string | null>(null);
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const prompts = isPast ? PROMPTS_POST : PROMPTS_PRE;

  const draftRef = React.useRef(notes);
  /** The text as last saved here or loaded. */
  const savedRef = React.useRef(notes);
  const onSaveRef = React.useRef(onSave);
  React.useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  const edit = React.useCallback((value: string) => {
    draftRef.current = value;
    setDraft(value);
  }, []);

  const savesInFlight = React.useRef(0);

  // Take a newer copy, unless there is typing it would wipe out. While a save
  // is on its way, whatever arrives may be from before it.
  React.useEffect(() => {
    if (savesInFlight.current > 0) return;
    if (draftRef.current === savedRef.current) edit(notes);
    savedRef.current = notes;
  }, [notes, edit]);

  const save = React.useCallback(async () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = null;
    const value = draftRef.current;
    if (value === savedRef.current) return;
    setStatus('saving…');
    const before = savedRef.current;
    savedRef.current = value;
    savesInFlight.current += 1;
    try {
      const outcome = await onSaveRef.current(value);
      setStatus(
        outcome.status === 'queued'
          ? `saved on this phone · syncs when ${outcome.signedOut ? 'you sign in again' : "you're back online"}`
          : `saved ${new Date().toLocaleTimeString()}`,
      );
    } catch {
      if (savedRef.current === value) savedRef.current = before;
      setStatus("couldn't save this note · change it to try again");
    } finally {
      savesInFlight.current -= 1;
    }
  }, []);

  const schedule = React.useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void save(), 600);
  }, [save]);

  const handleChange = React.useCallback(
    (value: string) => {
      edit(value);
      schedule();
    },
    [edit, schedule],
  );

  const appendPrompt = React.useCallback(
    (prompt: string) => {
      const next =
        draft.length === 0
          ? `${prompt}: `
          : `${draft.trimEnd()}\n\n${prompt}: `;
      edit(next);
      schedule();
    },
    [draft, edit, schedule],
  );

  // Leaving before the pause is up still saves.
  React.useEffect(
    () => () => {
      if (debounceRef.current) void save();
    },
    [save],
  );

  return (
    <View testID="show-tab-notes">
      <SectionFrame title="Your notes">
        <View style={[styles.card, { backgroundColor: colors.surface }]}>
        <TextInput
          multiline
          maxLength={5000}
          value={draft}
          onChangeText={handleChange}
          placeholder={
            isPast
              ? 'Capture a memory before it fades — what blew you away, the people, the walk home.'
              : "Capture a thought before the show — what you're hoping to hear, who you're going with."
          }
          placeholderTextColor={colors.faint}
          accessibilityLabel="Show notes"
          testID="show-notes-textarea"
          style={[
            styles.input,
            {
              color: colors.ink,
              backgroundColor: colors.bg,
            },
          ]}
        />
        <Text style={[styles.savedLine, { color: colors.muted }]}>
          {status ?? 'only you see this · auto-saves as you type'}
        </Text>
        </View>
      </SectionFrame>
      <SectionFrame title="Quick prompts">
        <View style={styles.promptCol}>
          {prompts.map((prompt) => (
            <Pressable
              key={prompt}
              onPress={() => appendPrompt(prompt)}
              accessibilityRole="button"
              accessibilityLabel={prompt}
              style={({ pressed }) => [
                styles.promptButton,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
            >
              <Text style={[styles.promptLabel, { color: colors.ink }]}>
                + {prompt}
              </Text>
            </Pressable>
          ))}
        </View>
      </SectionFrame>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADII.lg,
    padding: 12,
    gap: 8,
  },
  input: {
    minHeight: 180,
    padding: 14,
    fontFamily: 'Figtree 400',
    fontSize: 16,
    lineHeight: 24,
    borderRadius: RADII.md,
    textAlignVertical: 'top',
  },
  savedLine: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: 2,
  },
  promptCol: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  promptButton: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
  },
  promptLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
  },
});

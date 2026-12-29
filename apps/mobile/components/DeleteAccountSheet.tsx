/**
 * Delete the signed-in account, from the Me screen. Mirrors the web
 * Preferences modal: type DELETE, and it is gone at once. Both app stores
 * require this inside the app. Online only: a queued deletion that runs
 * hours later would surprise people.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Sheet } from './Sheet';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';

// First-frame guess for Sheet `fit`, which measures after.
const BODY_HEIGHT = 4 + 24 + 57 + 69 + 50 + 3 * 12 + 16;

export function DeleteAccountSheet({
  open,
  onClose,
  email,
  onDeleted,
}: {
  open: boolean;
  onClose: () => void;
  email: string | null;
  onDeleted: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const deletion = trpc.account.delete.useMutation();
  const [typed, setTyped] = React.useState('');
  React.useEffect(() => {
    if (open) setTyped('');
  }, [open]);
  const ready = typed.trim().toUpperCase() === 'DELETE' && !deletion.isPending;

  const submit = async (): Promise<void> => {
    if (!ready) return;
    try {
      await deletion.mutateAsync({ confirmation: 'DELETE' });
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, 'Could not delete your account') });
      return;
    }
    onClose();
    showToast({ kind: 'success', text: 'Account deleted' });
    onDeleted();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={BODY_HEIGHT}
      bodyStyle={styles.body}
      bodyTestID="delete-account-sheet"
      bodyKeyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.title, { color: colors.ink }]}>Delete your account?</Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        This erases every show, setlist, photo, note and follow{email ? ` for ${email}` : ''}. It
        can&apos;t be undone.
      </Text>

      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.muted }]}>TYPE DELETE TO CONFIRM</Text>
        <TextInput
          value={typed}
          onChangeText={setTyped}
          autoFocus
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={12}
          accessibilityLabel="Type DELETE to confirm"
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
          testID="delete-account-input"
          style={[styles.input, { color: colors.ink, backgroundColor: colors.surfaceRaised }]}
        />
      </View>

      <View style={styles.actionsRow}>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          style={({ pressed }) => [
            styles.cancelBtn,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Text style={[styles.cancelLabel, { color: colors.ink }]}>Cancel</Text>
        </Pressable>
        <Pressable
          onPress={() => void submit()}
          disabled={!ready}
          accessibilityRole="button"
          accessibilityLabel="Delete account"
          accessibilityState={{ disabled: !ready }}
          testID="delete-account-confirm"
          style={({ pressed }) => [
            styles.confirmBtn,
            { backgroundColor: colors.danger, opacity: !ready ? 0.5 : pressed ? 0.85 : 1 },
          ]}
        >
          <Text style={[styles.confirmLabel, { color: colors.bg }]}>
            {deletion.isPending ? 'Deleting…' : 'Delete account'}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
    gap: 12,
  },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: 20 * -0.02,
  },
  hint: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 19,
    marginBottom: 4,
  },
  field: {
    gap: 6,
  },
  label: {
    fontFamily: 'Figtree 600',
    fontSize: 12,
    letterSpacing: 0.6,
  },
  // Datebook inputs are filled, not outlined.
  input: {
    fontFamily: 'Figtree 500',
    fontSize: 16,
    minHeight: 48,
    borderRadius: RADII.sm,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 6,
  },
  cancelBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
  },
  cancelLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  confirmBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
  },
  confirmLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
});

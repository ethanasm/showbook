/**
 * "Delete shows or account" on Me: pick one, then type DELETE. Both app
 * stores require account deletion inside the app. Mirrors web Settings.
 * Online only: a queued deletion that runs hours later would surprise people.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';

import { APPLE_DELETE_NOTE } from '@showbook/shared';
import { Sheet } from './Sheet';
import { SettingsRow, SettingsSection } from './settings/SettingsList';
import { invalidateAllShowsLists } from '@/lib/cache';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useSubscription } from '@/lib/useSubscription';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';

// First-frame guess for Sheet `fit`, which measures after.
const BODY_HEIGHT = 4 + 24 + 57 + 69 + 50 + 3 * 12 + 16;

type Target = 'shows' | 'account';

const COPY: Record<Target, { title: string; failed: string; done: string; action: string }> = {
  shows: {
    title: 'Delete all your shows?',
    action: 'Delete all shows',
    failed: 'Could not delete your shows',
    done: 'All shows deleted',
  },
  account: {
    title: 'Delete your account?',
    action: 'Delete account',
    failed: 'Could not delete your account',
    done: 'Account deleted',
  },
};

export function DeleteDataSheet({
  open,
  onClose,
  email,
  onAccountDeleted,
}: {
  open: boolean;
  onClose: () => void;
  email: string | null;
  onAccountDeleted: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const deleteAccount = trpc.account.delete.useMutation();
  const deleteShows = trpc.shows.deleteAll.useMutation();
  const [target, setTarget] = React.useState<Target | null>(null);
  const [typed, setTyped] = React.useState('');
  React.useEffect(() => {
    if (!open) return;
    setTarget(null);
    setTyped('');
  }, [open]);
  const { status } = useSubscription({ enabled: open });
  const pays = status?.stores.includes('stripe') === true;
  const paysApple = status?.stores.includes('app_store') === true && !status.pretend;
  const withdrawal = trpc.subscription.withdrawal.useQuery(undefined, { enabled: open && pays });
  const pending = deleteAccount.isPending || deleteShows.isPending;
  const ready = target !== null && typed.trim().toUpperCase() === 'DELETE' && !pending;

  const submit = async (): Promise<void> => {
    if (!ready) return;
    try {
      if (target === 'account') await deleteAccount.mutateAsync({ confirmation: 'DELETE' });
      else await deleteShows.mutateAsync();
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, COPY[target].failed) });
      return;
    }
    onClose();
    showToast({ kind: 'success', text: COPY[target].done });
    if (target === 'account') onAccountDeleted();
    else {
      invalidateAllShowsLists(queryClient, utils);
      // Venue and artist pages, the map and the counts are all built from shows.
      void queryClient.invalidateQueries();
    }
  };

  const sheet = (children: React.ReactNode): React.JSX.Element => (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={BODY_HEIGHT}
      bodyStyle={styles.body}
      bodyTestID="delete-data-sheet"
      bodyKeyboardShouldPersistTaps="handled"
    >
      {children}
    </Sheet>
  );

  if (target === null) {
    return sheet(
      <>
        <Text style={[styles.title, { color: colors.ink }]}>Delete shows or account</Text>
        <SettingsSection style={styles.choices}>
          <SettingsRow
            label="Delete all shows"
            detail="Keeps your account and everything you follow"
            destructive
            accessory="chevron"
            onPress={() => setTarget('shows')}
            testID="delete-choose-shows"
          />
          <SettingsRow
            label="Delete account"
            detail="Erases everything, right away"
            destructive
            accessory="chevron"
            onPress={() => setTarget('account')}
            testID="delete-choose-account"
          />
        </SettingsSection>
      </>,
    );
  }

  const copy = COPY[target];
  return sheet(
    <>
      <Text style={[styles.title, { color: colors.ink }]}>{copy.title}</Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        {target === 'account'
          ? `This erases every show, setlist, photo, note and follow${email ? ` for ${email}` : ''}.`
          : 'This erases every show with its setlist, photos and notes. Your account and everything you follow stay.'}{' '}
        It can&apos;t be undone.
        {target === 'account' && paysApple ? ` ${APPLE_DELETE_NOTE}` : ''}
        {target === 'account' && withdrawal.data?.refund
          ? ' You can still get your last payment back: withdraw from the contract on the website first.'
          : ''}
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
          testID="delete-input"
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
          accessibilityLabel={copy.action}
          accessibilityState={{ disabled: !ready }}
          testID="delete-confirm"
          style={({ pressed }) => [
            styles.confirmBtn,
            { backgroundColor: colors.danger, opacity: !ready ? 0.5 : pressed ? 0.85 : 1 },
          ]}
        >
          <Text style={[styles.confirmLabel, { color: colors.bg }]}>
            {pending ? 'Deleting…' : copy.action}
          </Text>
        </Pressable>
      </View>
    </>,
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
    gap: 12,
  },
  choices: { marginTop: 0 },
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

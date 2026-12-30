/**
 * The question asked before anything the user types, uploads or saves goes
 * to the AI service (Apple guideline 5.1.2(i)). Same words as the website's
 * `AiConsentModal`; the server refuses the calls without a yes.
 *
 * `useAiConsent().ask()` resolves true when the user has agreed, asking first
 * if they haven't. The question is drawn from `panel`:
 *   - `AiConsentSheet` where nothing else is in the way (chat, Me).
 *   - `AiConsentPanel` in place of the content on the poster and playbill
 *     surfaces. Those open the photo picker next, and iOS can't present it
 *     while a second sheet is still closing.
 */

import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { AI_CONSENT, aiConsentFooter, isDemoUserId } from '@showbook/shared';

import { Sheet } from './Sheet';
import { Button } from './design-system';
import { useAuth } from '@/lib/auth';
import { API_URL } from '@/lib/env';
import { useFeedback } from '@/lib/feedback';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

export interface AiConsentPanelProps {
  submitting: boolean;
  error: string | null;
  onAccept: () => void;
  onCancel: () => void;
}

// The demo account is shared and read-only, so a visitor's yes is kept here
// instead of on the account. It belongs to one sign-in: the next visitor on
// this phone has another token and is asked again.
let demoYesToken: string | null = null;
const demoListeners = new Set<() => void>();
function setDemoYes(token: string | null): void {
  demoYesToken = token;
  demoListeners.forEach((notify) => notify());
}
function subscribeDemo(notify: () => void): () => void {
  demoListeners.add(notify);
  return () => demoListeners.delete(notify);
}

export function useAiConsent(): {
  accepted: boolean;
  /** False until the saved answer is known. */
  ready: boolean;
  /** A second call while the first is still going is a no. */
  ask: () => Promise<boolean>;
  /** From the call to `ask` until it resolves. */
  asking: boolean;
  /** Ends an `ask` as a no, for when its sheet closes. */
  cancel: () => void;
  /** Takes back the yes. */
  turnOff: () => void;
  turningOff: boolean;
  open: boolean;
  panel: AiConsentPanelProps;
} {
  const { token, user } = useAuth();
  const isDemo = isDemoUserId(user?.id);
  const utils = trpc.useUtils();
  const prefs = trpc.preferences.get.useQuery(undefined, { enabled: Boolean(token) });
  const demoYes =
    React.useSyncExternalStore(subscribeDemo, () => demoYesToken) === token && token !== null;
  const { showToast } = useFeedback();
  // "always": offline has to fail and say so, not wait for a connection.
  const save = trpc.preferences.setAiConsent.useMutation({ networkMode: 'always' });
  const { mutateAsync } = save;
  const off = trpc.preferences.setAiConsent.useMutation({
    networkMode: 'always',
    onSuccess: () => utils.preferences.get.invalidate(),
    onError: () => showToast({ kind: 'error', text: "Couldn't save that. Please try again." }),
  });

  const [open, setOpen] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const askingRef = React.useRef(false);
  // Goes up when an ask ends, so an answer that loads after that is ignored.
  const runRef = React.useRef(0);
  const resolveRef = React.useRef<((ok: boolean) => void) | null>(null);

  const end = React.useCallback((ok: boolean) => {
    runRef.current += 1;
    askingRef.current = false;
    resolveRef.current?.(ok);
    resolveRef.current = null;
  }, []);
  const settle = React.useCallback(
    (ok: boolean) => {
      setOpen(false);
      setAsking(false);
      end(ok);
    },
    [end],
  );
  // Leaving the screen with the question open is a no.
  React.useEffect(() => () => end(false), [end]);

  const ask = React.useCallback(async () => {
    if (isDemo && demoYes) return true;
    if (askingRef.current) return false;
    askingRef.current = true;
    setAsking(true);
    const run = runRef.current;
    // Read it fresh: it may have been turned off on the website. Through the
    // plain client, because a React Query fetch waits for a connection.
    const latest = await utils.client.preferences.get
      .query()
      .then((data) => {
        utils.preferences.get.setData(undefined, data);
        return data;
      })
      .catch(() => utils.preferences.get.getData());
    if (run !== runRef.current) return false;
    if (latest?.preferences?.acceptedAiAt != null) {
      settle(true);
      return true;
    }
    setError(null);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, [demoYes, isDemo, settle, utils]);

  const onAccept = React.useCallback(async () => {
    if (isDemo) {
      setDemoYes(token);
      settle(true);
      return;
    }
    setError(null);
    try {
      const preferences = await mutateAsync({ accepted: true });
      utils.preferences.get.setData(undefined, (prev) =>
        prev && preferences ? { ...prev, preferences } : prev,
      );
      settle(true);
    } catch {
      setError(AI_CONSENT.saveFailed);
    }
  }, [isDemo, mutateAsync, settle, token, utils]);

  return {
    accepted: isDemo ? demoYes : prefs.data?.preferences?.acceptedAiAt != null,
    ready: isDemo || prefs.data?.preferences != null,
    ask,
    asking,
    cancel: () => settle(false),
    turnOff: () => {
      if (isDemo) setDemoYes(null);
      else off.mutate({ accepted: false });
    },
    turningOff: off.isPending,
    open,
    panel: {
      submitting: save.isPending,
      error,
      onAccept: () => void onAccept(),
      onCancel: () => settle(false),
    },
  };
}

export function AiConsentPanel({
  submitting,
  error,
  onAccept,
  onCancel,
}: AiConsentPanelProps): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const body = [styles.body, { color: colors.ink }];
  return (
    <View style={styles.container} testID="ai-consent">
      <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
        {AI_CONSENT.title}
      </Text>
      <Text style={body}>{AI_CONSENT.intro}</Text>
      <View style={styles.items}>
        {AI_CONSENT.items.map((item) => (
          <View key={item} style={styles.item}>
            <Text style={body}>{'\u2022'}</Text>
            <Text style={[body, styles.itemText]}>{item}</Text>
          </View>
        ))}
      </View>
      <Text style={body}>{AI_CONSENT.langfuse}</Text>
      <Text style={body}>{aiConsentFooter('Me')}</Text>
      <Pressable
        onPress={() => {
          if (API_URL) void Linking.openURL(`${API_URL}/privacy`);
        }}
        accessibilityRole="link"
        style={styles.linkHit}
      >
        <Text style={[styles.link, { color: colors.accentStrong }]}>Privacy policy</Text>
      </Pressable>
      {error ? (
        <Text accessibilityRole="alert" style={[styles.body, { color: colors.danger }]}>
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={AI_CONSENT.decline}
          variant="secondary"
          onPress={onCancel}
          disabled={submitting}
          testID="ai-consent-decline"
        />
        <Button
          label={AI_CONSENT.accept}
          onPress={onAccept}
          loading={submitting}
          testID="ai-consent-accept"
          style={styles.grow}
        />
      </View>
    </View>
  );
}

export function AiConsentSheet({
  open,
  panel,
}: {
  open: boolean;
  panel: AiConsentPanelProps;
}): React.JSX.Element {
  return (
    <Sheet open={open} onClose={panel.onCancel} fit estimatedContentHeight={520}>
      <AiConsentPanel {...panel} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 16, gap: 12 },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  body: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  items: { gap: 4 },
  item: { flexDirection: 'row', gap: 8 },
  itemText: { flex: 1 },
  linkHit: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.bodySmall.fontSize },
  actions: { flexDirection: 'row', gap: 10 },
  grow: { flexGrow: 1 },
});

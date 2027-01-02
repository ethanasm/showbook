/** Which followed artist or venue gives way, when the plan has no room for one more. Web twin: `FollowLimitDialog.tsx`. */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { followLimitWords } from '@showbook/shared';

import { Button } from '../design-system';
import { Sheet } from '../Sheet';
import { AlertError, AlertHeading, AlertSmall } from './AlertParts';
import { useAuth } from '@/lib/auth';
import { invalidateDiscoverFeeds } from '@/lib/cache';
import { useFeedback } from '@/lib/feedback';
import { answerFollowLimit, followLimitFor, offerFollowLimit, onFollowLimit, replaceFollow, type FollowLimitRequest } from '@/lib/follow-limit';
import { Check } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

/** At the app's root, for every screen that has none of its own. */
export function RootFollowLimitSheet(): React.JSX.Element | null {
  const id = React.useId();
  React.useEffect(() => offerFollowLimit(id, { root: true }), [id]);
  return <LimitSheet id={id} />;
}

/** For a screen, or an open sheet, that somebody follows from. */
export function FollowLimitSheet(): React.JSX.Element | null {
  const id = React.useId();
  useFocusEffect(React.useCallback(() => offerFollowLimit(id), [id]));
  return <LimitSheet id={id} />;
}

function LimitSheet({ id }: { id: string }): React.JSX.Element | null {
  const request = React.useSyncExternalStore(onFollowLimit, () => followLimitFor(id), () => null);
  const { token } = useAuth();
  // Kept after closing, so the sheet has its words while it slides away.
  const last = React.useRef<FollowLimitRequest | null>(null);
  if (request) last.current = request;
  const [pending, setPending] = React.useState(false);
  React.useEffect(() => {
    if (!token) answerFollowLimit(false);
  }, [token]);
  const shown = last.current;
  if (!shown) return null;
  return (
    <Sheet
      open={request !== null}
      onClose={() => {
        if (!pending) answerFollowLimit(false);
      }}
      fit
      estimatedContentHeight={shown.limit.active.length > 1 ? 400 : 250}
      bodyStyle={styles.body}
      bodyTestID="follow-limit"
    >
      <Choice
        key={shown.limit.active.map((each) => each.id).join()}
        limit={shown.limit}
        pending={pending}
        setPending={setPending}
      />
    </Sheet>
  );
}

function Choice({
  limit,
  pending,
  setPending,
}: Pick<FollowLimitRequest, 'limit'> & { pending: boolean; setPending: (on: boolean) => void }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();
  const words = followLimitWords(limit);
  const one = limit.active.length === 1;
  const [chosen, setChosen] = React.useState(one ? limit.active[0]!.id : null);
  const [failed, setFailed] = React.useState(false);

  const change = async (): Promise<void> => {
    if (!chosen || pending) return;
    setPending(true);
    setFailed(false);
    const outcome = await replaceFollow(chosen);
    setPending(false);
    if (outcome === 'failed') setFailed(true);
    if (outcome !== 'switched') return;
    // Another artist or venue stopped counting too, whichever screen this is over.
    void utils.venues.invalidate();
    void utils.performers.invalidate();
    void utils.follows.invalidate();
    void queryClient.invalidateQueries({ queryKey: ['mobile', limit.kind === 'venues' ? 'venue' : 'artist'] });
    invalidateDiscoverFeeds(queryClient);
    showToast({ kind: 'success', text: words.changed });
  };

  return (
    <>
      <AlertHeading>{words.title}</AlertHeading>
      <AlertSmall>{words.text}</AlertSmall>
      {one ? null : (
        <View accessibilityRole="radiogroup" accessibilityLabel={words.change} style={styles.picks}>
          {limit.active.map((each) => {
            const on = each.id === chosen;
            return (
              <Pressable
                key={each.id}
                onPress={() => setChosen(each.id)}
                accessibilityRole="radio"
                aria-checked={on}
                style={[styles.pick, { backgroundColor: on ? colors.accentFaded : colors.surfaceRaised }]}
              >
                <Text style={[styles.name, { color: colors.ink }]}>{each.name}</Text>
                {on ? <Check size={20} color={colors.accentStrong} strokeWidth={2.5} /> : null}
              </Pressable>
            );
          })}
        </View>
      )}
      {failed ? <AlertError>{words.failed}</AlertError> : null}
      <Button
        label={words.change}
        size="lg"
        fullWidth
        disabled={!chosen}
        loading={pending}
        onPress={() => void change()}
        testID="follow-limit-switch"
      />
      <Button
        label={words.keep}
        variant="secondary"
        size="lg"
        fullWidth
        disabled={pending}
        onPress={() => answerFollowLimit(false)}
        testID="follow-limit-keep"
      />
    </>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 14 },
  picks: { gap: 8 },
  pick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADII.sm,
  },
  name: { flex: 1, minWidth: 0, fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
});

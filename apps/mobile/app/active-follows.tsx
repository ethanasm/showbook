/**
 * Which followed artists and venues Free Logbook keeps active after Pro. Only
 * while Free, Pass and Pro apply, which isn't on the live site. Web twin:
 * `apps/web/components/ActiveFollows.tsx`.
 */

import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { followsProblem, PLAN_WORDS } from '@showbook/shared';
import { ProButton, ProCard, ProLink, ProStep, ProText } from '../components/ProParts';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { Check, Plus } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

const KINDS = [
  { kind: 'artists', title: 'Artists' },
  { kind: 'venues', title: 'Venues' },
] as const;

export default function ActiveFollowsScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const onBack = () => (router.canGoBack() ? router.back() : router.replace('/subscribe'));
  const follows = trpc.follows.list.useQuery(undefined, { enabled: online, refetchOnMount: 'always' });
  const [picked, setPicked] = React.useState<ReadonlySet<string> | null>(null);
  const keep = trpc.follows.setActive.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.follows.invalidate(), utils.pass.status.invalidate()]);
      onBack();
    },
    onError: (err) => showToast({ kind: 'error', text: toUserMessage(err, "That didn't save. Try again.") }),
  });
  const list = follows.data;
  const limits = list?.limits;
  // Until they touch it, what counts now.
  const chosen =
    picked ?? new Set(list ? [...list.artists, ...list.venues].filter((each) => each.active).map((each) => each.id) : []);
  const ids = (kind: 'artists' | 'venues') => (list?.[kind] ?? []).map((each) => each.id).filter((id) => chosen.has(id));
  const problem = limits ? followsProblem({ artists: ids('artists').length, venues: ids('venues').length }, limits) : null;
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  return (
    <ProStep
      title={PLAN_WORDS.followsTitle}
      intro={list && !limits ? 'With Showbook Pro, everything you follow is active.' : PLAN_WORDS.followsIntro}
      onBack={onBack}
      testID="active-follows"
    >
      {list ? null : online && follows.error ? (
        <ProLink label="Couldn't load what you follow. Try again" onPress={() => void follows.refetch()} />
      ) : (
        <ProText size="body">{online ? 'Loading…' : 'Available when online'}</ProText>
      )}
      {list && limits ? (
        <>
          {KINDS.filter(({ kind }) => list[kind].length > 0).map(({ kind, title }) => (
            <ProCard key={kind} title={title} roomy aside={`${ids(kind).length} of ${limits[kind]}`}>
              {list[kind].map(({ id, name }) => {
                const on = chosen.has(id);
                const color = on ? colors.accentStrong : colors.ink;
                const Icon = on ? Check : Plus;
                return (
                  <Pressable
                    key={id}
                    onPress={() => toggle(id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    aria-checked={on}
                    accessibilityLabel={name}
                    testID={`follow-${id}`}
                    style={[
                      styles.toggle,
                      {
                        backgroundColor: on ? colors.accentFaded : 'transparent',
                        borderColor: on ? colors.accentStrong : colors.muted,
                        borderWidth: on ? 2 : 1,
                      },
                    ]}
                  >
                    <Icon size={18} color={color} strokeWidth={2} />
                    <Text style={[styles.name, { color }]}>{name}</Text>
                  </Pressable>
                );
              })}
            </ProCard>
          ))}
          {problem ? (
            <Text accessibilityLiveRegion="polite" style={[styles.problem, { color: colors.danger }]} testID="follows-problem">
              {problem}
            </Text>
          ) : null}
          <ProButton
            label={PLAN_WORDS.followsKeep}
            onPress={() => keep.mutate({ artistIds: ids('artists'), venueIds: ids('venues') })}
            loading={keep.isPending}
            disabled={keep.isPending || problem !== null || !online}
            testID="follows-keep"
          />
          <ProText>{PLAN_WORDS.followsNote}</ProText>
        </>
      ) : null}
    </ProStep>
  );
}

const styles = StyleSheet.create({
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADII.sm,
  },
  name: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: TYPE_RAMP.body.lineHeight, flexShrink: 1 },
  problem: { fontFamily: 'Figtree 600', fontSize: 14, lineHeight: 20 },
});

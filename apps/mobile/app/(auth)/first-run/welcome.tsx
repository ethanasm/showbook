/**
 * First-run welcome screen (Datebook, `C-Mobile-Welcome`) — shown once
 * after OAuth completes for a brand new user. It is the agenda for the
 * permission steps that follow.
 *
 * Layout: avatar with a Google badge, "Signed in with Google", the
 * "Welcome, <name>." title, a one-line body, the agenda as rule-separated
 * rows, and the yellow "Set up showbook" button pinned to the bottom. No
 * progress bar and no Skip (the steps own those). Medium and tablet centre
 * it in a 480pt column.
 */

import React from 'react';
import { View, Text, StyleSheet, Image, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Bell, MapPin, Mail } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useAuth } from '@/lib/auth';
import { trpc } from '@/lib/trpc';
import { firstName, initials } from '@/lib/system-states';
import { Button } from '../../../components/design-system';
import { CenteredColumn } from '../../../components/CenteredColumn';

interface AgendaRow {
  Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;
  label: string;
  sub: string;
}

// One row per kind of step the flow can show. Location and region are one
// row because the location prompt only feeds the region step.
const AGENDA: AgendaRow[] = [
  { Icon: Bell, label: 'On-sale alerts', sub: 'About 5 sec' },
  { Icon: MapPin, label: 'Region, for nearby shows and email', sub: 'About 10 sec' },
  { Icon: Mail, label: 'Gmail, optional', sub: 'About 10 sec' },
];

const AVATAR = 72;
const BADGE = 28;

export default function FirstRunWelcome(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const { user } = useAuth();
  const utils = trpc.useUtils();

  // Warm the regions + shows queries up front so the first-run flow can
  // drop the region / past-tickets steps (for a user who already has them)
  // before they're reached — no flash, correct "Step n of m" from step 1.
  React.useEffect(() => {
    void utils.preferences.get.prefetch();
    void utils.shows.list.prefetch({});
  }, [utils]);

  const displayName = user ? firstName(user) : 'there';
  const avatarText = user ? initials(user) : 'S';

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]} edges={['top', 'bottom']}>
      <CenteredColumn style={styles.column}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.avatarStack}>
            {user?.image ? (
              <Image source={{ uri: user.image }} style={styles.avatar} accessibilityIgnoresInvertColors />
            ) : (
              <View style={[styles.avatar, { backgroundColor: colors.ink }]}>
                <Text style={[styles.avatarText, { color: colors.bg }]}>{avatarText}</Text>
              </View>
            )}
            <View style={[styles.googleBadge, { borderColor: colors.bg }]}>
              <Text style={styles.googleBadgeLetter}>G</Text>
            </View>
          </View>

          <Text style={[styles.signedIn, { color: colors.muted }]}>Signed in with Google</Text>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
            Welcome, {displayName}.
          </Text>
          <Text style={[styles.body, { color: colors.muted }]}>
            A few quick questions and your showbook is ready. Under a minute.
          </Text>

          <View style={styles.agenda}>
            {AGENDA.map(({ Icon, label, sub }) => (
              <View key={label} style={[styles.agendaRow, { borderTopColor: colors.rule }]}>
                <View style={[styles.agendaIcon, { backgroundColor: colors.surface }]}>
                  <Icon size={20} color={colors.ink} strokeWidth={1.8} />
                </View>
                <Text style={[styles.agendaLabel, { color: colors.ink }]}>{label}</Text>
                <Text style={[styles.agendaSub, { color: colors.muted }]}>{sub}</Text>
              </View>
            ))}
          </View>
        </ScrollView>

        <View style={styles.bottomBar}>
          <Button
            label="Set up showbook"
            onPress={() => router.push('/(auth)/first-run/notifications')}
            size="lg"
            fullWidth
          />
        </View>
      </CenteredColumn>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  column: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 32,
    paddingBottom: 24,
    gap: 14,
  },
  avatarStack: {
    width: AVATAR,
    height: AVATAR,
    position: 'relative',
  },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 24,
  },
  googleBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: BADGE,
    height: BADGE,
    borderRadius: RADII.pill,
    borderWidth: 3,
    // Google brand white. Intentionally hardcoded — the badge reads as
    // Google's mark regardless of app theme. (Same for the letter below.)
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleBadgeLetter: {
    fontFamily: 'Geist Sans 700',
    fontSize: 13,
    // Google brand blue (#4285F4), hardcoded for brand recognition.
    color: '#4285F4',
  },
  signedIn: {
    fontFamily: 'Geist Sans 600',
    fontSize: 14,
    marginTop: 8,
  },
  title: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.heroTitle.fontSize,
    lineHeight: TYPE_RAMP.heroTitle.lineHeight,
    letterSpacing: TYPE_RAMP.heroTitle.fontSize * -0.045,
  },
  body: {
    fontFamily: 'Geist Sans 400',
    fontSize: 16,
    lineHeight: 23,
  },
  agenda: {
    marginTop: 10,
  },
  agendaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 60,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  agendaIcon: {
    width: 40,
    height: 40,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  agendaLabel: {
    flex: 1,
    fontFamily: 'Geist Sans 700',
    fontSize: 16,
    lineHeight: 21,
  },
  agendaSub: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  bottomBar: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
});

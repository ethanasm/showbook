/**
 * A show on Home: its date on a tile in the kind's colour, its name and
 * place, and whether there are tickets. Wide screens say that in words too.
 *
 * Tapping opens the show. A long press opens its actions, which VoiceOver
 * offers as a row action, since an accessible row hides what is inside it.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { pastShowLabel, SHOW_STATE_LABELS, type Attendance, type ShowState } from '@showbook/shared';
import { Bookmark, Ticket } from '@/lib/icons';
import { useTheme, type Kind } from '@/lib/theme';
import { dateTileParts } from '@/lib/date-tile';
import { rowAccessibilityLabel } from '@/lib/sheet-headers';
import { hapticImpactMedium } from '@/lib/haptics';

export interface HomeShowRowProps {
  id: string;
  kind: Kind;
  state: ShowState;
  /** Missed or sold, which every width says in words. */
  attendance?: Attendance | null;
  title: string;
  /** YYYY-MM-DD, or null while the show has no date. */
  date: string | null;
  /** Venue, city and start time, joined; an unknown part is left out. */
  detail: string;
  /** Say the status in words under its icon. */
  wide?: boolean;
  /** A line above it, for every row but a list's first. */
  ruled?: boolean;
  onPress: () => void;
  onLongPress: () => void;
}

const MORE = [{ name: 'longpress', label: 'More actions' }];

export function HomeShowRow({
  id,
  kind,
  state,
  attendance,
  title,
  date,
  detail,
  wide = false,
  ruled = false,
  onPress,
  onLongPress,
}: HomeShowRowProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const parts = dateTileParts(date);
  const status = state === 'past' ? pastShowLabel({ attendance }) : SHOW_STATE_LABELS[state];
  const Icon = state === 'watching' ? Bookmark : Ticket;
  const tileInk = { color: tokens.kindInk(kind) };
  return (
    <Pressable
      testID={`home-row-${id}`}
      onPress={onPress}
      onLongPress={() => {
        void hapticImpactMedium();
        onLongPress();
      }}
      delayLongPress={300}
      accessibilityRole="button"
      accessibilityLabel={rowAccessibilityLabel({ title, kind, date, venueName: detail, status })}
      accessibilityActions={MORE}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onLongPress();
      }}
      style={({ pressed }) => [
        styles.row,
        ruled && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.ruleStrong },
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.tile, { backgroundColor: tokens.kindTint(kind) }]}>
        <Text maxFontSizeMultiplier={1.3} style={[styles.month, tileInk]}>
          {parts.top}
        </Text>
        {date ? (
          <Text maxFontSizeMultiplier={1.3} style={[styles.day, tileInk]}>
            {parts.bottom}
          </Text>
        ) : null}
      </View>
      <View style={styles.text}>
        <Text style={[styles.title, { color: colors.ink }]}>{title}</Text>
        <Text style={[styles.detail, { color: colors.muted }]}>{detail}</Text>
      </View>
      <View style={styles.status}>
        <Icon size={20} color={colors.muted} strokeWidth={2} />
        {wide || attendance ? <Text style={[styles.detail, { color: colors.muted }]}>{status}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 70, paddingVertical: 7 },
  pressed: { opacity: 0.7 },
  tile: {
    minWidth: 51,
    minHeight: 54,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  month: { fontFamily: 'Figtree 700', fontSize: 12, lineHeight: 15 },
  day: { fontFamily: 'Figtree 800', fontSize: 21, lineHeight: 25, fontVariant: ['tabular-nums'] },
  text: { flex: 1, minWidth: 0, gap: 3 },
  title: { fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 21, letterSpacing: -0.3 },
  detail: { fontFamily: 'Figtree 400', fontSize: 13, lineHeight: 18 },
  status: { alignItems: 'flex-end', gap: 3, flexShrink: 0 },
});

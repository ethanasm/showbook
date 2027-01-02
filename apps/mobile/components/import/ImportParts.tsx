/**
 * What the ticket-import screens are made of: the ticket at the top, the
 * notes, the choices and the details. Words come from `@showbook/shared`
 * (`import-review.ts`), so they match the website's `components/import/`.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ImportHeader } from '@showbook/shared';

import { Ticket, useTicketInk } from '../design-system';
import { ChevronRight, Eye, Pencil, Ticket as TicketIcon, type LucideIcon } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export function ImportTicketCard({
  badge,
  kind,
  title,
  venue,
  city,
  day,
  time,
}: ImportHeader & { kind: string | null }): React.JSX.Element {
  const ink = useTicketInk();
  const { colors } = useTheme().tokens;
  const Icon = badge === 'Have tickets' || badge === 'Attended' ? TicketIcon : Eye;
  return (
    <Ticket
      insetNotches
      testID="import-ticket"
      body={
        <>
          <View style={styles.ticketTop}>
            <View style={[styles.badge, { backgroundColor: ink }]}>
              <Icon size={15} color={colors.accent} strokeWidth={2} />
              <Text style={[styles.badgeText, { color: colors.accent }]}>{badge}</Text>
            </View>
            {kind ? <Text style={[styles.kind, { color: ink }]}>{kind.toUpperCase()}</Text> : null}
          </View>
          <View>
            <Text style={[styles.ticketTitle, { color: ink }]}>{title}</Text>
            <Text style={[styles.venue, { color: ink }]}>{venue}</Text>
            {city ? <Text style={[styles.text, { color: ink }]}>{city}</Text> : null}
          </View>
        </>
      }
      stub={
        <View style={styles.stub}>
          <Text style={[styles.stubText, { color: ink }]}>{day}</Text>
          <Text style={[styles.stubText, { color: ink }]}>{time}</Text>
        </View>
      }
    />
  );
}

export function ImportNote({
  Icon,
  title,
  label = title,
  text,
  tone,
}: {
  Icon: LucideIcon;
  title?: string;
  /** What it is, for VoiceOver, where the icon says it on screen. */
  label?: string;
  text: string;
  tone?: 'ok' | 'check';
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const ink = tone === 'ok' ? colors.positive : tone === 'check' ? colors.accentStrong : colors.ink;
  // 16% of the colour itself over the page, as on the website.
  const fill =
    tone === 'ok' ? `${colors.positive}29` : tone === 'check' ? colors.accentFaded : colors.surfaceRaised;
  return (
    <View accessible accessibilityLabel={[label, text].filter(Boolean).join(': ')} style={[styles.note, { backgroundColor: fill }]}>
      <Icon size={20} color={ink} strokeWidth={2} />
      <View style={styles.grow}>
        {title ? <Text style={[styles.strong, { color: ink }]}>{title}</Text> : null}
        <Text style={[styles.text, { color: ink }]}>{text}</Text>
      </View>
    </View>
  );
}

export function ImportChoice({
  checked,
  onPick,
  label,
  detail,
  testID,
}: {
  checked: boolean;
  onPick: () => void;
  label: string;
  detail: string;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPick}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      accessibilityLabel={`${label}, ${detail}`}
      testID={testID}
      style={[
        styles.choice,
        {
          backgroundColor: checked ? colors.accentFaded : colors.bg,
          borderColor: checked ? colors.accentStrong : colors.ruleStrong,
        },
      ]}
    >
      <View style={[styles.radio, { borderColor: checked ? colors.accentStrong : colors.muted }]}>
        {checked ? <View style={[styles.radioDot, { backgroundColor: colors.accentStrong }]} /> : null}
      </View>
      <View style={styles.grow}>
        <Text style={[styles.choiceLabel, { color: colors.ink }]}>{label}</Text>
        <Text style={[styles.text, { color: colors.muted }]}>{detail}</Text>
      </View>
    </Pressable>
  );
}

export function ImportHeading({ children }: { children: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
      {children}
    </Text>
  );
}

export function ImportLink({
  Icon,
  label,
  onPress,
  disabled = false,
  testID,
}: {
  Icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      testID={testID}
      style={[styles.link, disabled && styles.off]}
    >
      <Icon size={18} color={colors.accentStrong} strokeWidth={2} />
      <Text style={[styles.linkText, { color: colors.accentStrong }]}>{label}</Text>
    </Pressable>
  );
}

/** What is known, line by line. `total` sets the last one larger: it is a price. */
export function ImportRows({
  rows,
  total = false,
}: {
  rows: readonly (readonly [string, string])[];
  total?: boolean;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View>
      {rows.map(([label, value], i) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}: ${value}`}
          style={[
            styles.row,
            i > 0 && { borderTopWidth: 1, borderTopColor: colors.ruleStrong },
          ]}
        >
          <Text style={[styles.text, { color: colors.muted }]}>{label}</Text>
          <Text style={[total && i === rows.length - 1 ? styles.total : styles.strong, styles.value, { color: colors.ink }]}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

export type SourceTone = 'gold' | 'green' | 'blue';

/** Where the details come from, or who can see them. */
export function ImportSource({ Icon, title, text, tone }: { Icon: LucideIcon; title: string; text: string; tone?: SourceTone }): React.JSX.Element {
  const { colors, kindTint, kindInk } = useTheme().tokens;
  const [fill, ink] = {
    gold: [colors.accentFaded, colors.accentStrong],
    green: [kindTint('festival'), kindInk('festival')],
    blue: [kindTint('concert'), kindInk('concert')],
    plain: [colors.surfaceRaised, colors.ink],
  }[tone ?? 'plain'] as [string, string];
  return (
    <View style={styles.source}>
      <View style={[styles.sourceIcon, { backgroundColor: fill }]}>
        <Icon size={21} color={ink} strokeWidth={2} />
      </View>
      <View style={styles.grow}>
        <Text style={[styles.strong, { color: colors.ink }]}>{title}</Text>
        <Text style={[styles.text, { color: colors.muted }]}>{text}</Text>
      </View>
    </View>
  );
}

/** A way in: what it is, one line about it, and where it leads. */
export function PickRow({
  Icon,
  title,
  detail,
  tone,
  onPress,
  expanded,
  testID,
}: {
  Icon: LucideIcon;
  title: string;
  detail: string;
  tone?: SourceTone;
  onPress: () => void;
  /** For a row that opens something under it. */
  expanded?: boolean;
  testID: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${detail}`} accessibilityState={{ expanded }} testID={testID} style={styles.pick}>
      <View style={styles.grow}>
        <ImportSource Icon={Icon} title={title} text={detail} tone={tone} />
      </View>
      <ChevronRight size={20} color={colors.muted} strokeWidth={2} />
    </Pressable>
  );
}

export function ImportDetails({
  title,
  rows,
  onEdit,
  disabled,
}: {
  title: string;
  rows: readonly (readonly [string, string])[];
  onEdit: () => void;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <View>
      <View style={styles.detailsHead}>
        <View style={styles.grow}>
          <ImportHeading>{title}</ImportHeading>
        </View>
        <ImportLink Icon={Pencil} label="Edit" onPress={onEdit} disabled={disabled} testID="import-edit" />
      </View>
      <ImportRows rows={rows} total />
    </View>
  );
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  grow: { flex: 1, minWidth: 0 },
  source: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sourceIcon: {
    width: 44,
    height: 44,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  off: { opacity: 0.5 },
  ticketTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADII.pill,
  },
  badgeText: { fontFamily: 'Figtree 700', fontSize: 13 },
  kind: { fontFamily: 'Figtree 800', fontSize: 12, letterSpacing: 1.4 },
  ticketTitle: { fontFamily: 'Figtree 800', fontSize: 28, letterSpacing: -1, lineHeight: 31, marginBottom: 4 },
  venue: { fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 22 },
  stub: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 12,
    minHeight: 32,
    alignItems: 'center',
    paddingRight: 8,
  },
  stubText: { fontFamily: 'Figtree 800', fontSize: 16, fontVariant: ['tabular-nums'] },
  note: { flexDirection: 'row', gap: 11, padding: 15, borderRadius: RADII.sm },
  strong: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  text: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderRadius: RADII.sm,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: RADII.pill,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 10, height: 10, borderRadius: RADII.pill },
  choiceLabel: { fontFamily: 'Figtree 700', fontSize: 17, lineHeight: 23 },
  heading: { fontFamily: 'Figtree 800', fontSize: 21, letterSpacing: -0.5, lineHeight: 27 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, alignSelf: 'flex-start' },
  linkText: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, flexShrink: 1 },
  detailsHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 16,
    paddingVertical: 12,
  },
  value: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  total: { fontFamily: 'Figtree 700', fontSize: 20, lineHeight: 26 },
});

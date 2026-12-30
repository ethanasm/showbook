/**
 * Settings-list kit for the Datebook Me, Following, Admin and Integrations
 * screens (plan Task 4.7, mockup `C-Mobile-Me`).
 *
 *   - `SettingsScreen`: safe area, the round back button, a 28pt title with
 *     an optional one-line subtitle, and a scrolling body. Everything sits
 *     in a `ContentColumn kind="form"`, so the column is full width on phone
 *     and capped at 640 and centred on medium and tablet (plan §3.2: "Me,
 *     Regions, Integrations: column capped at 640").
 *   - `SettingsSection`: a sentence-case heading, an optional caption, and
 *     one filled `surface` card. Rules separate the rows inside the card
 *     (Datebook: surfaces are filled, a rule only separates items inside
 *     one surface).
 *   - `SettingsRow`: icon, label, optional second line, optional trailing
 *     value, and a trailing slot (chevron, tag, switch or a text button).
 *     At least 56pt tall, so every row clears the 44pt touch target.
 *   - `SettingsSwitch`: the on / off control for a row's trailing slot.
 *   - `SettingsTag`: the small filled pill used for "Connected".
 *   - `BackButton`: the 44pt round back control the mockups draw.
 *
 * Layout only (outside the `lib/**` coverage gate). Copy and status logic
 * live in `lib/me-settings.ts`.
 */

import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, ChevronRight } from '@/lib/icons';
import { ContentColumn } from '../design-system';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { settingsRowAccessibilityLabel } from '@/lib/me-settings';

export type SettingsIcon = React.ComponentType<{
  size?: number;
  color?: string;
  strokeWidth?: number;
}>;

// ---------------------------------------------------------------------------
// BackButton
// ---------------------------------------------------------------------------

export function BackButton({
  onPress,
  testID,
}: {
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Back"
      testID={testID}
      style={({ pressed }) => [
        styles.back,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
      ]}
    >
      <ChevronLeft size={22} color={colors.ink} strokeWidth={2} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// SettingsScreen
// ---------------------------------------------------------------------------

export interface SettingsScreenProps {
  title: string;
  subtitle?: string;
  /** Left out on a screen with nowhere to go back to. */
  onBack?: () => void;
  children: React.ReactNode;
  /**
   * `scroll` (default) wraps the body in a ScrollView. `fill` gives the body
   * the remaining height instead, for screens whose own list scrolls (the
   * Gmail and Spotify pickers keep their footer pinned).
   */
  body?: 'scroll' | 'fill';
  /** Pinned under the body, inside the column (a primary action bar). */
  footer?: React.ReactNode;
  scrollProps?: Pick<ScrollViewProps, 'keyboardShouldPersistTaps'>;
}

export function SettingsScreen({
  title,
  subtitle,
  onBack,
  children,
  body = 'scroll',
  footer,
  scrollProps,
}: SettingsScreenProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();

  const header = (
    <View style={styles.header}>
      {onBack ? <BackButton onPress={onBack} /> : null}
      <View style={styles.headerText}>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.ink }]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.muted }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
      {body === 'scroll' ? (
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 48 + insets.bottom }]}
          keyboardShouldPersistTaps={scrollProps?.keyboardShouldPersistTaps}
        >
          <ContentColumn kind="form" style={styles.column}>
            {header}
            {children}
          </ContentColumn>
        </ScrollView>
      ) : (
        <ContentColumn kind="form" fill style={[styles.column, styles.shrink]}>
          {header}
          <View style={styles.fill}>{children}</View>
        </ContentColumn>
      )}
      {footer ? (
        <View
          style={[
            styles.footerBar,
            { borderTopColor: colors.rule, paddingBottom: 12 + insets.bottom },
          ]}
        >
          <ContentColumn kind="form" style={styles.column} testID="content-column-footer">
            {footer}
          </ContentColumn>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// SettingsSection
// ---------------------------------------------------------------------------

export function SettingsSection({
  title,
  caption,
  children,
  testID,
  style,
}: {
  title?: string;
  caption?: string;
  children: React.ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.section, style]}>
      {title ? (
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.muted }]}>
          {title}
        </Text>
      ) : null}
      {caption ? (
        <Text style={[styles.sectionCaption, { color: colors.muted }]}>{caption}</Text>
      ) : null}
      <View testID={testID} style={[styles.card, { backgroundColor: colors.surface }]}>
        {rows.map((row, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <View style={[styles.rule, { backgroundColor: colors.rule }]} /> : null}
            {row}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// SettingsRow
// ---------------------------------------------------------------------------

export interface SettingsRowProps {
  label: string;
  icon?: SettingsIcon;
  /** Second line under the label. */
  detail?: string | null;
  /** Short trailing text before the accessory ("None", "One-time import"). */
  value?: string | null;
  /** `chevron` for a row that navigates; a node for a tag, switch or button. */
  accessory?: 'chevron' | React.ReactNode;
  /**
   * A switch beside a row that also navigates. It sits outside the row's own
   * press target, so each can be tapped and read out by itself.
   */
  control?: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  /** Danger-coloured label and icon (Sign out). */
  destructive?: boolean;
  testID?: string;
  /**
   * Overrides the spoken label, which is otherwise the label, value and
   * detail. Say what the row does with `accessibilityHint` instead, so the
   * visible value isn't dropped.
   */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** Lets the trailing slot wrap under the label when it is wide (segments). */
  wrap?: boolean;
}

// Room a `wrap` row keeps for its icon and a short label ("Density") before the
// accessory drops to its own line. The label part grows with the text size.
const LEAD_ICON = 32;
const LEAD_LABEL = 56;

export function SettingsRow({
  label,
  icon: Icon,
  detail,
  value,
  accessory,
  control,
  onPress,
  disabled = false,
  destructive = false,
  testID,
  accessibilityLabel,
  accessibilityHint,
  wrap = false,
}: SettingsRowProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { fontScale } = useWindowDimensions();
  const ink = destructive ? colors.danger : colors.ink;

  const content = (
    <>
      <View style={[styles.rowLead, wrap && { minWidth: LEAD_ICON + LEAD_LABEL * fontScale }]}>
        {Icon ? (
          <Icon size={20} color={destructive ? colors.danger : colors.muted} strokeWidth={1.8} />
        ) : null}
        <View style={styles.rowText}>
          <Text style={[styles.rowLabel, { color: ink }]} numberOfLines={wrap ? 2 : 1}>
            {label}
          </Text>
          {detail ? (
            <Text style={[styles.rowDetail, { color: colors.muted }]} numberOfLines={2}>
              {detail}
            </Text>
          ) : null}
        </View>
      </View>
      {value ? (
        <Text style={[styles.rowValue, { color: colors.muted }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {accessory === 'chevron' ? (
        <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
      ) : accessory ? (
        <View style={wrap ? styles.accessoryWrap : styles.accessory}>{accessory}</View>
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View testID={testID} style={[styles.row, wrap && styles.rowWrap]}>
        {content}
        {control}
      </View>
    );
  }
  const row = (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? settingsRowAccessibilityLabel(label, value, detail)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => [
        styles.row,
        control ? styles.rowBesideControl : null,
        wrap && styles.rowWrap,
        pressed && { backgroundColor: colors.surfaceHover },
        disabled && styles.disabled,
      ]}
    >
      {content}
    </Pressable>
  );
  if (!control) return row;
  return (
    <View style={styles.rowWithControl}>
      {row}
      {control}
    </View>
  );
}

// ---------------------------------------------------------------------------
// SettingsSwitch
// ---------------------------------------------------------------------------

export function SettingsSwitch({
  on,
  onChange,
  label,
  disabled = false,
  testID,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  /** Spoken name of the switch ("Use Apple Music"). */
  label: string;
  disabled?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    // The Pressable is the 44pt target and carries the switch semantics; the
    // Switch inside only draws the state.
    <Pressable
      onPress={() => onChange(!on)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={label}
      testID={testID}
      style={[styles.switchHit, disabled && styles.disabled]}
    >
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
        <Switch
          value={on}
          disabled={disabled}
          trackColor={{ false: colors.ruleStrong, true: colors.positive }}
          thumbColor={colors.bg}
          accessibilityElementsHidden
        />
      </View>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// SettingsTag / SettingsTextButton
// ---------------------------------------------------------------------------

export function SettingsTag({
  label,
  tone = 'positive',
}: {
  label: string;
  tone?: 'positive' | 'neutral';
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={[styles.tag, { backgroundColor: colors.bg }]}>
      <Text
        style={[styles.tagLabel, { color: tone === 'positive' ? colors.positive : colors.muted }]}
      >
        {label}
      </Text>
    </View>
  );
}

/**
 * A labelled pill button for the trailing slot of a row ("Disconnect").
 * Datebook allows text buttons on rows; bare icon buttons are not allowed.
 */
export function SettingsTextButton({
  label,
  onPress,
  disabled = false,
  danger = false,
  testID,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => [
        styles.textButton,
        { backgroundColor: pressed ? colors.surfaceHover : colors.bg },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.textButtonLabel, { color: danger ? colors.danger : colors.ink }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1, minHeight: 0 },
  shrink: { minHeight: 0 },
  scrollContent: { flexGrow: 1 },
  column: { paddingHorizontal: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingTop: 12,
    paddingBottom: 8,
  },
  headerText: { flex: 1, minWidth: 0, paddingTop: 4 },
  back: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
  subtitle: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    marginTop: 2,
  },
  section: { marginTop: 16 },
  sectionTitle: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    paddingHorizontal: 4,
    paddingBottom: 6,
  },
  sectionCaption: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    paddingHorizontal: 4,
    paddingBottom: 8,
    marginTop: -2,
  },
  card: {
    borderRadius: RADII.lg,
    overflow: 'hidden',
  },
  rule: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    marginRight: 16,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  rowWithControl: { flexDirection: 'row', alignItems: 'center', paddingRight: 16 },
  rowBesideControl: { flex: 1, minWidth: 0, paddingRight: 8 },
  switchHit: { minHeight: 44, minWidth: 52, alignItems: 'flex-end', justifyContent: 'center' },
  rowWrap: { flexWrap: 'wrap', rowGap: 8 },
  rowLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 20,
  },
  rowDetail: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    marginTop: 1,
  },
  rowValue: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    flexShrink: 1,
    maxWidth: '50%',
    textAlign: 'right',
  },
  accessory: { flexShrink: 0 },
  accessoryWrap: { flexGrow: 1, maxWidth: '100%', alignItems: 'flex-end' },
  disabled: { opacity: 0.5 },
  tag: {
    borderRadius: RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tagLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  textButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textButtonLabel: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  footerBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
});

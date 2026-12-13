/**
 * DailyLimitNotice: the one "daily limit reached" state on mobile.
 *
 * Shown where a capped feature (venue search, AI features, Ticketmaster
 * lookups) would otherwise show a generic failure, a spinner, or a silent
 * "no results". Says what is paused and when it comes back, in the
 * device's local time. A quiet status block, not an error: the same
 * filled `surfaceRaised` an info Banner uses.
 *
 * `compact` is the inline variant for a results list or the space under
 * a field. Mirrors `apps/web/components/DailyLimitNotice.tsx`.
 */

import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Clock } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { dailyLimitCopy, type DailyLimitInfo } from '@/lib/daily-limit';

export interface DailyLimitNoticeProps {
  limit: DailyLimitInfo;
  /** Smaller, for a results list or the space under a field. */
  compact?: boolean;
  /** One more sentence saying what still works, e.g. typing a venue by hand. */
  hint?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function DailyLimitNotice({
  limit,
  compact = false,
  hint,
  style,
  testID = 'daily-limit-notice',
}: DailyLimitNoticeProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { title, body } = dailyLimitCopy(limit);
  const text = hint ? `${body} ${hint}` : body;
  return (
    <View
      testID={testID}
      accessible
      // A status region: announced politely, like the web notice.
      role="status"
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${title}. ${text}`}
      style={[
        styles.wrap,
        compact && styles.wrapCompact,
        { backgroundColor: colors.surfaceRaised },
        style,
      ]}
    >
      <Clock size={compact ? 16 : 18} color={colors.muted} strokeWidth={1.8} />
      <View style={styles.text}>
        <Text
          style={[
            compact ? styles.titleCompact : styles.title,
            { color: colors.ink },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            compact ? styles.bodyCompact : styles.body,
            { color: colors.muted },
          ]}
        >
          {text}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADII.sm,
  },
  wrapCompact: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: RADII.xs,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
  body: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  titleCompact: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  bodyCompact: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    lineHeight: 17,
  },
});

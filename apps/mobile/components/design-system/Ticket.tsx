/**
 * Ticket — the accent-filled Datebook ticket (Home's next show, the Add
 * preview, show detail's collapsed header).
 *
 * Mirrors the web `<Ticket stub>{body}</Ticket>`: the body sits above a
 * dashed perforation and the stub below it, with a notch cut into each
 * side of the perforation. It is `accent` with `accentText` text in both
 * themes on purpose. Text placed in `body` / `stub` should use
 * `colors.accentText` (`useTicketInk()` returns it).
 *
 * `notchColor` should match whatever the ticket sits on (defaults to `bg`)
 * so the notches read as cut-outs.
 *
 * `insetNotches` draws each notch as a half-disc inside the ticket's edge
 * instead of a full disc hanging past it (and clipped). It looks the same;
 * use it for a ticket that runs to the screen edge, where the overhanging
 * half would sit outside the viewport.
 */

import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

export interface TicketProps {
  body: React.ReactNode;
  stub: React.ReactNode;
  notchColor?: string;
  /** Draw the notches inside the edge rather than overhanging it. */
  insetNotches?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const NOTCH = 24;

export function Ticket({
  body,
  stub,
  notchColor,
  insetNotches = false,
  style,
  testID,
}: TicketProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const notch = notchColor ?? colors.bg;
  return (
    <View testID={testID} style={[styles.ticket, { backgroundColor: colors.accent }, style]}>
      <View style={styles.body}>{body}</View>
      <View style={styles.stub}>
        {/* Perforation. A one-sided dashed border doesn't render on iOS, so
            clip the top edge of a fully dashed box instead. */}
        <View style={styles.perforation} pointerEvents="none">
          <View style={[styles.perforationLine, { borderColor: colors.accentText }]} />
        </View>
        {insetNotches ? (
          <>
            <View style={[styles.halfNotch, styles.halfNotchLeft, { backgroundColor: notch }]} />
            <View style={[styles.halfNotch, styles.halfNotchRight, { backgroundColor: notch }]} />
          </>
        ) : (
          <>
            <View style={[styles.notch, styles.notchLeft, { backgroundColor: notch }]} />
            <View style={[styles.notch, styles.notchRight, { backgroundColor: notch }]} />
          </>
        )}
        {stub}
      </View>
    </View>
  );
}

/** The text colour for anything drawn on a Ticket. */
export function useTicketInk(): string {
  return useTheme().tokens.colors.accentText;
}

const styles = StyleSheet.create({
  ticket: {
    borderRadius: RADII.xl,
    overflow: 'hidden',
  },
  body: {
    paddingTop: 18,
    paddingBottom: 16,
    paddingHorizontal: 20,
    gap: 12,
  },
  stub: {
    position: 'relative',
    paddingTop: 10,
    paddingBottom: 10,
    paddingLeft: 20,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  perforation: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    overflow: 'hidden',
  },
  perforationLine: {
    height: 8,
    borderWidth: 2,
    borderStyle: 'dashed',
  },
  notch: {
    position: 'absolute',
    top: -(NOTCH / 2) - 1,
    width: NOTCH,
    height: NOTCH,
    borderRadius: RADII.pill,
  },
  notchLeft: {
    left: -(NOTCH / 2) - 1,
  },
  notchRight: {
    right: -(NOTCH / 2) - 1,
  },
  halfNotch: {
    position: 'absolute',
    top: -(NOTCH / 2) - 1,
    width: NOTCH / 2 - 1,
    height: NOTCH,
  },
  halfNotchLeft: {
    left: 0,
    borderTopRightRadius: RADII.pill,
    borderBottomRightRadius: RADII.pill,
  },
  halfNotchRight: {
    right: 0,
    borderTopLeftRadius: RADII.pill,
    borderBottomLeftRadius: RADII.pill,
  },
});

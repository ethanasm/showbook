/**
 * CenteredColumn — the column for sign-in, first run, offline, over quota
 * and the error fallback. Full width on phone; centred at 480pt on medium
 * and tablet (`centeredColumnMaxWidth` in lib/system-states.ts).
 *
 * `testID` defaults to `content-column`, the id the size-class audit
 * (web-tests/size-classes.spec.ts) finds a screen's main column by, the
 * same default `ContentColumn` uses. Keep it on the screen's main column.
 */

import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useLayout } from '@/lib/responsive';
import { centeredColumnMaxWidth } from '@/lib/system-states';

export interface CenteredColumnProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function CenteredColumn({
  children,
  style,
  testID = 'content-column',
}: CenteredColumnProps): React.JSX.Element {
  const { breakpoint } = useLayout();
  return (
    <View
      testID={testID}
      style={[{ width: '100%', alignSelf: 'center', maxWidth: centeredColumnMaxWidth(breakpoint) }, style]}
    >
      {children}
    </View>
  );
}

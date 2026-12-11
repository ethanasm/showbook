/**
 * ContentColumn — caps a screen's content at a readable width on iPad.
 *
 * `kind="form"` caps at 640pt, `kind="list"` at 720pt (`contentMaxWidth`
 * in lib/responsive.ts), centred in the window. On `phone` there is no cap
 * and the column is simply full width.
 *
 * `testID` defaults to `content-column`: the size-class audit
 * (web-tests/size-classes.spec.ts) finds a screen's main column by it and
 * fails a capped route that has none. Keep the default on a screen's main
 * column.
 */

import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { contentMaxWidth, useLayout } from '@/lib/responsive';

export interface ContentColumnProps {
  kind: 'form' | 'list';
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function ContentColumn({
  kind,
  children,
  style,
  testID = 'content-column',
}: ContentColumnProps): React.JSX.Element {
  const { breakpoint } = useLayout();
  const maxWidth = contentMaxWidth(breakpoint, kind);
  return (
    <View testID={testID} style={[{ width: '100%', alignSelf: 'center', maxWidth }, style]}>
      {children}
    </View>
  );
}

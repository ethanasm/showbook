/**
 * ContentColumn — caps a screen's content at a readable width on iPad.
 *
 * `kind="form"` caps at 640pt, `kind="list"` at 720pt and `kind="narrow"`
 * at 480pt (`contentMaxWidth` in lib/responsive.ts), centred in the window.
 * On `phone` there is no cap for any kind and the column is full width.
 *
 * `testID` defaults to `content-column`: the size-class audit
 * (web-tests/size-classes.spec.ts) finds a screen's main column by it and
 * fails a capped route that has none. Keep the default on a screen's main
 * column.
 *
 * The cap goes on the content, not around the scroller. A ContentColumn is
 * a plain View with no flex, so wrapping a FlatList, SectionList or
 * ScrollView in it gives the scroller no bounded height: on a device the
 * list stops scrolling (the audit's list-scroll check fails it too). And
 * the side margins must scroll with the list, which they only do when they
 * are inside the scroller. Which to use:
 *
 *   - Plain ScrollView (forms, settings, detail): the ScrollView stays full
 *     width and the column goes inside it.
 *       <ScrollView>
 *         <ContentColumn kind="form">{fields}</ContentColumn>
 *       </ScrollView>
 *
 *   - Virtualized list (FlatList, SectionList): rows can't share a wrapper,
 *     so cap the content container with the style helper, and wrap the
 *     list header in a ContentColumn so the audit can find the column
 *     (inside the capped container it is exactly as wide as the rows).
 *       const column = useContentColumnStyle('list');
 *       <FlatList
 *         contentContainerStyle={[column, styles.content]}
 *         ListHeaderComponent={<ContentColumn kind="list">{header}</ContentColumn>}
 *         ...
 *       />
 *     A list with no header uses `ListHeaderComponent={<ContentColumn kind="list" />}`.
 *
 *   - A whole screen with no scroller of its own, or whose scroller must
 *     sit inside the column (the centred sign-in, first run, offline and
 *     over-quota screens): pass `fill`, which adds `flex: 1` so the column
 *     takes the screen's height and a `flex: 1` child inside it is bounded.
 *       <ContentColumn kind="narrow" fill>{screen}</ContentColumn>
 */

import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { contentColumnStyle, useLayout, type ContentColumnKind } from '@/lib/responsive';

export interface ContentColumnProps {
  kind: ContentColumnKind;
  children?: React.ReactNode;
  /** Add `flex: 1`, to wrap a whole screen. Never around a list: see the header. */
  fill?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function ContentColumn({
  kind,
  children,
  fill = false,
  style,
  testID = 'content-column',
}: ContentColumnProps): React.JSX.Element {
  const { breakpoint } = useLayout();
  return (
    <View
      testID={testID}
      style={[contentColumnStyle(kind, breakpoint), fill ? FILL : null, style]}
    >
      {children}
    </View>
  );
}

const FILL: ViewStyle = { flex: 1 };

/**
 * TabBarSafeArea — keeps bottom-docked UI clear of the system tab bar.
 *
 * Under native tabs (`shouldUseNativeTabs` in lib/liquid-glass.ts: an
 * iPhone on iOS 26+) the Liquid Glass bar floats over the screen, and
 * a tab's main list opts into UIKit's automatic content inset
 * (`tabBarScrollInset` below) so it runs under the bar and its last row
 * can still scroll clear of it. A view docked to the bottom of the screen (the Add chat composer) gets no
 * such inset and would sit behind the bar, and an overlay sized to the
 * screen (the map's venue inspector) would reach under it. This wraps it in
 * react-native-screens' safe-area view, which pads by UIKit's safe area,
 * tab bar included. Everywhere else the JS tab bar already takes its own
 * space, so this is a plain View.
 */

import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-screens/experimental';
import { usesNativeTabs } from '@/lib/liquid-glass';

const NATIVE_TABS = usesNativeTabs;

export function TabBarSafeArea({
  enabled = true,
  style,
  pointerEvents,
  children,
}: {
  /** false: a plain View, for a variant shown outside the tabs (a modal). */
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: ViewProps['pointerEvents'];
  children: React.ReactNode;
}): React.JSX.Element {
  if (!NATIVE_TABS || !enabled) {
    return (
      <View style={style} pointerEvents={pointerEvents}>
        {children}
      </View>
    );
  }
  return (
    <SafeAreaView edges={{ bottom: true }} style={style} pointerEvents={pointerEvents}>
      {children}
    </SafeAreaView>
  );
}

/** True when the system tab bar is in use (read once at launch). */
export const usesNativeTabBar = NATIVE_TABS;

/**
 * `contentInsetAdjustmentBehavior` for a tab's main vertical list. Under
 * native tabs, 'automatic' insets the list by the bar's height so content
 * scrolls under the glass but the last row can clear it. Elsewhere it stays
 * unset (RN's 'never'), since the JS tab bar takes its own space.
 */
export const tabBarScrollInset: 'automatic' | undefined = NATIVE_TABS ? 'automatic' : undefined;

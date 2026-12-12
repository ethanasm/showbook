/**
 * The tab shell on an iPhone with Liquid Glass (iOS 26+): the system tab
 * bar via expo-router's native tabs, a real `UITabBarController`, so the
 * bar is Liquid Glass with the system's own lensing, scroll-edge effect
 * and minimize-on-scroll. `app/(tabs)/_layout.tsx` picks this layout when
 * `usesNativeTabs` (lib/liquid-glass.ts) is true; iPad, Android,
 * the Expo web bundle and older iOS keep the JS bar and rail.
 *
 * Same five routes, order and titles as the JS bar. What differs:
 *   - Icons are SF Symbols (the system bar can't host the lucide React
 *     components), outline when idle and filled when selected.
 *   - The active tab is marked the system way, with the Datebook gold
 *     (`accentStrong`) as the tint, instead of the yellow pill.
 *   - Add is an ordinary item with a filled rounded-square plus
 *     (`plus.app.fill`), standing in for the yellow Add square, since the
 *     system bar takes no custom button. It keeps the `add-tab` testID.
 *   - The bar shrinks to a compact pill while a list scrolls down
 *     (`minimizeBehavior="onScrollDown"`) and returns on scroll up.
 *
 * Content insets: the bar floats over each screen. A tab's main list opts
 * into automatic content insets (`tabBarScrollInset`) and bottom-docked UI
 * sits in `TabBarSafeArea` (components/TabBarSafeArea.tsx).
 *
 * Theme: the in-app theme preference is pushed to UIKit with
 * `Appearance.setColorScheme`, so the system bar's glass matches it.
 */

import React from 'react';
import { Appearance } from 'react-native';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { useOnboardingRecordSync } from '@/lib/useOnboardingRecord';

export function NativeTabsLayout(): React.JSX.Element {
  useOnboardingRecordSync();
  const { tokens, preference } = useTheme();
  // The system bar draws its glass from UIKit's interface style, not our
  // theme. Pin that style to the in-app choice so a Dark app on a Light
  // phone (or the reverse) gets matching glass; 'unspecified' hands it
  // back to the system, whose next change then reaches ThemeProvider.
  React.useEffect(() => {
    Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
  }, [preference]);
  const { colors } = tokens;
  const label = {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.caption.fontSize,
  };

  return (
    <NativeTabs
      tintColor={colors.accentStrong}
      iconColor={{ default: colors.muted, selected: colors.accentStrong }}
      labelStyle={{
        default: { ...label, color: colors.muted },
        selected: { ...label, color: colors.accentStrong },
      }}
      minimizeBehavior="onScrollDown"
      screenListeners={{
        tabPress: () => {
          void hapticSelection();
        },
      }}
    >
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="shows">
        <NativeTabs.Trigger.Icon sf="list.bullet" />
        <NativeTabs.Trigger.Label>Shows</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="add" testID="add-tab" accessibilityLabel="Add">
        <NativeTabs.Trigger.Icon sf="plus.app.fill" />
        <NativeTabs.Trigger.Label>Add</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="map">
        <NativeTabs.Trigger.Icon sf={{ default: 'mappin.and.ellipse', selected: 'mappin.circle.fill' }} />
        <NativeTabs.Trigger.Label>Map</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="discover">
        <NativeTabs.Trigger.Icon sf={{ default: 'safari', selected: 'safari.fill' }} />
        <NativeTabs.Trigger.Label>Discover</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

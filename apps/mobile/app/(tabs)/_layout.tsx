/**
 * Tab navigator for the authenticated app shell.
 *
 * Five tabs in the order Home · Shows · Add · Map · Discover. Discover
 * lives in the bottom bar (replacing the old Me tab) so the queue of
 * what's coming up is one tap away; Me/Settings has moved to a stack
 * route reachable via the user icon in the top-right of every main
 * screen (see `components/MeTopBarAction.tsx`). The center "Add" tab
 * is the yellow Add button — the primary visual affordance of the nav.
 *
 * Width classes (lib/responsive.ts):
 *   - phone (< 600pt): bottom bar, full width.
 *   - medium (600-899pt, iPad portrait): the same bottom bar, its cells
 *     capped at 560pt and centred (`tabBarSideInset`); the bar's
 *     background still spans the window.
 *   - tablet (>= 900pt): the same five sections as a compact vertical icon
 *     rail on the left edge via the navigator's `tabBarPosition: 'left'` +
 *     `tabBarVariant: 'material'`, with the yellow Add at the top (plan
 *     §3.2): a rail-only `tabBar` hands the navigator's own BottomTabBar a
 *     copy of its state with Add moved first (`moveRouteFirst` in
 *     lib/tab-rail.ts), so every tab keeps its testID, role, label and
 *     press handling and only the order changes. Routing, deep links, and
 *     tab state are identical. Map gets the full remaining width and the
 *     Shows tab composes a two-pane list / detail split
 *     (`components/SplitViewLayout`).
 *
 * Datebook look: the bar is the page `bg` with a hairline `rule`; the
 * active tab sits in a yellow pill (accent fill, `accentText` icon) with
 * its label in `accentStrong`; the Add button is an accent-filled rounded
 * square with an `accentText` plus, inline with the other cells.
 *
 * The headerShown:false at the screenOptions level means each tab screen
 * owns its own TopBar; the tab bar itself is the only chrome rendered by
 * this layout. Tab bar colors, border, and label typography come from the
 * theme tokens so the bar tracks light/dark mode automatically.
 *
 * Bottom safe-area (phone): tabBarStyle.paddingBottom and the bar's
 * height are extended by `insets.bottom` so the home-indicator on
 * iPhones with no physical home button doesn't overlap the icons/labels.
 * Devices without a home indicator get a small floor (4pt) so labels
 * still breathe.
 *
 * Add tap target: the navigator passes `tabBarButton` our own `Pressable`
 * so the whole disc (54pt, plus an 8pt hitSlop) is the touch target on
 * both the bar and the rail.
 *
 * Dynamic Type: the bar's height is fixed, so the labels stop growing at
 * `TAB_LABEL_MAX_FONT_SCALE`. The label is the navigator's own `Label`
 * with the styles the navigator gives it (see `TabLabel`), plus that cap.
 */

import React from 'react';
import {
  View,
  StyleSheet,
  Platform,
  Pressable,
  type AccessibilityRole,
  type ColorValue,
  type GestureResponderEvent,
  type PressableAndroidRippleConfig,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { Tabs, useTheme as useNavigationTheme } from 'expo-router';
import { BottomTabBar, type BottomTabBarProps } from 'expo-router/tabs';
import { Label } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Home, List, Plus, MapPin, Compass } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { tabBarSideInset, useLayout } from '@/lib/responsive';
import { hapticSelection } from '@/lib/haptics';
import { ADD_ROUTE_NAME, moveRouteFirst } from '@/lib/tab-rail';

// 8pt top padding + a 58pt row: the navigator pads each cell 5pt top and
// bottom around the 30pt pill, 2pt gap and 14pt label, and the 54pt Add
// button fits inside. The bottom inset is added on top.
const TAB_BAR_BASE_HEIGHT = 66;
const ADD_SIZE = 54;
// The active-tab pill behind the icon.
const PILL_WIDTH = 52;
const PILL_HEIGHT = 30;
// Dynamic Type ceiling for the tab labels. The 58pt row holds a 5pt pad,
// the 30pt pill, a 2pt gap, the 14pt label line and a 5pt pad with 2pt to
// spare. At 1.2x the line is 16.8pt: the cell runs under a point past the
// row, into the bar's bottom padding (at least 4pt), so the label stays
// whole. Uncapped, the largest accessibility sizes push it off the bar.
const TAB_LABEL_MAX_FONT_SCALE = 1.2;
// The navigator draws a below-icon label at 10pt with its theme's medium
// font (BottomTabItem); `tabBarLabelStyle` goes on top. iOS 13+ shows the
// Large Content Viewer instead of scaling the label, as the navigator does.
const NAVIGATOR_LABEL_BENEATH = { fontSize: 10 } as const;
const LABEL_ALLOW_FONT_SCALING =
  Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 13 ? false : undefined;

type IconComponent = React.ComponentType<{ size?: number; color?: ColorValue; strokeWidth?: number }>;

/**
 * Tab icon. The navigator renders this twice, stacked, and cross-fades:
 * the `focused` layer gets the yellow pill and `accentText` icon, the
 * other layer the plain `muted` icon.
 */
function TabIcon({
  Icon,
  focused,
  color,
  pillColor,
  onPillColor,
}: {
  Icon: IconComponent;
  focused: boolean;
  color: ColorValue;
  pillColor: string;
  onPillColor: string;
}): React.JSX.Element {
  return (
    <View style={[styles.pill, focused && { backgroundColor: pillColor }]}>
      <Icon size={22} color={focused ? onPillColor : color} strokeWidth={2} />
    </View>
  );
}

/**
 * A tab label: the navigator's own `Label` and styles, plus a Dynamic Type
 * ceiling (`maxFontSizeMultiplier`) the navigator has no option for.
 */
function TabLabel({
  color,
  children,
  labelStyle,
}: {
  color: ColorValue;
  children: string;
  labelStyle: StyleProp<TextStyle>;
}): React.JSX.Element {
  const { fonts } = useNavigationTheme();
  return (
    <Label
      style={[NAVIGATOR_LABEL_BENEATH, fonts.medium, labelStyle]}
      tintColor={color}
      allowFontScaling={LABEL_ALLOW_FONT_SCALING}
      maxFontSizeMultiplier={TAB_LABEL_MAX_FONT_SCALE}
    >
      {children}
    </Label>
  );
}

/** Tablet rail: the navigator's tab bar, with Add moved to the top. */
function RailTabBar(props: BottomTabBarProps): React.JSX.Element {
  return <BottomTabBar {...props} state={moveRouteFirst(props.state, ADD_ROUTE_NAME)} />;
}

const renderRailTabBar = (props: BottomTabBarProps) => <RailTabBar {...props} />;

export default function TabsLayout(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const insets = useSafeAreaInsets();
  // Floor at 4pt so devices without a home indicator (older iPhones, most
  // Android phones) still leave a small breathing gap under the labels.
  const bottomPad = Math.max(insets.bottom, 4);
  const { breakpoint, width } = useLayout();
  // Tablet: vertical icon rail on the left edge instead of bottom tabs.
  const rail = breakpoint === 'tablet';
  // Medium: centre the cells in a 560pt column. Phone keeps an 8pt gutter.
  const sideInset = tabBarSideInset(breakpoint, width);
  const icon = (Icon: IconComponent) => {
    function TabBarIcon({ focused, color }: { focused: boolean; color: ColorValue }) {
      return (
        <TabIcon
          Icon={Icon}
          focused={focused}
          color={color}
          pillColor={colors.accent}
          onPillColor={colors.accentText}
        />
      );
    }
    return TabBarIcon;
  };
  const labelStyle: TextStyle = {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.caption.fontSize,
    lineHeight: TYPE_RAMP.caption.lineHeight - 1,
    marginTop: 2,
  };
  const label = ({ color, children }: { color: ColorValue; children: string }) => (
    <TabLabel color={color} labelStyle={labelStyle}>
      {children}
    </TabLabel>
  );

  return (
    <Tabs
      // Rail only: Add first. The bottom bar keeps the navigator's default.
      tabBar={rail ? renderRailTabBar : undefined}
      screenListeners={{
        tabPress: () => {
          // Fire-and-forget; the haptic helper short-circuits on web
          // and swallows errors on native.
          void hapticSelection();
        },
      }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accentStrong,
        tabBarInactiveTintColor: colors.muted,
        // 'material' is the navigator's side-rail variant; it's only
        // valid with a left/right position, hence the paired switch.
        // Labels default to beside-icon on a side bar (a wide Mail-style
        // sidebar) — forcing below-icon collapses it to the compact
        // icon rail so the content area keeps the width.
        // Below-icon everywhere: the navigator otherwise switches to
        // beside-icon labels on any bar wider than 768pt (iPad portrait).
        tabBarPosition: rail ? 'left' : 'bottom',
        tabBarVariant: rail ? 'material' : 'uikit',
        tabBarLabelPosition: 'below-icon',
        // The pill marks the active tab; drop the rail's own tinted cell.
        tabBarActiveBackgroundColor: 'transparent',
        tabBarStyle: rail
          ? {
              backgroundColor: colors.bg,
              borderRightColor: colors.rule,
              borderRightWidth: StyleSheet.hairlineWidth,
            }
          : {
              backgroundColor: colors.bg,
              borderTopColor: colors.rule,
              borderTopWidth: StyleSheet.hairlineWidth,
              paddingTop: 8,
              paddingBottom: bottomPad,
              paddingHorizontal: sideInset > 0 ? sideInset : 8,
              height: TAB_BAR_BASE_HEIGHT + bottomPad,
            },
        tabBarItemStyle: rail ? { minHeight: 48 } : { minHeight: 48, justifyContent: 'center' },
        tabBarIconStyle: { width: PILL_WIDTH, height: PILL_HEIGHT },
        // A function label (TabLabel) carries its own style, so no
        // tabBarLabelStyle: the navigator only applies that to string labels.
        tabBarLabel: label,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: icon(Home),
        }}
      />
      <Tabs.Screen
        name="shows"
        options={{
          title: 'Shows',
          tabBarIcon: icon(List),
        }}
      />
      <Tabs.Screen
        name="add"
        options={{
          title: '',
          tabBarLabel: () => null,
          // testID for Maestro flows — see apps/mobile/e2e/flows/. The
          // accessibilityLabel below is what voice-over reads; the
          // testID is what Maestro selectors match. React Navigation
          // bottom-tab passes this prop through to tabBarButton.
          tabBarButtonTestID: 'add-tab',
          // Custom button so the whole accent disc is the touch target —
          // see header docblock.
          tabBarButton: (props) => (
            <AddTabButton
              {...props}
              vertical={rail}
              fabColor={colors.accent}
              iconColor={colors.accentText}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: 'Map',
          tabBarIcon: icon(MapPin),
        }}
      />
      <Tabs.Screen
        name="discover"
        options={{
          title: 'Discover',
          tabBarIcon: icon(Compass),
        }}
      />
    </Tabs>
  );
}

// We avoid importing BottomTabBarButtonProps from @react-navigation/bottom-tabs
// because the package isn't a direct dep of @showbook/mobile (it ships as
// a transitive dep of expo-router and isn't exposed to TS resolution).
// Instead we define a minimal structural type covering the fields the
// navigator actually passes; extra props (children, href, etc.) are
// discarded which is fine for our render path.
interface AddTabButtonOwnProps {
  onPress?: ((e: GestureResponderEvent) => void) | null;
  onLongPress?: ((e: GestureResponderEvent) => void) | null;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: { selected?: boolean };
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  android_ripple?: PressableAndroidRippleConfig | null;
}

interface AddTabButtonProps extends AddTabButtonOwnProps {
  /** True on the tablet rail: the cell hugs the disc instead of
   *  taking a fifth of the bar. */
  vertical?: boolean;
  fabColor: string;
  iconColor: string;
}

function AddTabButton({
  onPress,
  onLongPress,
  accessibilityState,
  accessibilityLabel,
  testID,
  style,
  android_ripple,
  vertical = false,
  fabColor,
  iconColor,
}: AddTabButtonProps): React.JSX.Element {
  return (
    <Pressable
      onPress={onPress ?? undefined}
      onLongPress={onLongPress ?? undefined}
      // Force button role even when the navigator passes a different
      // semantic role — this widget is unambiguously a button.
      accessibilityRole="button"
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel ?? 'Add'}
      testID={testID}
      android_ripple={android_ripple ?? undefined}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={[vertical ? styles.addCellVertical : styles.addCell, style]}
    >
      <View style={[styles.addFab, { backgroundColor: fabColor }]}>
        <Plus size={26} color={iconColor} strokeWidth={2.4} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  addCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCellVertical: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
  },
  addFab: {
    width: ADD_SIZE,
    height: ADD_SIZE,
    borderRadius: RADII.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pill: {
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

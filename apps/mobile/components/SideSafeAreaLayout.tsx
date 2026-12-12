/**
 * Side safe-area wrapper for Stack screens, used as the navigators'
 * `screenLayout`. Pads a screen's content clear of the window's left and
 * right safe areas (iPhone Duo's sensor column; zero on most devices in
 * portrait) with the page background behind the padding.
 *
 * It is the native SafeAreaView, which pads by how far the view actually
 * overlaps those areas: a full-width screen on Duo's outer screen gets the
 * 84pt, a form sheet centred on the inner screen gets none, and a nested
 * stack inside an already padded screen adds nothing. Routes in
 * FULL_BLEED_ROUTES render unwrapped and inset their own controls.
 */
import React from 'react';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { padsSideSafeArea } from '@/lib/responsive';
import { useTheme } from '@/lib/theme';

const SIDE_EDGES: readonly Edge[] = ['left', 'right'];

export function SideSafeAreaLayout({
  routeName,
  children,
}: {
  routeName: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const { tokens } = useTheme();
  if (!padsSideSafeArea(routeName)) return <>{children}</>;
  return (
    <SafeAreaView edges={SIDE_EDGES} style={{ flex: 1, backgroundColor: tokens.colors.bg }}>
      {children}
    </SafeAreaView>
  );
}

/** `screenLayout` for a Stack: wraps each screen in SideSafeAreaLayout. */
export function sideSafeAreaScreenLayout({
  route,
  children,
}: {
  route: { name: string };
  children: React.ReactElement;
}): React.ReactElement {
  return <SideSafeAreaLayout routeName={route.name}>{children}</SideSafeAreaLayout>;
}

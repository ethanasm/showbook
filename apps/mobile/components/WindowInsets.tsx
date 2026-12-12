/**
 * WindowInsets — the window's own safe-area insets, wherever you are.
 *
 * `useSafeAreaInsets()` answers for the nearest provider. Inside a native
 * tab (iOS 26+ iPhone, see lib/liquid-glass.ts) that provider sits under
 * the system tab bar, so its bottom inset includes the bar. A view that
 * covers the whole window from inside a tab, like `Sheet`'s modal, needs
 * the window's inset instead. The root layout uses `RootSafeAreaProvider`,
 * which publishes the root insets, so this stays live (rotation, iPhone
 * Duo fold) without reading `initialWindowMetrics`.
 */

import React, { createContext, useContext } from 'react';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
  type EdgeInsets,
} from 'react-native-safe-area-context';

const WindowInsetsContext = createContext<EdgeInsets | null>(null);

function WindowInsetsPublisher({ children }: { children: React.ReactNode }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return <WindowInsetsContext.Provider value={insets}>{children}</WindowInsetsContext.Provider>;
}

/** The app's root `SafeAreaProvider`, publishing its insets as the window's. */
export function RootSafeAreaProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <WindowInsetsPublisher>{children}</WindowInsetsPublisher>
    </SafeAreaProvider>
  );
}

/** The window's insets; the nearest provider's when no root provider is mounted. */
export function useWindowInsets(): EdgeInsets {
  const window = useContext(WindowInsetsContext);
  const local = useSafeAreaInsets();
  return window ?? local;
}

/**
 * BannerLayout: the app's banners in a strip at the top, the screens below.
 *
 * A banner used to be drawn over the screen and hid its header (logo,
 * search, profile). Here it takes its own space, so the screens move down
 * while one is up. The strip also covers the status bar area then, and the
 * nested `SafeAreaProvider` measures the insets for where the screens now
 * start, so they don't pad for the status bar a second time.
 *
 * The provider is always mounted: adding it only with a banner would remount
 * the whole navigator.
 */

import React, { createContext, useContext } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFeedback } from '@/lib/feedback';
import { BannerHost } from './Banner';

const BannerOffsetContext = createContext(0);

/**
 * How far the screens are pushed down, in pt. `KeyboardAvoidingView` needs it
 * as `keyboardVerticalOffset`: it measures itself within its parent and
 * would otherwise come up short by this much.
 */
export function useBannerOffset(): number {
  return useContext(BannerOffsetContext);
}

export function BannerLayout({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { banners } = useFeedback();
  const [height, setHeight] = React.useState(0);
  return (
    <View style={styles.fill}>
      <BannerHost onHeight={setHeight} />
      <SafeAreaProvider style={styles.fill}>
        <BannerOffsetContext.Provider value={banners.length > 0 ? height : 0}>
          {children}
        </BannerOffsetContext.Provider>
      </SafeAreaProvider>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

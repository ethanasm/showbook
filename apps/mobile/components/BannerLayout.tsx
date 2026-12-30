/**
 * BannerLayout: the offline strip and the app's banners at the top, the screens below.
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
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { BannerHost } from './Banner';
import { OfflineBanner } from './OfflineBanner';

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
  const { online } = useNetwork();
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const [height, setHeight] = React.useState(0);
  const showing = banners.length > 0 || !online;
  return (
    <View style={styles.fill}>
      {showing ? (
        <View
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          style={{
            backgroundColor: colors.bg,
            paddingTop: insets.top,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          }}
        >
          <OfflineBanner />
          <BannerHost />
        </View>
      ) : null}
      <SafeAreaProvider style={styles.fill}>
        <BannerOffsetContext.Provider value={showing ? height : 0}>
          {children}
        </BannerOffsetContext.Provider>
      </SafeAreaProvider>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

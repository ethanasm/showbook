/**
 * `keyboardVerticalOffset` for a screen whose `KeyboardAvoidingView` sits
 * below its header. Put `onRootLayout` on the screen's root view and
 * `onHeaderLayout` on a direct child of it that holds the header.
 */

import React from 'react';
import { Platform, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useBannerOffset } from './BannerLayout';
import { keyboardOffset } from '@/lib/keyboard-offset';

export function useKeyboardOffset({ modal }: { modal: boolean }): {
  offset: number;
  onRootLayout: (e: LayoutChangeEvent) => void;
  onHeaderLayout: (e: LayoutChangeEvent) => void;
} {
  const bannerOffset = useBannerOffset();
  const { height: windowHeight } = useWindowDimensions();
  const [rootHeight, setRootHeight] = React.useState(0);
  const [headerBottom, setHeaderBottom] = React.useState(0);
  const onRootLayout = React.useCallback(
    (e: LayoutChangeEvent) => setRootHeight(e.nativeEvent.layout.height),
    [],
  );
  const onHeaderLayout = React.useCallback((e: LayoutChangeEvent) => {
    const { y, height } = e.nativeEvent.layout;
    setHeaderBottom(y + height);
  }, []);
  return {
    offset: keyboardOffset({
      os: Platform.OS,
      modal,
      bannerOffset,
      windowHeight,
      rootHeight,
      headerBottom,
    }),
    onRootLayout,
    onHeaderLayout,
  };
}

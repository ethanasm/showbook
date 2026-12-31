/**
 * `keyboardVerticalOffset` for a screen whose `KeyboardAvoidingView` is inside
 * a wrapper that starts below the header. Put `onRootLayout` on the screen's
 * root view and `onHeaderLayout` on a direct child of it that holds the header.
 *
 * Not for an avoiding view that is itself a sibling of the header (Edit show):
 * its own position already counts the header, and adding it again leaves a
 * blank band above the keyboard.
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

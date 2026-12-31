/**
 * How far below the top of the window a `KeyboardAvoidingView`'s parent
 * starts, for its `keyboardVerticalOffset`.
 *
 * `KeyboardAvoidingView` compares the keyboard's place on the window with its
 * own place within its parent. Whatever sits above that parent (a banner, the
 * status bar, the screen's header) has to be added here, or the content stops
 * that much short of clearing the keyboard.
 */
export interface KeyboardOffsetInput {
  /** `Platform.OS`. */
  os: string;
  /** The screen is presented with `presentation: 'modal'`. */
  modal: boolean;
  /** How far the banners push a non-modal screen down (`useBannerOffset`). */
  bannerOffset: number;
  windowHeight: number;
  /** Height of the screen's root view; 0 until it is laid out. */
  rootHeight: number;
  /** Bottom edge of the header within the root, status bar padding included. */
  headerBottom: number;
}

export function keyboardOffset({
  os,
  modal,
  bannerOffset,
  windowHeight,
  rootHeight,
  headerBottom,
}: KeyboardOffsetInput): number {
  // iOS can show a modal as a sheet that starts below the top of the window and
  // runs to its bottom, over any banner. Its height gives its top (0 when it
  // fills the window).
  const top =
    os === 'ios' && modal
      ? rootHeight > 0
        ? Math.max(0, windowHeight - rootHeight)
        : 0
      : bannerOffset;
  return top + headerBottom;
}

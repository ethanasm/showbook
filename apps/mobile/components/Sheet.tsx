/**
 * Sheet — the app's modal sheet.
 *
 * Presentation follows the window class (`sheetPresentation` in
 * lib/responsive.ts): a bottom sheet on `phone`; a centred form sheet,
 * 540pt wide and at most 80% of the window tall, on `medium` and `tablet`.
 * The class is read on every render, so rotating or resizing the window
 * while the sheet is open re-presents it in place.
 *
 * Datebook: the panel is the `float` surface with the floating shadow and a
 * 1px `rule` ring; sheets use the `xl` radius.
 *
 * Height, three ways:
 *   - `fit`: the sheet owns a ScrollView around `children`, measures it and
 *     sizes itself to the content (plus its chrome, and the bottom safe-area
 *     inset on a bottom sheet), up to 90% (bottom) / 80% (form) of the
 *     window, past which the body scrolls. Pass `estimatedContentHeight`
 *     so the first frame is close. Use it for list-like sheets (action
 *     sheets, pickers): a form sheet then has no blank band under the last
 *     row, and a short phone never clips the last one.
 *   - `contentHeight`: the same fit, to a height the caller already knows.
 *     Overrides `fit`; the caller owns any scrolling.
 *   - `snapPoints` (default `['50%']`): a fixed height. A percentage is of
 *     the window on a bottom sheet and of an 844pt phone on a form sheet.
 *
 * Callers still on a percentage snap point, which a form sheet resolves
 * against the 844pt reference phone: convert each to `fit` when you touch
 * it: discover/AddToDiscoverSheet and FilterChipsRow. Every other sheet
 * uses `fit`.
 *
 * Dismissal: the backdrop, Android back and Escape on web (react-native-web's
 * Modal maps it to `onRequestClose`), and the VoiceOver escape scrub
 * (`onAccessibilityEscape`, iOS's accessibility "escape" action, which
 * Full Keyboard Access can also send from an iPad keyboard; not yet checked
 * on a device). React Native core has no hardware-key event for iOS views,
 * so a plain Escape key press on an iPad keyboard does not reach the sheet.
 */

import React from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII } from '@/lib/theme-utils';
import { GlassSurface } from './GlassSurface';
import { useGlassSurfaces, withAlpha } from '@/lib/liquid-glass';
import { useWindowInsets } from './WindowInsets';
import {
  fitSheetHeight,
  formSheetSize,
  nextMeasuredHeight,
  resolveSnapPoint,
  sheetPresentation,
  useLayout,
} from '@/lib/responsive';

const OPEN_DURATION_MS = 320;
const CLOSE_DURATION_MS = 240;
const AFTER_CLOSE_MS = 50;
const OPEN_EASING = Easing.out(Easing.cubic);
const CLOSE_EASING = Easing.in(Easing.cubic);
// When the keyboard is up the sheet shrinks to fit the visible area
// above it. Leave this much breathing room at the top of the screen
// so the sheet doesn't slam into the status bar / notch.
const KEYBOARD_TOP_MARGIN = 56;
// Floor on the keyboard-shrunk height so a tiny landscape keyboard
// can't collapse the sheet to a sliver.
const MIN_SHEET_HEIGHT = 240;
// The form sheet rises this far as it fades in.
const FORM_RISE = 24;
// Liquid Glass sheets: how much of the float colour tints the glass.
const GLASS_SHEET_TINT_ALPHA = 0.7;

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /**
   * The close animation has finished and the modal is gone. Open a second
   * sheet from here rather than next to `onClose`: iOS can't present one
   * modal while another is still up.
   */
  onClosed?: () => void;
  snapPoints?: (string | number)[];
  /**
   * Height of the body in pt. When set, the sheet fits it (plus its own
   * chrome, and the bottom safe-area inset on a bottom sheet) instead of
   * using `snapPoints`, up to 90% / 80% of the window; the caller's body
   * should scroll past that. Overrides `fit`.
   */
  contentHeight?: number;
  /**
   * Fit the sheet to its content: the sheet wraps `children` in a
   * ScrollView, measures it, and sizes itself to it (see the header).
   */
  fit?: boolean;
  /** `fit` only: the body height to use until the first measurement. */
  estimatedContentHeight?: number;
  /** `fit` only: the ScrollView's `contentContainerStyle` (padding and the like). */
  bodyStyle?: StyleProp<ViewStyle>;
  /** `fit` only: testID of the ScrollView. */
  bodyTestID?: string;
  /**
   * `fit` only: the ScrollView's `keyboardShouldPersistTaps`. Form sheets
   * with a focused TextInput pass `'handled'` so the first tap on a button
   * presses it instead of only dismissing the keyboard. Unset keeps the
   * React Native default.
   */
  bodyKeyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
  children: React.ReactNode;
}

// iOS presents a Modal in portrait only unless told otherwise; the sheet
// re-presents on rotation, so it must be allowed to rotate.
const SUPPORTED_ORIENTATIONS = [
  'portrait',
  'portrait-upside-down',
  'landscape-left',
  'landscape-right',
] as const;

export function Sheet({
  open,
  onClose,
  onClosed,
  snapPoints = ['50%'],
  contentHeight,
  fit = false,
  estimatedContentHeight,
  bodyStyle,
  bodyTestID,
  bodyKeyboardShouldPersistTaps,
  children,
}: SheetProps): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { breakpoint, width, height } = useLayout();
  const presentation = sheetPresentation(breakpoint);
  const isForm = presentation === 'form';
  // The window's inset, not the screen's: under native tabs a tab screen's
  // insets include the system tab bar, but this modal covers the window.
  const bottomInset = useWindowInsets().bottom;
  const glass = useGlassSurfaces();

  // Track the on-screen keyboard so we can shrink the sheet to fit the
  // visible area above it. Without this, a tall sheet (e.g. the
  // Discover add-typeahead at 72%) plus iOS's KAV `padding` behavior
  // pushes the top of the sheet — header + input — above the status
  // bar, so the user can't see what they're typing into.
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);
  React.useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // A bottom sheet resolves its snap point against the window. A form
  // sheet resolves a percentage against a phone-sized reference height
  // (callers' percentages are tuned for phone content), capped at 80% of
  // the window — see `formSheetSize`.
  const snapPoint = snapPoints[0] ?? '50%';
  const form = formSheetSize(width, height, snapPoint);
  // `fit`: the measured body once the ScrollView reports it, the estimate
  // before that. An explicit `contentHeight` overrides both.
  const [measuredHeight, setMeasuredHeight] = React.useState<number | null>(null);
  const fittedHeight =
    contentHeight ?? (fit ? (measuredHeight ?? estimatedContentHeight) : undefined);
  const snapHeight =
    fittedHeight !== undefined
      ? fitSheetHeight(fittedHeight, presentation, height, bottomInset)
      : isForm
        ? form.height
        : resolveSnapPoint(snapPoint, height);
  const sheetHeight =
    keyboardHeight > 0
      ? Math.max(
          MIN_SHEET_HEIGHT,
          Math.min(snapHeight, height - keyboardHeight - KEYBOARD_TOP_MARGIN),
        )
      : snapHeight;

  const [mounted, setMounted] = React.useState(open);
  const progress = useSharedValue(open ? 1 : 0);
  const onClosedRef = React.useRef(onClosed);
  React.useEffect(() => {
    onClosedRef.current = onClosed;
  });
  // A sheet that mounts closed also runs the close animation; that isn't a close.
  const wasOpenRef = React.useRef(open);
  const finishClose = React.useCallback(() => {
    setMounted(false);
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    // Let the unmount reach the native side before anything else presents.
    setTimeout(() => onClosedRef.current?.(), AFTER_CLOSE_MS);
  }, []);

  React.useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      setMounted(true);
      progress.value = withTiming(1, {
        duration: OPEN_DURATION_MS,
        easing: OPEN_EASING,
      });
    } else {
      progress.value = withTiming(
        0,
        { duration: CLOSE_DURATION_MS, easing: CLOSE_EASING },
        (finished) => {
          if (finished) runOnJS(finishClose)();
        },
      );
    }
  }, [open, progress, finishClose]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const sheetStyle = useAnimatedStyle(() =>
    isForm
      ? {
          opacity: progress.value,
          transform: [{ translateY: (1 - progress.value) * FORM_RISE }],
        }
      : {
          opacity: 1,
          transform: [{ translateY: (1 - progress.value) * sheetHeight }],
        },
  );

  if (!mounted) return null;

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      supportedOrientations={[...SUPPORTED_ORIENTATIONS]}
    >
      <KeyboardAvoidingView
        style={[styles.root, isForm && styles.rootForm]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Animated.View style={[styles.backdrop, backdropStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close sheet"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        {/* Two layers so iOS keeps the shadow: the outer one carries the
            shadow, size and animation; the inner one clips the content to
            the rounded corners (overflow: hidden on the shadowed view would
            drop the shadow). */}
        <Animated.View
          testID="sheet-panel"
          // VoiceOver's two-finger escape scrub dismisses the sheet like
          // the backdrop does.
          onAccessibilityEscape={onClose}
          style={[
            // Glass brings its own edge and depth: no shadow or fill here.
            glass ? null : styles.sheetShadow,
            isForm ? styles.cornersForm : styles.cornersBottom,
            { height: sheetHeight },
            glass ? null : { backgroundColor: colors.float },
            isForm ? { width: form.width } : styles.fullWidth,
            sheetStyle,
          ]}
        >
          <GlassSurface
            // iOS 26+: a Liquid Glass panel tinted with the float surface,
            // so rows stay legible; elsewhere the solid float panel.
            fallbackColor={colors.float}
            tintColor={withAlpha(colors.float, GLASS_SHEET_TINT_ALPHA)}
            fallbackStyle={{ borderColor: colors.rule }}
            glassStyle={styles.sheetGlass}
            style={[styles.sheet, isForm ? styles.sheetForm : styles.sheetBottom]}
          >
            {isForm ? null : (
              <View style={[styles.handle, { backgroundColor: colors.ruleStrong }]} />
            )}
            {fit && contentHeight === undefined ? (
              <ScrollView
                style={styles.fitScroll}
                contentContainerStyle={bodyStyle}
                bounces={false}
                showsVerticalScrollIndicator={false}
                onContentSizeChange={(_w, h) =>
                  setMeasuredHeight((prev) => nextMeasuredHeight(prev, h))
                }
                testID={bodyTestID}
                keyboardShouldPersistTaps={bodyKeyboardShouldPersistTaps}
              >
                {children}
              </ScrollView>
            ) : (
              children
            )}
          </GlassSurface>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  rootForm: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  sheetShadow: {
    ...FLOAT_SHADOW,
  },
  fullWidth: {
    width: '100%',
  },
  cornersBottom: {
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
  },
  cornersForm: {
    borderRadius: RADII.xl,
  },
  // The paddings, handle and hairlines below add up to SHEET_CHROME in
  // lib/responsive.ts (content-fitted sheets); change them together.
  sheet: {
    flex: 1,
    paddingBottom: 18,
    overflow: 'hidden',
  },
  sheetBottom: {
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sheetForm: {
    borderRadius: RADII.xl,
    paddingTop: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  // The glass panel keeps the hairline widths (SHEET_CHROME counts them)
  // but draws them clear.
  sheetGlass: {
    borderColor: 'transparent',
  },
  fitScroll: {
    flex: 1,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: RADII.pill,
    marginBottom: 14,
  },
});

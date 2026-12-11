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
 */

import React from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fitSheetHeight,
  formSheetSize,
  resolveSnapPoint,
  sheetPresentation,
  useLayout,
} from '@/lib/responsive';

const OPEN_DURATION_MS = 320;
const CLOSE_DURATION_MS = 240;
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

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  snapPoints?: (string | number)[];
  /**
   * Height of the body in pt. When set, the sheet fits it (plus its own
   * chrome, and the bottom safe-area inset on a bottom sheet) instead of
   * using `snapPoints`, up to 90% / 80% of the window; the caller's body
   * should scroll past that. Use it for short, list-like sheets so a form
   * sheet has no blank band under the last row.
   */
  contentHeight?: number;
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
  snapPoints = ['50%'],
  contentHeight,
  children,
}: SheetProps): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { breakpoint, width, height } = useLayout();
  const presentation = sheetPresentation(breakpoint);
  const isForm = presentation === 'form';
  const insets = useSafeAreaInsets();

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
  const snapHeight =
    contentHeight !== undefined
      ? fitSheetHeight(contentHeight, presentation, height, insets.bottom)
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

  React.useEffect(() => {
    if (open) {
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
          if (finished) runOnJS(setMounted)(false);
        },
      );
    }
  }, [open, progress]);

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
          style={[
            styles.sheetShadow,
            isForm ? styles.cornersForm : styles.cornersBottom,
            { height: sheetHeight, backgroundColor: colors.float },
            isForm ? { width: form.width } : styles.fullWidth,
            sheetStyle,
          ]}
        >
          <View
            style={[
              styles.sheet,
              isForm ? styles.sheetForm : styles.sheetBottom,
              { backgroundColor: colors.float, borderColor: colors.rule },
            ]}
          >
            {isForm ? null : (
              <View style={[styles.handle, { backgroundColor: colors.ruleStrong }]} />
            )}
            {children}
          </View>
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
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: RADII.pill,
    marginBottom: 14,
  },
});

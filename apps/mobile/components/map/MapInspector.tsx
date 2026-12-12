/**
 * MapInspector — the venue inspector that floats over the Map.
 *
 * Not modal: the map stays live around it, so tapping another pin swaps
 * what it shows. Its shape follows the width class (lib/map-inspector.ts):
 *
 *   phone   bottom sheet across the map with three detents. Tap the handle
 *           to walk half, full, peek; drag it to any detent; screen readers
 *           get increment / decrement actions.
 *   medium  the same sheet as a card, capped at 480 and anchored bottom-left.
 *   tablet  a 360 panel pinned top-right, sized to its content up to the map
 *           height, then its list scrolls.
 *
 * The class is read on every render, so rotating or resizing re-presents it.
 * Android's back button closes it, as it did when this was a modal sheet,
 * but only while Map is the focused screen.
 *
 * Datebook: the `float` surface, the floating shadow and a 1px `rule` ring;
 * `xl` radius on the sheet, `lg` on the tablet panel.
 */

import React from 'react';
import {
  Animated,
  BackHandler,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTheme } from '@/lib/theme';
import { FLOAT_SHADOW, RADII } from '@/lib/theme-utils';
import { useLayout } from '@/lib/responsive';
import {
  clampSheetHeight,
  detentHeight,
  handleLabel,
  inspectorShape,
  nextDetent,
  panelMaxHeight,
  sheetAvailableHeight,
  snapDetent,
  stepDetent,
  type InspectorDetent,
} from '@/lib/map-inspector';

export interface MapInspectorProps {
  /** Width and height of the map area the inspector floats over. */
  mapSize: { width: number; height: number };
  initialDetent: InspectorDetent;
  onClose: () => void;
  children: React.ReactNode;
}

const SETTLE_MS = 220;

export function MapInspector({
  mapSize,
  initialDetent,
  onClose,
  children,
}: MapInspectorProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { breakpoint } = useLayout();
  const shape = inspectorShape(breakpoint, mapSize.width);

  // Registered only while the Map screen is focused. Map keeps the
  // inspector mounted under a pushed screen or behind another tab, and a
  // listener added after React Navigation's runs first, so an unscoped
  // handler would swallow back presses meant for whatever is on top.
  useFocusEffect(
    React.useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        onClose();
        return true;
      });
      return () => sub.remove();
    }, [onClose]),
  );

  const chrome = {
    backgroundColor: colors.float,
    borderColor: colors.rule,
  };

  if (shape.kind === 'panel') {
    return (
      <View
        testID="map-inspector"
        accessibilityLabel="Selected venue"
        style={[
          styles.panel,
          chrome,
          {
            top: shape.inset,
            right: shape.inset,
            width: shape.width,
            maxHeight: panelMaxHeight(shape, mapSize.height),
          },
        ]}
      >
        {children}
      </View>
    );
  }

  return (
    <InspectorSheet
      available={sheetAvailableHeight(shape, mapSize.height)}
      initialDetent={initialDetent}
      style={
        shape.anchored === 'left'
          ? [
              styles.card,
              chrome,
              { left: shape.inset, bottom: shape.inset, width: shape.width },
            ]
          : [styles.sheet, chrome]
      }
      handleColor={colors.ruleStrong}
    >
      {children}
    </InspectorSheet>
  );
}

function InspectorSheet({
  available,
  initialDetent,
  style,
  handleColor,
  children,
}: {
  available: number;
  initialDetent: InspectorDetent;
  style: React.ComponentProps<typeof View>['style'];
  handleColor: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const [detent, setDetent] = React.useState<InspectorDetent>(initialDetent);
  const height = React.useRef(new Animated.Value(detentHeight(initialDetent, available))).current;
  const current = React.useRef(detentHeight(initialDetent, available));
  const dragStart = React.useRef(0);
  const availableRef = React.useRef(available);
  availableRef.current = available;

  const settleTo = React.useCallback(
    (next: InspectorDetent, animate = true) => {
      const target = detentHeight(next, availableRef.current);
      current.current = target;
      setDetent(next);
      if (animate) {
        Animated.timing(height, {
          toValue: target,
          duration: SETTLE_MS,
          useNativeDriver: false,
        }).start();
      } else {
        height.setValue(target);
      }
    },
    [height],
  );

  // Re-fit when the map area changes size (rotation, Split View, a resize).
  React.useEffect(() => {
    settleTo(detent, false);
    // Only the available height should trigger this; the detent is current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available]);

  // Created once: every callback reads refs, and `settleTo` is stable.
  const [pan] = React.useState(() =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 4 && Math.abs(g.dy) > Math.abs(g.dx),
        onPanResponderGrant: () => {
          dragStart.current = current.current;
        },
        onPanResponderMove: (_e, g) => {
          const h = clampSheetHeight(dragStart.current - g.dy, availableRef.current);
          current.current = h;
          height.setValue(h);
        },
        onPanResponderRelease: (_e, g) => {
          settleTo(snapDetent(current.current, g.vy, availableRef.current));
        },
        onPanResponderTerminate: () => {
          settleTo(snapDetent(current.current, 0, availableRef.current));
        },
      }),
  );

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'increment') settleTo(stepDetent(detent, 'up'));
    if (e.nativeEvent.actionName === 'decrement') settleTo(stepDetent(detent, 'down'));
  };

  return (
    <Animated.View
      testID="map-inspector"
      accessibilityLabel="Selected venue"
      style={[style, { height }]}
    >
      <View {...pan.panHandlers}>
        <Pressable
          testID="map-inspector-handle"
          onPress={() => settleTo(nextDetent(detent))}
          accessibilityRole="adjustable"
          accessibilityLabel={handleLabel(detent)}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={onAccessibilityAction}
          hitSlop={{ top: 8, bottom: 8 }}
          style={styles.handleHit}
        >
          <View style={[styles.handle, { backgroundColor: handleColor }]} />
        </Pressable>
      </View>
      <View style={styles.body}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    borderRadius: RADII.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 16,
    overflow: 'hidden',
    ...FLOAT_SHADOW,
  },
  card: {
    position: 'absolute',
    borderRadius: RADII.xl,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    ...FLOAT_SHADOW,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: RADII.xl,
    borderTopRightRadius: RADII.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    overflow: 'hidden',
    ...FLOAT_SHADOW,
  },
  // 28pt row plus 8pt hitSlop above and below: a 44pt target round the 40x5 grabber.
  handleHit: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 4,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: RADII.pill,
  },
  body: { flex: 1, minHeight: 0 },
});

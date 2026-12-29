/**
 * Handlers for link text inside a pressable row. The text takes the touch
 * from the row, so it has to repeat the row's long press, or holding it opens
 * the link. Text that isn't a link gets neither: any handler makes it take
 * the touch, and a tap on it would then do nothing. A hold takes 500 ms here
 * against the row's 300, because `Text` has no `delayLongPress`.
 */
export function rowLinkHandlers<E>(
  onPress: ((event: E) => void) | undefined,
  onRowLongPress: () => void,
): { onPress?: (event: E) => void; onLongPress?: () => void } {
  return onPress ? { onPress, onLongPress: onRowLongPress } : {};
}

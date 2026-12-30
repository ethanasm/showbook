/** The device half of `lib/apple-purchases.ts`. */

import { NativeModules, Platform } from 'react-native';
import type { AppStore } from './apple-purchases';

/**
 * RevenueCat's library, or null on Android and in an app older than it. Loaded
 * only to subscribe or for someone who has, so it costs everyone else nothing.
 * The web build is for tests and gets the shim.
 */
export function loadAppStore(): AppStore | null {
  if (Platform.OS === 'android') return null;
  if (Platform.OS === 'ios' && !NativeModules.RNPurchases) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('react-native-purchases').default as AppStore | undefined) ?? null;
}

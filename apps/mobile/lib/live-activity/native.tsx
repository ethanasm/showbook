import type { LiveActivityNative } from './native-types';

/**
 * Null: only the iPhone app has Live Activities (`native.ios.tsx`), so Android
 * never mentions them. The browser tests put a stand-in for iOS here. This is a
 * .tsx like the iPhone's, or Metro would find this one first on an iPhone too.
 */
export const liveActivityNative: LiveActivityNative | null = null as LiveActivityNative | null;

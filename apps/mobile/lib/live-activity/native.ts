import type { LiveActivityNative } from './native-types';

/**
 * Null: no build in the stores has the native code for Live Activities yet, so
 * the app never mentions them. CI's preview build replaces this file
 * (`native-preview/prepare.mjs`), and the browser tests a stand-in for iOS.
 */
export const liveActivityNative: LiveActivityNative | null = null as LiveActivityNative | null;

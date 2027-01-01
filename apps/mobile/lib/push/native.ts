import type { PushNative } from './native-types';

/**
 * Null: no build in the stores has the native code for notifications yet, so
 * the app never asks about them. CI's preview build replaces this file
 * (`native-preview/prepare.mjs`).
 */
export const pushNative: PushNative | null = null as PushNative | null;

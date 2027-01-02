import React from 'react';
import * as SecureStore from 'expo-secure-store';
import { liveActivityNative } from './native';
import { createLiveSession, type LiveNow } from './session';

/** Null where there is no Live Activity: Android, iPad, and every build without the native code. */
export const liveSession = liveActivityNative && createLiveSession(liveActivityNative, SecureStore);

const NOTHING: LiveNow = { state: 'none', plan: null, hidden: null };
const never = () => () => undefined;

export function useLiveActivity(): LiveNow {
  return React.useSyncExternalStore(liveSession?.subscribe ?? never, liveSession?.now ?? (() => NOTHING));
}

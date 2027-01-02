import type { PushNative } from './native-types';

/** Null: only the iPhone and iPad app has notifications (`native.ios.ts`), so Android and the web never ask about them. */
export const pushNative: PushNative | null = null as PushNative | null;

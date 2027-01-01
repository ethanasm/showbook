/** What the app needs from iOS for notifications. Implemented in `native-preview/`. */
export interface PushNative {
  permission(): Promise<'granted' | 'denied' | 'undetermined'>;
  /** Shows Apple's question. True if they said yes. */
  ask(): Promise<boolean>;
  /** Apple's address for this phone, null if it gave none. */
  address(): Promise<string | null>;
  /** True for a build Apple serves from its test system. */
  sandbox(): Promise<boolean>;
  /** Apple gave the phone an address `address` didn't return: a new one, or a late first one. Returns how to stop listening. */
  onAddress(listener: (token: string) => void): () => void;
  /** Someone tapped a notification, the one that started the app included. */
  onOpened(listener: (payload: unknown) => void): () => void;
  /** Takes away what is on the lock screen and tells Apple to stop delivering. */
  forget(): Promise<void>;
}

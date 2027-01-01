/**
 * Keeps the server's list of phones true to who is signed in on this one.
 * Nothing here imports native code, so it is tested in Node.
 */
import type { PushNative } from './native-types';

export interface PushApi {
  register(input: { installationId: string; token: string | null; sandbox: boolean }): Promise<unknown>;
}

interface Store {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
}

const INSTALLATION_KEY = 'showbook.push.installation';

/** This installation's own random id. It says nothing about the phone or the person. */
export async function installationId(store: Store, newId: () => string): Promise<string> {
  const known = await store.getItemAsync(INSTALLATION_KEY);
  if (known) return known;
  const id = newId();
  await store.setItemAsync(INSTALLATION_KEY, id);
  return id;
}

/**
 * Tells the server where to reach this phone, after sign-in. The server is
 * asked first, so where notifications are off nobody sees Apple's question.
 * Apple and the person can take a while to answer. `signedIn` says whether
 * whoever this was for is still there, and nothing is registered after them.
 */
export async function registerPhone(
  native: PushNative,
  api: PushApi,
  id: string,
  signedIn: () => boolean = () => true,
): Promise<'on' | 'denied' | 'off' | 'left'> {
  const sandbox = await native.sandbox();
  const register = (token: string | null) => api.register({ installationId: id, token, sandbox });
  let permission = await native.permission();
  try {
    if (permission === 'undetermined') {
      if (!signedIn()) return 'left';
      await register(null);
      permission = (await native.ask()) ? 'granted' : 'denied';
      if (permission === 'denied') return 'denied';
    }
    const address = permission === 'granted' ? await native.address() : null;
    if (!signedIn()) return 'left';
    await register(address);
  } catch (err) {
    if ((err as { data?: { code?: string } } | null)?.data?.code === 'NOT_FOUND') return 'off';
    throw err;
  }
  return permission === 'granted' ? 'on' : 'denied';
}

/**
 * At sign-out. Takes the session being ended, because by now the app has
 * dropped it. Without a connection the server isn't told, and `forget` alone
 * has to keep the next person from seeing this one's notifications.
 */
export async function forgetPhone(
  native: PushNative,
  args: { apiUrl: string; token: string; installationId: string; fetchImpl?: typeof fetch },
): Promise<void> {
  const { apiUrl, token, installationId: id, fetchImpl = fetch } = args;
  await Promise.allSettled([
    native.forget(),
    fetchImpl(`${apiUrl.replace(/\/+$/, '')}/api/trpc/push.revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ json: { installationId: id } }),
    }),
  ]);
}

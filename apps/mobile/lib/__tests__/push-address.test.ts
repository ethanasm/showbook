import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import ts from 'typescript';
import type { PushNative } from '../push/native-types';

const A = 'aa'.repeat(32);
const B = 'bb'.repeat(32);

/**
 * The iPhone's own code, with Apple played by the test. Its packages don't
 * load in Node, so it is loaded by hand.
 */
function iphone(build: { environment: string | null; release: number } = { environment: null, release: 5 }) {
  let hear: ((event: { data: string }) => void) | undefined;
  let issued: string | null = null;
  const waiting: ((token: { data: string }) => void)[] = [];
  const give = (data: string) => {
    issued = data;
    hear?.({ data });
    for (const answer of waiting.splice(0)) answer({ data });
  };
  const packages: Record<string, unknown> = {
    'expo-application': {
      ApplicationReleaseType: { SIMULATOR: 1 },
      getIosPushNotificationServiceEnvironmentAsync: async () => build.environment,
      getIosApplicationReleaseTypeAsync: async () => build.release,
    },
    'expo-notifications': {
      setNotificationHandler: () => undefined,
      addPushTokenListener: (fn: typeof hear) => ((hear = fn), { remove: () => (hear = undefined) }),
      getDevicePushTokenAsync: () => {
        // Asking again answers at once, and tells the listener too.
        if (issued) hear?.({ data: issued });
        return issued ? Promise.resolve({ data: issued }) : new Promise((resolve) => waiting.push(resolve));
      },
    },
  };
  const source = readFileSync(new URL('../push/native.ios.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const made = {} as { pushNative: PushNative };
  new Function('exports', 'require', code.outputText)(made, (name: string) => packages[name]);
  const heard: string[] = [];
  const stop = made.pushNative.onAddress((token) => heard.push(token));
  return { native: made.pushNative, give, forget: () => (issued = null), heard, stop };
}

test('only development builds and the simulator use the test side of Apple', async () => {
  const sandbox = (environment: string | null, release: number) => iphone({ environment, release }).native.sandbox();
  assert.equal(await sandbox(null, 5), false, 'TestFlight and the App Store');
  assert.equal(await sandbox('production', 4), false, 'ad hoc');
  assert.equal(await sandbox('development', 3), true, 'development');
  assert.equal(await sandbox(null, 1), true, 'simulator');
});

test('an address that comes in time is handed over once', async () => {
  const { native, give, heard } = iphone();
  const asked = native.address();
  give(A);
  assert.equal(await asked, A);
  assert.equal(await native.address(), A);
  give(A);
  assert.deepEqual(heard, []);
  give(B);
  assert.deepEqual(heard, [B]);
});

test('a first address that comes after the wait still reaches the app, once', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { native, give, heard, stop } = iphone();
  const asked = native.address();
  mock.timers.tick(15_000);
  assert.equal(await asked, null);
  give(A);
  assert.deepEqual(heard, [A]);
  assert.equal(await native.address(), A);
  give(A);
  assert.deepEqual(heard, [A]);
  stop();
  give(B);
  assert.deepEqual(heard, [A]);
});

test('the next person on the phone gets a late address too, though it is the same one', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { native, give, forget, heard } = iphone();
  const first = native.address();
  give(A);
  assert.equal(await first, A);

  forget();
  const second = native.address();
  mock.timers.tick(15_000);
  assert.equal(await second, null);
  give(A);
  assert.deepEqual(heard, [A]);
});

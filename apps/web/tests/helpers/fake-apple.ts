import { randomUUID } from 'node:crypto';
import { request, type BrowserContext, type Page } from '@playwright/test';

// Made-up Apple accounts for apple-music.spec.ts. The server behind them is
// tests/fake-apple-music/server.mjs, started by playwright.config.ts.

const WEB_PORT = Number(process.env.PLAYWRIGHT_PORT ?? 3003);
const FAKE_URL = `http://127.0.0.1:${WEB_PORT + 1000}`;

export interface AppleAccount {
  subscribed: boolean;
  revoked: boolean;
  artists: string[];
  songs: { name: string; artist: string }[];
  playlists: { id: string; name: string; tracks: string[]; globalId: string | null }[];
  /** Every call the app made about this account, as "GET /v1/me/…". */
  requests: string[];
  /** Answer the next call to `at` with `status`. */
  failNext: { at: string; status: number } | null;
}

async function call<T>(method: string, path: string, data?: object): Promise<T> {
  const api = await request.newContext();
  try {
    const response = await api.fetch(`${FAKE_URL}${path}`, { method, data });
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return (await response.json()) as T;
  } finally {
    await api.dispose();
  }
}

export class FakeApple {
  private constructor(readonly token: string) {}

  static async create(
    account: Partial<Pick<AppleAccount, 'subscribed' | 'artists' | 'songs'>> = {},
  ): Promise<FakeApple> {
    const { token } = await call<{ token: string }>('POST', '/fake/accounts', account);
    return new FakeApple(token);
  }

  read(): Promise<AppleAccount> {
    return call('GET', `/fake/accounts/${this.token}`);
  }

  async change(change: Partial<AppleAccount>): Promise<void> {
    await call('PATCH', `/fake/accounts/${this.token}`, change);
  }

  /**
   * Stand in for Apple's script in every window of `context`. Signing in gives
   * this account's token, once the stand-in has checked the developer token
   * the page was given.
   */
  async signInFrom(context: BrowserContext): Promise<void> {
    const name = `appleSignIn_${randomUUID().replaceAll('-', '')}`;
    await context.exposeFunction(name, async (developerToken: string, origin: string) => {
      await call('POST', '/fake/authorize', { developerToken, origin, token: this.token });
      return this.token;
    });
    await context.route('https://js-cdn.music.apple.com/**', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `{
          let developerToken;
          window.MusicKit = {
            configure: async (config) => { developerToken = config.developerToken; },
            getInstance: () => ({ authorize: () => window.${name}(developerToken, location.origin) }),
          };
          document.dispatchEvent(new Event('musickitloaded'));
        }`,
      }),
    );
  }
}

/** Call a mutation as the page's signed-in user. */
export async function mutate<T>(page: Page, path: string, input?: object): Promise<T> {
  const response = await page.request.post(`/api/trpc/${path}`, { data: { json: input ?? null } });
  const body = (await response.json()) as {
    result?: { data: { json: T } };
    error?: { json: { message: string } };
  };
  if (!body.result) throw new Error(body.error?.json.message ?? `HTTP ${response.status()}`);
  return body.result.data.json;
}

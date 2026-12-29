/**
 * MusicKit on the web, used only to connect an account. Apple's terms want
 * the script loaded from Apple, so it is never bundled. Everything after
 * connecting goes through our server (`packages/api/src/apple-music.ts`).
 */

const SCRIPT_URL = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";

/** Set by the connect window; the tab that opened it listens for the change. */
export const APPLE_MUSIC_CONNECTED_KEY = "showbook:apple-music-connected";

export interface MusicKitInstance {
  authorize(): Promise<string | undefined>;
}

interface MusicKitGlobal {
  configure(config: {
    developerToken: string;
    app: { name: string; build: string };
  }): Promise<unknown>;
  getInstance(): MusicKitInstance;
}

function musicKit(): MusicKitGlobal | undefined {
  return (window as unknown as { MusicKit?: MusicKitGlobal }).MusicKit;
}

export async function loadMusicKit(developerToken: string): Promise<MusicKitInstance> {
  if (!musicKit()) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      const timer = window.setTimeout(() => reject(new Error("unavailable")), 20_000);
      document.addEventListener(
        "musickitloaded",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      script.src = SCRIPT_URL;
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("unavailable"));
      };
      document.head.appendChild(script);
    });
  }
  const kit = musicKit();
  if (!kit) throw new Error("unavailable");
  await kit.configure({ developerToken, app: { name: "Showbook", build: "1" } });
  return kit.getInstance();
}

/**
 * MusicKit keeps the user's token in this browser's storage and would hand it
 * to whoever connects next. Our server has its own encrypted copy.
 */
export function forgetMusicKitLogin(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("music.")) window.localStorage.removeItem(key);
    }
  } catch {
    // Storage is blocked, so MusicKit kept nothing either.
  }
}

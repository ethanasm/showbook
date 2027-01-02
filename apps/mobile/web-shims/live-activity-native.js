// Stands in for iOS in the browser tests (lib/live-activity/native.ts).
// window.__liveActivity = { allowed, shown } set before the app starts turns it
// on; without it the app behaves as in a build without the native code.
const phone = typeof window !== 'undefined' ? window.__liveActivity : undefined;

export const liveActivityNative = phone
  ? {
      running: () => Boolean(phone.shown),
      async show(plan, links, staleAt) {
        if (!phone.allowed) return 'off';
        phone.shown = { plan, links: { ...links, open: phone.shown?.links.open ?? links.open }, staleAt };
        return 'on';
      },
      async end() {
        phone.shown = null;
      },
      async clearEnded() {},
    }
  : null;

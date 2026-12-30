/**
 * Who went from here to subscribe, so the app can thank them when they are back.
 * Kept in the browser, not in the address Stripe returns to: some people come
 * back by themselves. The account's email keeps it from the next account here.
 */

const KEY = "showbook:new-subscriber";

export function rememberSubscribing(email: string | null): void {
  try {
    if (email) window.localStorage.setItem(KEY, email);
  } catch {
    // No storage, so no thank-you.
  }
}

export function whoWasSubscribing(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetSubscribing(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

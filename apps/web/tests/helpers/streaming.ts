import type { Page } from '@playwright/test';

// A production build streams each route's HTML in behind its loading.tsx
// Suspense boundary. For a moment after hydration React keeps the streamed
// copy in a `<div hidden id="S:n">` alongside the live tree, so every test
// id matches twice and strict-mode locators throw. Dev mode doesn't show
// this, which is why it only bites in CI. Navigate, then wait for React
// to drop the hidden copy (same wait as venues-list.spec.ts).
export async function gotoSettled(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('[id^="S:"][hidden]'));
}

import type { Locator, Page } from '@playwright/test';

/**
 * One of Discover's page actions (Following, the music import, Refresh).
 * Below 600 they sit in the menu beside the title, so open it first.
 */
export async function discoverAction(page: Page, name: RegExp): Promise<Locator> {
  if (page.viewportSize()!.width >= 600) return page.getByRole('button', { name });
  const item = page.getByRole('menuitem', { name });
  if (!(await item.isVisible())) await page.getByTestId('discover-menu-trigger').click();
  return item;
}

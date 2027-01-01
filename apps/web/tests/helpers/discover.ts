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

/** Opens the filter panel, and one of its lists when asked. */
export async function openFilters(
  page: Page,
  facet?: 'venues' | 'artists' | 'regions',
): Promise<Locator> {
  const panel = page.getByTestId('discover-filters-panel');
  if (!(await panel.isVisible())) await page.getByTestId('discover-filters').click();
  if (!facet) return panel;
  const menu = page.getByTestId(`discover-menu-${facet}`);
  if (!(await menu.isVisible())) await page.getByTestId(`discover-filter-${facet}`).click();
  return menu;
}

/** Discover's search field. Below 600 the top bar's search button opens it. */
export async function searchDiscover(page: Page, text: string): Promise<void> {
  const field = page.getByTestId('discover-search-input');
  if (!(await field.isVisible())) {
    await page.getByRole('button', { name: 'Search', exact: true }).click();
  }
  await field.fill(text);
}

import { test, expect } from '@playwright/test';
import { stubShowDetail } from './show-detail-fixtures';

// The date field of the Add form: typing, picking from the calendar, clearing.

test('takes a typed date, a picked one, and an empty one', async ({ page }) => {
  await stubShowDetail(page);
  await page.goto('/add/form');
  const field = page.locator('input[data-testid="date-input"], [data-testid="date-input"] input').first();
  await expect(field).toBeVisible({ timeout: 15_000 });

  await field.fill('8/5/2018');
  await field.blur();
  await expect(field).toHaveValue('Aug 5, 2018');

  await page.getByTestId('date-input-calendar').click();
  const picker = page.getByTestId('date-picker');
  await expect(picker.getByText('August')).toBeVisible();
  await expect(picker.getByText('2018')).toBeVisible();
  await picker.getByRole('button', { name: 'Next month' }).click();
  await picker.getByRole('button', { name: 'Previous year' }).click();
  await picker.getByTestId('date-picker-grid').getByText('14', { exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(field).toHaveValue('Sep 14, 2017');

  await field.fill('');
  await field.blur();
  await expect(field).toHaveValue('');
});

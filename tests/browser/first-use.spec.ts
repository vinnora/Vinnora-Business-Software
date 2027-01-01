/** A new customer's first minutes: sign up, sign in, make a record, find it again. */
import { expect, test } from '@playwright/test';
import { signUp } from './sign-up';

test('sign up, sign in and save the first warehouse', async ({ page }) => {
  const broken: string[] = [];
  page.on('pageerror', (e) => broken.push(e.message));
  await signUp(page, 'operations');

  await page.goto('/app/operations/Warehouse/new');
  await expect(page.locator('input[name="f:isActive"]')).toBeChecked();
  await page.locator('input[name="f:name"]').fill('Peenya Store');
  await page.getByRole('button', { name: 'Save Warehouse' }).first().click();
  await page.waitForURL(/\/Warehouse\/[0-9a-f-]{36}/);
  await page.goto('/app/operations/Warehouse');
  await expect(page.getByRole('link', { name: 'Peenya Store' }).first()).toBeVisible();
  expect(broken).toEqual([]);
});

test('a page that needs sign-in sends strangers to sign in', async ({ page }) => {
  await page.goto('/app/operations/Warehouse');
  await expect(page).toHaveURL(/\/login\?next=/);
});

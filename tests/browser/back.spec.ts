/** Back from a record opens its list as it was, and never the edit page again. */
import { expect, test } from '@playwright/test';
import { signUp } from './sign-up';

test('back from a record goes to the list', async ({ page }) => {
  await signUp(page, 'crm');
  await page.setViewportSize({ width: 1334, height: 780 });
  await page.goto('/app/crm/Customer/new');
  await page.locator('input[name="f:name"]').fill('Backwater Traders');
  await page.getByRole('button', { name: 'Save Customer' }).click();
  await page.waitForURL(/\/Customer\/[0-9a-f-]{36}/);

  const list = /\/Customer\?(.*&)?q=Backwater/;
  const record = page.getByRole('heading', { name: 'Backwater Traders' });
  const edit = async () => {
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await page.waitForURL(/edit=record/);
    await expect(page.getByRole('button', { name: 'Save Customer' }).first()).toBeVisible();
  };
  const save = async () => {
    await page.getByRole('button', { name: 'Save Customer' }).first().click();
    await page.waitForURL((u) => !u.search.includes('edit='));
    await expect(page.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
  };

  await page.goto('/app/crm/Customer?q=Backwater');
  await page.getByRole('link', { name: 'Backwater Traders' }).first().click();
  await expect(record).toBeVisible();

  // Saved twice, and cancelled once: still straight to the list, with its search.
  await edit();
  await save();
  await edit();
  await save();
  await edit();
  await page.getByRole('link', { name: 'Cancel' }).first().click();
  await page.waitForURL((u) => !u.search.includes('edit='));
  await page.getByRole('link', { name: 'Back to Customers' }).click();
  await page.waitForURL(list);
  await expect(page.getByRole('link', { name: 'Backwater Traders' }).first()).toBeVisible();

  // The browser's own Back button, after a save.
  await page.getByRole('link', { name: 'Backwater Traders' }).first().click();
  await expect(record).toBeVisible();
  await edit();
  await save();
  await page.goBack();
  await page.waitForURL(list);
});

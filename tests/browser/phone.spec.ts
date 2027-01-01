/** The same app on a phone: its own menu, lists and short form, and none of the desktop's tools. */
import { expect, test } from '@playwright/test';
import { signUp } from './sign-up';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('add and find a record on a phone', async ({ page }) => {
  const broken: string[] = [];
  page.on('pageerror', (e) => broken.push(e.message));
  await signUp(page, 'crm');
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // New, from the bar at the bottom: a few fields, the rest one tap away.
  await page.goto('/app/crm');
  await fits();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add new' }).getByRole('link', { name: 'Customer' }).click();
  await page.waitForURL(/\/Customer\/new/);
  const website = page.locator('input[name="f:website"]');
  await expect(page.getByRole('button', { name: 'More details' })).toBeVisible();
  await expect(website).toBeHidden();
  await expect(page.getByRole('button', { name: 'Save & New' })).toBeHidden();
  await fits();
  await page.locator('input[name="f:name"]').fill('Pocket Traders');
  await page.getByRole('button', { name: 'More details' }).click();
  await website.fill('pocket.example');
  await page.getByRole('button', { name: 'Save Customer' }).click();
  await page.waitForURL(/\/Customer\/[0-9a-f-]{36}/);

  // The record: no page editing, and the layout editor does not open.
  await expect(page.getByRole('heading', { name: 'Pocket Traders' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit page' })).toBeHidden();
  await fits();
  await page.goto(`${page.url().split('?')[0]}?edit=layout`);
  await expect(page.getByText('Open this on a computer')).toBeVisible();

  // The list: cards, not the table.
  await page.goto('/app/crm/Customer');
  await expect(page.getByRole('link', { name: 'Pocket Traders' })).toHaveCount(1);
  await expect(page.getByRole('grid')).toBeHidden();
  await fits();

  // A saved link to a board opens the list; settings wait for a computer.
  await page.goto('/app/crm/Deal?mode=board');
  await expect(page).not.toHaveURL(/mode=board/);
  await page.goto('/setup/objects');
  await expect(page.getByText('Open this on a computer')).toBeVisible();

  // On a larger screen the same pages have their tools.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByText('Open this on a computer')).toBeHidden();
  await page.goto('/app/crm/Deal?mode=board');
  await expect(page.getByText('Columns by')).toBeVisible();
  expect(broken).toEqual([]);
});

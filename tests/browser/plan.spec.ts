/** Cancel a plan, keep it after all, and read and export the data once it has ended (BIL-03). */
import { expect, test } from '@playwright/test';
import { query, signUp } from './sign-up';

test('cancel, keep, and read only after the end', async ({ page }) => {
  const broken: string[] = [];
  page.on('pageerror', (e) => broken.push(e.message));
  const { email } = await signUp(page, 'crm');
  const day = 86400_000;
  const plan = (patch: Record<string, unknown>) => query(`update orgs set subscription = subscription || $2::jsonb where id = (select org_id from users where email = $1)`, [email, JSON.stringify(patch)]);
  await plan({ plan: 'standard', apps: ['crm', 'finance'], users: 3, status: 'active', paidUntil: new Date(Date.now() + 40 * day).toISOString() });

  await page.goto('/app/crm/Customer/new');
  await page.locator('input[name="f:name"]').fill('Kept Traders');
  await page.getByRole('button', { name: 'Save Customer' }).first().click();
  await page.waitForURL(/\/Customer\/[0-9a-f-]{36}/);
  const record = page.url().split('?')[0];

  await page.goto('/profile/plan');
  await page.getByRole('button', { name: 'Cancel plan…' }).click();
  await page.getByRole('button', { name: /^Cancel on / }).click();
  await expect(page.getByRole('heading', { name: 'Your plan is cancelled' })).toBeVisible();
  await page.goto('/app/crm');
  await expect(page.getByText(/Your plan is cancelled and ends on/)).toBeVisible();
  await page.getByRole('link', { name: 'Keep my plan' }).click();
  await page.getByRole('button', { name: 'Keep my plan' }).click();
  await expect(page.getByRole('heading', { name: 'Cancel your plan' })).toBeVisible();

  // A form opened before the plan ended is turned away when it is saved after.
  await page.goto('/app/crm/Customer/new');
  await page.locator('input[name="f:name"]').fill('Too Late Ltd');
  await plan({ paidUntil: new Date(Date.now() - 10 * day).toISOString() });
  await page.getByRole('button', { name: 'Save Customer' }).first().click();
  await page.waitForURL(/\/profile\/plan\/checkout/);
  expect(await query(`select 1 from records where name = 'Too Late Ltd'`, [])).toHaveLength(0);

  // From the checkout to the data: it opens and exports, without the buttons that change it.
  await page.goto('/');
  await page.waitForURL(/\/profile\/plan\/checkout/);
  await page.getByRole('link', { name: 'Open your data' }).click();
  await page.waitForURL(/\/($|\?|app\/)/);
  await page.goto('/app/crm/Customer');
  await expect(page.getByText(/You can open and export your data until/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Kept Traders' }).first()).toBeVisible();
  await page.goto(record);
  await expect(page.getByRole('heading', { name: 'Kept Traders' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  const file = await page.request.get('/api/records/export?object=Customer&format=csv');
  expect(await file.text()).toContain('Kept Traders');

  // Their own company details can still be put right before paying.
  await page.goto('/profile/company');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(page.getByText('Company details saved.')).toBeVisible();
  await expect(page).toHaveURL(/\/profile\/company/);
  expect(broken).toEqual([]);
});

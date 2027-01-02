/** An administrator signs in on a second device with a recovery code, and signs the first one out. */
import { expect, test } from '@playwright/test';
import { signUp } from './sign-up';

test('sign in with a code and sign out another device', async ({ page, browser }) => {
  const u = await signUp(page, 'operations', true);

  const other = await browser.newContext();
  const phone = await other.newPage();
  await phone.goto('/profile/security');
  await phone.locator('input[name="email"]').fill(u.email);
  await phone.locator('input[name="password"]').fill(u.password);
  await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
  await phone.waitForURL(/\/login\/two-step/);
  // Nothing opens without the code.
  await phone.goto('/profile');
  await expect(phone).toHaveURL(/\/login\?next=/);
  await phone.goto('/login/two-step');
  await phone.getByLabel('Code from your authenticator app').fill('000000');
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.getByText('That code is not right')).toBeVisible();
  await phone.getByRole('button', { name: /use a recovery code/ }).click();
  await phone.getByLabel('Recovery code').fill(u.recovery[0]);
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await phone.waitForURL(/\/profile\/security/);
  await expect(phone.getByText('9 recovery codes left.')).toBeVisible();
  await expect(phone.getByText('This device')).toHaveCount(1);

  await phone.getByRole('button', { name: 'Sign out all other devices' }).click();
  await expect(phone.getByText('Your other devices are signed out.')).toBeVisible();
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login/);
  await other.close();
});

import type { Page } from '@playwright/test';
import { codeAt, stepAt } from '../../src/lib/auth/totp';

/** Signs up a new company for one app and signs its owner in, setting up their authenticator app. */
export async function signUp(page: Page, app: string) {
  const email = `owner-${Date.now()}@example.test`;
  const password = 'Browser-test-9134';

  await page.goto(`/signup?apps=${app}&plan=standard&months=12&users=1`);
  await page.getByLabel('Your name').fill('Test Owner');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Company name').fill('Browser Test Works');
  await page.getByRole('combobox', { name: 'State' }).selectOption('Karnataka');
  await page.locator('input[name="sells-choice"]').first().check();
  await page.locator('input[name="industry-choice"]').first().check();
  await page.getByRole('button', { name: 'See suggested apps' }).click();
  await page.getByRole('button', { name: 'Create workspace' }).click();

  await page.waitForURL(/\/login/);
  // The sign-up page is kept behind this one, hidden.
  await page.locator('input[name="email"]:visible').fill(email);
  await page.locator('input[name="password"]:visible').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/login\/two-step/);
  const secret = (await page.locator('code').innerText()).replace(/\s/g, '');
  await page.getByLabel('6-digit code').fill(codeAt(secret, stepAt()));
  await page.getByRole('button', { name: 'Turn on and sign in' }).click();
  const codes = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem');
  await codes.first().waitFor();
  const recovery = await codes.allInnerTexts();
  await page.getByRole('button', { name: 'I have saved them, continue' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return { email, password, secret, recovery };
}

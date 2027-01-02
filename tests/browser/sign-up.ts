import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { EncryptJWT } from 'jose';
import pg from 'pg';
import { codeAt, stepAt } from '../../src/lib/auth/totp';

/** Asks the test server's own database. */
export async function query(sql: string, values: unknown[] = []) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.pathname = '/browser_test';
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  try {
    return (await db.query(sql, values)).rows;
  } finally {
    await db.end();
  }
}

/** What the emailed link opens (src/lib/auth/email-confirm.ts): the test server sends no email, so the link is made here. */
async function confirmLink(email: string) {
  const rows = await query('select id, password_hash from users where email = $1', [email]);
  const mark = createHash('sha256').update(`${email}\n${rows[0].password_hash}`).digest('base64url').slice(0, 22);
  const key = createHash('sha256').update(`vinnora-sign-in:${'browser-test-secret-'.repeat(3)}`).digest();
  const token = await new EncryptJWT({ data: { userId: rows[0].id, mark }, purpose: 'confirm-email' }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setIssuedAt().setExpirationTime('1h').encrypt(key);
  return `/confirm-email?token=${token}`;
}

/** Signs up a new company for one app and signs its owner in, setting up their authenticator app. */
export async function signUp(page: Page, app: string, skipFirst = false) {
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
  // Nobody gets in before the email is confirmed.
  await page.locator('input[name="email"]:visible').fill(email);
  await page.locator('input[name="password"]:visible').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'could not be sent' }).first().waitFor();
  await page.goto(await confirmLink(email));
  await page.getByRole('button', { name: 'Confirm my email' }).click();
  await page.waitForURL(/confirmed=1/);
  // The sign-up page is kept behind this one, hidden.
  await page.locator('input[name="email"]:visible').fill(email);
  await page.locator('input[name="password"]:visible').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/login\/two-step/);
  if (skipFirst) {
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    // Asked again the next time.
    await page.context().clearCookies();
    await page.goto('/login');
    await page.locator('input[name="email"]:visible').fill(email);
    await page.locator('input[name="password"]:visible').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(/\/login\/two-step/);
  }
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

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { query, signUp } from './sign-up';

/** Pages work under the security headers, and would still work if the reported policy were enforced (OPS-08). */
test('security headers', async ({ page, baseURL }) => {
  const blocked: string[] = [];
  page.on('console', (m) => {
    if (/Content.Security.Policy/i.test(m.text())) blocked.push(m.text());
  });

  for (const p of ['/login', '/f/none', '/api/health']) {
    const h = (await page.request.get(p)).headers();
    expect(h['x-powered-by']).toBeUndefined();
    expect(h['strict-transport-security']).toContain('max-age');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['content-security-policy']).toContain(p === '/f/none' ? 'frame-ancestors *' : "frame-ancestors 'self'");
    expect(h['x-frame-options']).toBe(p === '/f/none' ? undefined : 'SAMEORIGIN');
  }

  await page.goto('/pricing');
  const { email } = await signUp(page, 'crm');
  for (const p of ['/app/crm', '/app/crm/Customer/new', '/setup', '/profile']) {
    await page.goto(p);
    await page.waitForLoadState('networkidle');
  }
  expect(blocked).toEqual([]);

  // An uploaded web page keeps its own, stricter policy: it can't run scripts as Vinnora.
  const [file] = await query(
    `with r as (insert into records (org_id, object_id, name, owner_id, data)
       select u.org_id, o.id, 'X', u.id, '{}' from users u join objects o on o.org_id = u.org_id and o.api_name = 'Customer' where u.email = $1 returning *)
     insert into record_files (org_id, object_id, record_id, file_name, content_type, size, content)
     select org_id, object_id, id, 'x.html', 'text/html', 1, 'x'::bytea from r returning id`,
    [email],
  );
  const own = await page.request.get(`/api/files/${file.id}`);
  expect(own.status()).toBe(200);
  expect(own.headers()['content-security-policy']).toContain('sandbox');

  // On another site, the enquiry form opens in a frame and the sign-in page does not.
  const other = createServer((_, res) => res.setHeader('content-type', 'text/html').end(`<iframe name="form" src="${baseURL}/f/none"></iframe><iframe name="login" src="${baseURL}/login"></iframe>`));
  await new Promise<void>((ready) => other.listen(0, '127.0.0.1', ready));
  try {
    await page.goto(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
    await expect.poll(() => page.frame('form')?.url()).toBe(`${baseURL}/f/none`);
    await expect.poll(() => page.frame('login')?.url()).toContain('chrome-error');
  } finally {
    other.close();
  }
});

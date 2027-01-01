import { eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import { publicLinks } from '@/lib/db/schema';
import { submitWelcome } from '@/lib/hr/public-actions';
import { hrToken } from '@/lib/hr/common';
import { createPublicLink, openPublicLink, revokePublicLinks } from '@/lib/public-links';
import { save, stored, workspace } from './helpers';

let w: Awaited<ReturnType<typeof workspace>>;
beforeAll(async () => void (w = await workspace()));
const joiner = () => save(w.admin, 'Employee', null, { firstName: 'New', lastName: `Joiner${Math.random()}` });
const details = { pan: 'ABCDE1234F', bankAccount: '12345678', ifsc: 'HDFC0001234' };

it('works once, and not after HR edits the employee', async () => {
  const id = await joiner();
  const t = await createPublicLink(w.orgId, 'welcome', id, null);
  // A mistake does not use up the link.
  expect(await submitWelcome(t, { ...details, pan: 'bad' })).toMatchObject({ ok: false });
  const both = await Promise.all([submitWelcome(t, details), submitWelcome(t, details)]);
  expect(both.filter((r) => r.ok)).toHaveLength(1);
  await save(w.admin, 'Employee', id, { designation: 'Clerk' });
  expect(await submitWelcome(t, { ...details, ifsc: 'EVIL0000001' })).toMatchObject({ ok: false });
  expect((await stored(w.orgId, 'Employee', id)).ifsc).toBe('HDFC0001234');
});

it('stops when it expires, is revoked, or a newer one is sent', async () => {
  const id = await joiner();
  const first = await createPublicLink(w.orgId, 'welcome', id, null);
  const second = await createPublicLink(w.orgId, 'welcome', id, null);
  expect(await openPublicLink('welcome', first)).toBeNull();
  expect(await openPublicLink('welcome', second)).not.toBeNull();
  expect(await revokePublicLinks(w.orgId, 'welcome', id)).toBe(1);
  expect(await openPublicLink('welcome', second)).toBeNull();
  const third = await createPublicLink(w.orgId, 'welcome', id, null);
  await w.db.update(publicLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(publicLinks.recordId, id));
  expect(await openPublicLink('welcome', third)).toBeNull();
});

it('refuses the old kind of link and an employee with bank details', async () => {
  const id = await joiner();
  expect(await submitWelcome(hrToken('welcome', id), details)).toMatchObject({ ok: false });
  const t = await createPublicLink(w.orgId, 'welcome', id, null);
  await save(w.admin, 'Employee', id, { bankAccount: '999' });
  expect(await submitWelcome(t, details)).toMatchObject({ ok: false });
});

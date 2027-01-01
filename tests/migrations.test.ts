import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { profiles } from '@/lib/db/schema';
import { workspace } from './helpers';

it('hides the IFSC in workspaces made before it was private, and leaves HR alone', async () => {
  const w = await workspace();
  const of = (name: string) => and(eq(profiles.orgId, w.orgId), eq(profiles.name, name));
  const ifsc = async (name: string) => (await w.db.select().from(profiles).where(of(name)))[0].fieldPermissions.Employee?.ifsc;
  // As an older workspace has it.
  await w.db.update(profiles).set({ fieldPermissions: sql`${profiles.fieldPermissions} #- '{Employee,ifsc}'` });
  const hr = await ifsc('HR Manager');
  expect(await ifsc('Standard User')).toBeUndefined();
  const update = readFileSync('drizzle/0019_public_links.sql', 'utf8').split('--> statement-breakpoint').find((s) => s.includes('UPDATE "profiles"'))!;
  await w.db.execute(sql.raw(update));
  expect(await ifsc('Standard User')).toEqual({ read: false, edit: false });
  expect(await ifsc('HR Manager')).toEqual(hr);
});

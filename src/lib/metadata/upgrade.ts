/**
 * Keeps existing workspaces up to date with the standard metadata. The first time a workspace is used
 * after an upgrade (its metadataVersion is older than METADATA_VERSION), the apps, objects, fields,
 * formulas and tabs it is missing are installed (installStandardApps). Checked once per workspace per
 * server process. Server-only.
 */
import { eq, sql } from 'drizzle-orm';
import { getDb, inTransactionNow } from '@/lib/db';
import { withLock } from '@/lib/db/lock';
import { apps, orgs } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';
import { installStandardApps } from './seed';
import { METADATA_VERSION } from './standard-objects';

const g = globalThis as unknown as { __vinnoraAppsChecked?: Map<string, Promise<void>> };
const checked = (g.__vinnoraAppsChecked ??= new Map());

async function check(orgId: string) {
  const db = await getDb();
  const [org] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId));
  if (!org || (org.settings.metadataVersion ?? 0) >= METADATA_VERSION) return;
  // A workspace that has no apps at all is still being created by sign-up.
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(apps).where(eq(apps.orgId, orgId));
  if (!n) return;
  await withLock(`apps:${orgId}`, async () => {
    const tx = await getDb();
    const [now] = await tx.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId));
    if ((now?.settings.metadataVersion ?? 0) >= METADATA_VERSION) return; // Another server was first.
    await installStandardApps(tx as never, orgId, now?.settings.metadataVersion);
    // Merge into the settings as they are now, not as read above.
    await tx
      .update(orgs)
      .set({ settings: sql`${orgs.settings} || ${JSON.stringify({ metadataVersion: METADATA_VERSION })}::jsonb` })
      .where(eq(orgs.id, orgId));
  });
}

export function ensureStandardApps(orgId: string): Promise<void> {
  let p = checked.get(orgId);
  // Inside a save: part of it, and not remembered, as the save may yet be undone.
  if (!p && inTransactionNow()) return check(orgId);
  if (!p) {
    p = check(orgId).catch((e) => {
      // Never block the workspace; try again on the next request.
      checked.delete(orgId);
      reportError('upgrade', e, 'updating the standard apps');
    });
    checked.set(orgId, p);
  }
  return p;
}

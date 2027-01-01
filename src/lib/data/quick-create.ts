/** Who may create a record from a Link field. Server-only. */
import { homeAppFor } from '@/lib/app-scope';
import { canOpenApp, type CurrentUser } from '@/lib/auth/current';
import type { ObjectDef } from '@/lib/metadata/describe';
import { listApps } from '@/lib/metadata/queries';
import { subscribedApps } from '@/lib/pricing';
import { objectAccess } from './access';

/** Whoever could open the object's "New" page in one of their apps. */
export async function canCreateFromLookup(cu: NonNullable<CurrentUser>, obj: ObjectDef): Promise<boolean> {
  if (!objectAccess(cu, obj.apiName).create) return false;
  const mine = (await listApps(cu.org.id)).filter((a) => canOpenApp(cu, a.apiName));
  return Boolean(homeAppFor(mine, obj, subscribedApps(cu.org.subscription)));
}

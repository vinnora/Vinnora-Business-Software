/**
 * Who may open the subscriber console (Settings → Subscribers): administrators of Vinnora's own live
 * workspace (VINNORA_DEVELOPER_ORG_ID). Not its sandboxes, and never a subscriber. Server-only.
 */
import { redirect } from 'next/navigation';
import { hasSystemPermission, requireSetupAccess, requireUser, type CurrentUser } from '@/lib/auth/current';

type CU = NonNullable<CurrentUser>;

export const vinnoraOrgId = () => process.env.VINNORA_DEVELOPER_ORG_ID?.trim() || null;

export function isPlatformAdmin(cu: CU): boolean {
  const own = vinnoraOrgId();
  return Boolean(own) && cu.org.id === own && hasSystemPermission(cu, 'customizeApplication') && hasSystemPermission(cu, 'manageUsers');
}

/** The current user if they may open the subscriber console, otherwise a redirect to Settings home. */
export async function requirePlatformAdmin() {
  const cu = await requireSetupAccess();
  if (!isPlatformAdmin(cu)) redirect('/setup');
  return cu;
}

/** The same check for actions: throws instead of redirecting. */
export async function platformAdmin() {
  const cu = await requireUser();
  if (!isPlatformAdmin(cu)) throw new Error("Only administrators of Vinnora's own workspace can do this.");
  return cu;
}

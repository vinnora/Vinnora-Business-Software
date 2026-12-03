/** What the current user may do with an object and its records. Server-only. */
import type { CurrentUser } from '@/lib/auth/current';
import type { ObjectPermission } from '@/lib/db/schema';
import type { ObjectDef } from '@/lib/metadata/describe';

type CU = NonNullable<CurrentUser>;

export type Access = Required<ObjectPermission>;

export function objectAccess(cu: CU, objectApiName: string): Access {
  const sys = cu.profile?.systemPermissions || {};
  if (sys.modifyAllData) return { read: true, create: true, edit: true, delete: true, viewAll: true, modifyAll: true };
  const p = cu.profile?.objectPermissions?.[objectApiName] || {};
  const a: Access = {
    read: Boolean(p.read || p.edit || p.viewAll || p.modifyAll),
    create: Boolean(p.create),
    edit: Boolean(p.edit || p.modifyAll),
    delete: Boolean(p.delete || p.modifyAll),
    viewAll: Boolean(p.viewAll || p.modifyAll || sys.viewAllData),
    modifyAll: Boolean(p.modifyAll),
  };
  if (sys.viewAllData) a.read = true;
  return a;
}

/** Sharing: may this user see / change a particular record? */
export function recordAccess(cu: CU, obj: ObjectDef, rec: { ownerId: string | null }) {
  const a = objectAccess(cu, obj.apiName);
  const isOwner = rec.ownerId === cu.user.id;
  const canSee = a.read && (a.viewAll || isOwner || obj.defaultSharing !== 'private');
  const canChange = (op: 'edit' | 'delete') => a[op] && (a.modifyAll || isOwner || obj.defaultSharing === 'readwrite');
  return { read: canSee, edit: canSee && canChange('edit'), delete: canSee && canChange('delete') };
}

/** Field-level security (overrides stored on the profile). System and computed fields are never editable. */
export function fieldAccess(cu: CU, objectApiName: string, fieldApiName: string) {
  if (cu.profile?.systemPermissions?.modifyAllData) return { read: true, edit: true };
  const p = cu.profile?.fieldPermissions?.[objectApiName]?.[fieldApiName];
  const read = p?.read ?? true;
  return { read, edit: read && (p?.edit ?? true) };
}

export class AccessError extends Error {
  status = 403;
}

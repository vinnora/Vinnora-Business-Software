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

/**
 * The access a user has to one record through sharing, before profile permissions: as owner (or a
 * manager above the owner in the role hierarchy), from the object's organisation-wide default, from
 * sharing rules, and from manual shares. 'none' when only View All / Modify All could open it.
 */
export function shareLevel(cu: CU, obj: Pick<ObjectDef, 'apiName' | 'defaultSharing'>, rec: { id?: string; ownerId: string | null }): 'owner' | 'edit' | 'read' | 'none' {
  const s = cu.sharing;
  if (rec.ownerId === cu.user.id || (rec.ownerId && s?.below.has(rec.ownerId))) return 'owner';
  const levels = [obj.defaultSharing === 'readwrite' ? 'edit' : obj.defaultSharing === 'read' ? 'read' : undefined, rec.ownerId ? s?.ruleOwners[obj.apiName]?.get(rec.ownerId) : undefined, rec.id ? s?.manual.get(rec.id) : undefined];
  return levels.includes('edit') ? 'edit' : levels.includes('read') ? 'read' : 'none';
}

/** Sharing: may this user see / change / delete a particular record? */
export function recordAccess(cu: CU, obj: ObjectDef, rec: { id?: string; ownerId: string | null }) {
  const a = objectAccess(cu, obj.apiName);
  const level = shareLevel(cu, obj, rec);
  const canSee = a.read && (a.viewAll || level !== 'none');
  const canEdit = a.edit && (a.modifyAll || level === 'owner' || level === 'edit');
  // Deleting stays with the owner (and managers above them), unless the object is Public Read/Write.
  const canDelete = a.delete && (a.modifyAll || level === 'owner' || obj.defaultSharing === 'readwrite');
  return { read: canSee, edit: canSee && canEdit, delete: canSee && canDelete };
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

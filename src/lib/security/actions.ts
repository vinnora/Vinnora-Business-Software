'use server';

/**
 * Settings → Users & Security. Every action checks the caller's own permission:
 * Manage Users (users), Manage Profiles (profiles), Customise Application (roles, sharing, policy).
 * Safeguards keep at least one active administrator and stop admins locking themselves out.
 */
import bcrypt from 'bcryptjs';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { audit, changes } from '@/lib/audit/log';
import { hasSystemPermission, isDeveloper, requireUser } from '@/lib/auth/current';
import { clearLimit, limitKey } from '@/lib/auth/limits';
import { endSessions } from '@/lib/auth/session';
import { clientIp, ipAllowed, passwordProblem, validIpEntry } from '@/lib/auth/sharing';
import { removeTwoStep, tellUser } from '@/lib/auth/two-step';
import { objectAccess, recordAccess } from '@/lib/data/access';
import { getDb } from '@/lib/db';
import { objects, orgs, profiles, recordShares, records, roles, sharingRules, users, type FieldPermission, type ObjectPermission, type SecurityPolicy } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';
import { SYSTEM_PERMISSIONS } from '@/lib/metadata/seed';
import { userLimitReason } from '@/lib/plan-limits';

export type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const clean = (v: unknown, max = 120) => String(v ?? '').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN = 'Administrator';

type CU = Awaited<ReturnType<typeof requireUser>>;
async function requirePerm(...keys: string[]): Promise<CU> {
  const cu = await requireUser();
  if (!keys.some((k) => hasSystemPermission(cu, k))) throw new Error(`You need the "${SYSTEM_PERMISSIONS.find((p) => p.key === keys[0])?.label ?? keys[0]}" permission to change this.`);
  return cu;
}
/** Developer controls (profiles, roles, sharing, security policy): the permission, and being a Vinnora developer. */
async function requireDevPerm(...keys: string[]): Promise<CU> {
  const cu = await requirePerm(...keys);
  if (!isDeveloper(cu)) throw new Error('Only Vinnora developers can change this.');
  return cu;
}
/** Runs an action, turning thrown errors into a failed result. */
async function run(fn: () => Promise<Result>): Promise<Result> {
  try {
    return await fn();
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Something went wrong');
  }
}
const done = (message: string, id?: string): Result => {
  revalidatePath('/setup', 'layout');
  return { ok: true, message, id };
};

/** Active users who can still administer the workspace (Customise Application and Manage Users). */
async function adminCount(db: Awaited<ReturnType<typeof getDb>>, orgId: string, exceptUserId?: string) {
  const profs = (await db.select().from(profiles).where(eq(profiles.orgId, orgId))).filter((p) => p.systemPermissions?.customizeApplication && p.systemPermissions?.manageUsers).map((p) => p.id);
  if (!profs.length) return 0;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.isActive, true), inArray(users.profileId, profs), exceptUserId ? ne(users.id, exceptUserId) : undefined));
  return rows.length;
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

export interface UserInput {
  name: string;
  email: string;
  title?: string;
  phone?: string;
  profileId: string;
  roleId?: string | null;
  managerId?: string | null;
  isActive?: boolean;
  /** New users only. */
  password?: string;
}

export async function saveUser(id: string | null, input: UserInput): Promise<Result> {
  return run(async () => {
    const cu = await requirePerm('manageUsers');
    const db = await getDb();
    const name = clean(input.name, 80);
    const email = clean(input.email, 160).toLowerCase();
    if (name.length < 2) return fail('Enter the user’s name');
    if (!EMAIL_RE.test(email)) return fail('Enter a valid email address');
    const [prof] = await db.select().from(profiles).where(and(eq(profiles.id, String(input.profileId)), eq(profiles.orgId, cu.org.id))).limit(1);
    if (!prof) return fail('Choose a profile');
    const roleId = input.roleId || null;
    if (roleId && !(await db.select({ id: roles.id }).from(roles).where(and(eq(roles.id, roleId), eq(roles.orgId, cu.org.id)))).length) return fail('Choose a valid role');
    const managerId = input.managerId || null;
    if (managerId && (managerId === id || !(await db.select({ id: users.id }).from(users).where(and(eq(users.id, managerId), eq(users.orgId, cu.org.id)))).length)) return fail('Choose a valid manager');
    const [dup] = await db.select({ id: users.id }).from(users).where(and(eq(sql`lower(${users.email})`, email), id ? ne(users.id, id) : undefined)).limit(1);
    if (dup) return fail('Another account already uses this email');
    const isActive = input.isActive !== false;

    if (!id) {
      const problem = passwordProblem(String(input.password ?? ''), cu.org.settings?.security);
      if (problem) return fail(problem);
      const over = isActive ? await userLimitReason(cu) : null;
      if (over) return fail(over);
      const [u] = await db
        .insert(users)
        .values({ orgId: cu.org.id, name, email, title: clean(input.title, 80) || null, phone: clean(input.phone, 20) || null, profileId: prof.id, roleId, managerId, isActive, passwordHash: await bcrypt.hash(String(input.password), 12) })
        .returning({ id: users.id });
      await audit(cu, { category: 'users', action: 'user.created', summary: `Created user ${name} (${email}) with profile ${prof.name}`, href: `/setup/users/${u.id}`, details: { profile: prof.name, isActive } });
      return done(`${name} can now sign in.`, u.id);
    }

    const [existing] = await db.select().from(users).where(and(eq(users.id, id), eq(users.orgId, cu.org.id))).limit(1);
    if (!existing) return fail('User not found');
    if (id === cu.user.id && !isActive) return fail('You can’t deactivate yourself');
    if (id === cu.user.id && prof.id !== existing.profileId && !(prof.systemPermissions?.manageUsers && prof.systemPermissions?.customizeApplication)) return fail('You can’t take away your own administration rights. Ask another administrator.');
    const moved = email !== existing.email.toLowerCase();
    if (moved && id === cu.user.id) return fail('Change your own email in your profile: the new address has to be confirmed.');
    // Keep at least one active administrator.
    const wasAdmin = existing.isActive && (await adminCount(db, cu.org.id)) > (await adminCount(db, cu.org.id, id));
    const staysAdmin = isActive && prof.systemPermissions?.customizeApplication && prof.systemPermissions?.manageUsers;
    if (wasAdmin && !staysAdmin && (await adminCount(db, cu.org.id, id)) === 0) return fail('This is the last administrator. Make someone else an administrator first.');
    if (isActive && !existing.isActive) {
      const over = await userLimitReason(cu);
      if (over) return fail(over);
    }
    await db
      .update(users)
      .set({ name, email, title: clean(input.title, 80) || null, phone: clean(input.phone, 20) || null, profileId: prof.id, roleId, managerId, isActive, ...(moved ? { googleSub: null } : {}) })
      .where(eq(users.id, id));
    if (id !== cu.user.id && (!isActive || moved)) await endSessions(id);
    if (moved) await tellUser(existing, 'Your Vinnora email was changed', `${cu.user.name} changed the email you sign in to Vinnora with to ${email}, and signed you out.`);
    // Names rather than ids for the audit trail.
    const pn = new Map((await db.select({ id: profiles.id, name: profiles.name }).from(profiles).where(eq(profiles.orgId, cu.org.id))).map((r) => [r.id, r.name]));
    const rn = new Map((await db.select({ id: roles.id, name: roles.name }).from(roles).where(eq(roles.orgId, cu.org.id))).map((r) => [r.id, r.name]));
    const mIds = [existing.managerId, managerId].filter((x): x is string => Boolean(x));
    const un = new Map(mIds.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, mIds))).map((r) => [r.id, r.name]) : []);
    type U = { name: string; email: string; title: string | null; phone: string | null; profileId: string | null; roleId: string | null; managerId: string | null; isActive: boolean };
    const view = (u: U) => ({
      name: u.name,
      email: u.email,
      title: u.title,
      phone: u.phone,
      profile: u.profileId ? (pn.get(u.profileId) ?? u.profileId) : null,
      role: u.roleId ? (rn.get(u.roleId) ?? u.roleId) : null,
      manager: u.managerId ? (un.get(u.managerId) ?? u.managerId) : null,
      isActive: u.isActive,
    });
    const before = view(existing);
    const after = view({ name, email, title: clean(input.title, 80) || null, phone: clean(input.phone, 20) || null, profileId: prof.id, roleId, managerId, isActive });
    const diff = changes(before, after);
    const flipped = existing.isActive !== isActive;
    const onlyProfile = diff && Object.keys(diff).length === 1 && diff.profile;
    await audit(cu, {
      category: 'users',
      action: flipped ? (isActive ? 'user.activated' : 'user.deactivated') : 'user.updated',
      summary: flipped ? `${isActive ? 'Activated' : 'Deactivated'} user ${name} (${email})` : onlyProfile ? `Changed profile of ${name} from ${before.profile} to ${after.profile}` : `Updated user ${name} (${email})`,
      href: `/setup/users/${id}`,
      details: diff,
    });
    return done('User saved.', id);
  });
}

export async function resetUserPassword(id: string, password: string): Promise<Result> {
  return run(async () => {
    const cu = await requirePerm('manageUsers');
    const problem = passwordProblem(String(password ?? ''), cu.org.settings?.security);
    if (problem) return fail(problem);
    const db = await getDb();
    const [row] = await db.update(users).set({ passwordHash: await bcrypt.hash(password, 12) }).where(and(eq(users.id, id), eq(users.orgId, cu.org.id))).returning({ name: users.name, email: users.email });
    if (!row) return fail('User not found');
    await endSessions(id);
    await clearLimit(limitKey('account', row.email.toLowerCase()));
    await audit(cu, { category: 'users', action: 'user.password-reset', summary: `Reset the password of ${row.name} (${row.email})`, href: `/setup/users/${id}` });
    return done(`Password changed for ${row.name}. Share it with them privately.`);
  });
}

/** For someone who lost their phone and their recovery codes. They still need their password. */
export async function resetTwoStep(id: string): Promise<Result> {
  return run(async () => {
    const cu = await requirePerm('manageUsers');
    if (id === cu.user.id) return fail('Change your own two-step sign-in in your profile. If you lost your codes, ask another administrator.');
    const db = await getDb();
    const [row] = await db.select({ name: users.name, email: users.email }).from(users).where(and(eq(users.id, id), eq(users.orgId, cu.org.id))).limit(1);
    if (!row) return fail('User not found');
    if (!(await removeTwoStep(id))) return fail(`${row.name} has no authenticator app set up.`);
    await endSessions(id);
    await clearLimit(limitKey('code', id));
    await audit(cu, { category: 'users', action: 'user.two-step-reset', summary: `Reset two-step sign-in of ${row.name} (${row.email})`, href: `/setup/users/${id}` });
    await tellUser(row, 'Your two-step sign-in was reset', `${cu.user.name} removed the authenticator app from your Vinnora user and signed you out. You can set up a new one the next time you sign in.`);
    return done(`${row.name} can set up a new authenticator app the next time they sign in.`);
  });
}

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

export async function createProfile(input: { name: string; description?: string; cloneFromId?: string }): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageProfiles');
    const db = await getDb();
    const name = clean(input.name, 60);
    if (name.length < 2) return fail('Name the profile');
    if ((await db.select({ id: profiles.id }).from(profiles).where(and(eq(profiles.orgId, cu.org.id), eq(profiles.name, name)))).length) return fail('A profile with this name already exists');
    const [src] = input.cloneFromId ? await db.select().from(profiles).where(and(eq(profiles.id, input.cloneFromId), eq(profiles.orgId, cu.org.id))).limit(1) : [];
    const [p] = await db
      .insert(profiles)
      .values({
        orgId: cu.org.id,
        name,
        description: clean(input.description, 300) || null,
        objectPermissions: src?.objectPermissions ?? {},
        fieldPermissions: src?.fieldPermissions ?? {},
        systemPermissions: src?.systemPermissions ?? {},
        appAccess: src?.appAccess ?? [],
      })
      .returning({ id: profiles.id });
    await audit(cu, { category: 'security', action: 'profile.created', summary: src ? `Created profile ${name}, copied from ${src.name}` : `Created profile ${name}`, href: `/setup/profiles/${p.id}`, details: src ? { clonedFrom: src.name } : undefined });
    return done('Profile created.', p.id);
  });
}

/** Overall permissions and app access of a profile. The Administrator profile keeps full rights. */
export async function saveProfileSettings(id: string, input: { name: string; description?: string; systemPermissions: Record<string, boolean>; appAccess: string[] }): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageProfiles');
    const db = await getDb();
    const [p] = await db.select().from(profiles).where(and(eq(profiles.id, id), eq(profiles.orgId, cu.org.id))).limit(1);
    if (!p) return fail('Profile not found');
    const name = p.isSystem ? p.name : clean(input.name, 60);
    if (name.length < 2) return fail('Name the profile');
    const known = new Set(SYSTEM_PERMISSIONS.map((s) => s.key));
    let sys = Object.fromEntries(Object.entries(input.systemPermissions || {}).filter(([k, v]) => known.has(k) && v === true));
    if (p.name === ADMIN) sys = Object.fromEntries([...known].map((k) => [k, true]));
    // Don't let admins remove their own right to manage profiles.
    if (p.id === cu.profile?.id && !sys.manageProfiles) return fail('You can’t remove "Manage Profiles" from your own profile.');
    const appAccess = [...new Set((input.appAccess || []).map(String))];
    const description = clean(input.description, 300) || null;
    await db.update(profiles).set({ name, description, systemPermissions: sys, appAccess, updatedAt: new Date() }).where(eq(profiles.id, id));
    const on = (o: Record<string, boolean | undefined> | null | undefined) => Object.keys(o ?? {}).filter((k) => o?.[k]).sort();
    await audit(cu, {
      category: 'security',
      action: 'profile.updated',
      summary: `Updated profile ${name}`,
      href: `/setup/profiles/${id}`,
      details: changes({ name: p.name, description: p.description, systemPermissions: on(p.systemPermissions), appAccess: p.appAccess }, { name, description, systemPermissions: on(sys), appAccess }),
    });
    revalidatePath('/', 'layout');
    return done('Profile saved.');
  });
}

const PERM_KEYS = ['read', 'create', 'edit', 'delete', 'viewAll', 'modifyAll'] as const;
/** Keeps object permissions consistent: edit needs read, modify all needs view all and edit, and so on. */
function normalise(p: ObjectPermission): ObjectPermission {
  const o = Object.fromEntries(PERM_KEYS.map((k) => [k, Boolean(p[k])])) as Required<ObjectPermission>;
  if (o.modifyAll) Object.assign(o, { viewAll: true, edit: true, delete: true, read: true });
  if (o.viewAll || o.create || o.edit || o.delete) o.read = true;
  if (o.delete) o.edit = true;
  return o;
}

/** Object permissions of one profile, for the objects given (others unchanged). */
export async function saveObjectPermissions(profileId: string, perms: Record<string, ObjectPermission>): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageProfiles');
    const db = await getDb();
    const [p] = await db.select().from(profiles).where(and(eq(profiles.id, profileId), eq(profiles.orgId, cu.org.id))).limit(1);
    if (!p) return fail('Profile not found');
    if (p.name === ADMIN) return fail('The Administrator profile always has full access.');
    const names = new Set((await db.select({ api: objects.apiName }).from(objects).where(eq(objects.orgId, cu.org.id))).map((o) => o.api));
    const next = { ...p.objectPermissions };
    for (const [api, perm] of Object.entries(perms || {})) if (names.has(api)) next[api] = normalise(perm);
    await db.update(profiles).set({ objectPermissions: next, updatedAt: new Date() }).where(eq(profiles.id, profileId));
    await audit(cu, { category: 'security', action: 'permissions.object-saved', summary: `Changed object access of profile ${p.name}`, href: `/setup/profiles/${profileId}`, details: changes(p.objectPermissions ?? {}, next) });
    return done('Object access saved.');
  });
}

/** One object's access across several profiles (Object Manager → Access). */
export async function saveObjectAccessByProfile(objectApi: string, byProfile: Record<string, ObjectPermission>): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageProfiles');
    const db = await getDb();
    const profs = await db.select().from(profiles).where(eq(profiles.orgId, cu.org.id));
    const before: Record<string, unknown> = {};
    const after: Record<string, ObjectPermission> = {};
    for (const p of profs) {
      const perm = byProfile[p.id];
      if (!perm || p.name === ADMIN) continue;
      before[p.name] = p.objectPermissions?.[objectApi] ?? null;
      after[p.name] = normalise(perm);
      await db.update(profiles).set({ objectPermissions: { ...p.objectPermissions, [objectApi]: after[p.name] }, updatedAt: new Date() }).where(eq(profiles.id, p.id));
    }
    const label = (await describeObject(cu.org.id, objectApi))?.label ?? objectApi;
    await audit(cu, { category: 'security', action: 'permissions.object-saved', summary: `Changed access to ${label} for ${Object.keys(after).length} profiles`, href: `/setup/objects/${objectApi}/access`, details: changes(before, after) });
    return done('Access saved.');
  });
}

/**
 * Field-level security for one object. `byProfile[profileId][field] = { read, edit }`; fully open
 * fields are stored as no override.
 */
export async function saveFieldPermissions(objectApi: string, byProfile: Record<string, Record<string, FieldPermission>>): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageProfiles');
    const db = await getDb();
    const obj = await describeObject(cu.org.id, objectApi);
    if (!obj) return fail('Object not found');
    const editable = new Set(obj.fields.filter((f) => !f.isSystem && !(obj.byApi[f.apiName]?.required)).map((f) => f.apiName));
    const profs = await db.select().from(profiles).where(eq(profiles.orgId, cu.org.id));
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const p of profs) {
      const input = byProfile[p.id];
      if (!input || p.name === ADMIN) continue;
      const overrides: Record<string, FieldPermission> = {};
      for (const [field, fp] of Object.entries(input)) {
        if (!editable.has(field)) continue;
        const read = fp.read !== false;
        const edit = read && fp.edit !== false;
        if (!read || !edit) overrides[field] = { read, edit };
      }
      const all = { ...p.fieldPermissions };
      if (Object.keys(overrides).length) all[objectApi] = overrides;
      else delete all[objectApi];
      before[p.name] = p.fieldPermissions?.[objectApi] ?? null;
      after[p.name] = all[objectApi] ?? null;
      await db.update(profiles).set({ fieldPermissions: all, updatedAt: new Date() }).where(eq(profiles.id, p.id));
    }
    await audit(cu, { category: 'security', action: 'permissions.field-saved', summary: `Changed field access on ${obj.label}`, href: `/setup/objects/${objectApi}/access`, details: changes(before, after) });
    return done('Field access saved.');
  });
}

export async function deleteProfile(id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageProfiles');
    const db = await getDb();
    const [p] = await db.select().from(profiles).where(and(eq(profiles.id, id), eq(profiles.orgId, cu.org.id))).limit(1);
    if (!p) return fail('Profile not found');
    if (p.isSystem) return fail('Standard profiles can be changed but not deleted');
    if ((await db.select({ id: users.id }).from(users).where(eq(users.profileId, id)).limit(1)).length) return fail('Move its users to another profile first');
    await db.delete(profiles).where(eq(profiles.id, id));
    await audit(cu, { category: 'security', action: 'profile.deleted', summary: `Deleted profile ${p.name}`, href: null });
    return done('Profile deleted.');
  });
}

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

export async function saveRole(id: string | null, input: { name: string; description?: string; parentRoleId?: string | null }): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageUsers', 'customizeApplication');
    const db = await getDb();
    const name = clean(input.name, 60);
    if (name.length < 2) return fail('Name the role');
    const all = await db.select().from(roles).where(eq(roles.orgId, cu.org.id));
    const parent = input.parentRoleId || null;
    if (parent && !all.some((r) => r.id === parent)) return fail('Choose a valid role above');
    const roleName = (rid: string | null) => (rid ? (all.find((r) => r.id === rid)?.name ?? rid) : null);
    if (id) {
      // No loops: the role above can't be this role or one below it.
      let at = parent;
      while (at) {
        if (at === id) return fail('A role can’t report to itself or to a role below it');
        at = all.find((r) => r.id === at)?.parentRoleId ?? null;
      }
      const description = clean(input.description, 300) || null;
      await db.update(roles).set({ name, description, parentRoleId: parent }).where(and(eq(roles.id, id), eq(roles.orgId, cu.org.id)));
      const old = all.find((r) => r.id === id);
      await audit(cu, { category: 'security', action: 'role.saved', summary: `Updated role ${name}`, href: '/setup/roles', details: old ? changes({ name: old.name, description: old.description, reportsTo: roleName(old.parentRoleId) }, { name, description, reportsTo: roleName(parent) }) : undefined });
      return done('Role saved.', id);
    }
    const [r] = await db.insert(roles).values({ orgId: cu.org.id, name, description: clean(input.description, 300) || null, parentRoleId: parent }).returning({ id: roles.id });
    await audit(cu, { category: 'security', action: 'role.saved', summary: `Added role ${name}`, href: '/setup/roles', details: { reportsTo: roleName(parent) } });
    return done('Role added.', r.id);
  });
}

export async function deleteRole(id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('manageUsers', 'customizeApplication');
    const db = await getDb();
    if ((await db.select({ id: roles.id }).from(roles).where(and(eq(roles.orgId, cu.org.id), eq(roles.parentRoleId, id))).limit(1)).length) return fail('Move or delete the roles below it first');
    if ((await db.select({ id: users.id }).from(users).where(and(eq(users.orgId, cu.org.id), eq(users.roleId, id))).limit(1)).length) return fail('Move its users to another role first');
    await db.delete(sharingRules).where(and(eq(sharingRules.orgId, cu.org.id), sql`(${sharingRules.ownerRoleId} = ${id} or ${sharingRules.shareWithRoleId} = ${id})`));
    const [gone] = await db.delete(roles).where(and(eq(roles.id, id), eq(roles.orgId, cu.org.id))).returning({ name: roles.name });
    if (gone) await audit(cu, { category: 'security', action: 'role.deleted', summary: `Deleted role ${gone.name}`, href: null });
    return done('Role deleted.');
  });
}

/* ------------------------------------------------------------------ */
/* Sharing                                                             */
/* ------------------------------------------------------------------ */

const SHARING = ['private', 'read', 'readwrite'] as const;

/** Organisation-wide defaults: how open each object's records are to everyone. */
export async function saveSharingDefaults(defaults: Record<string, string>): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('customizeApplication');
    const db = await getDb();
    const objs = await db.select({ api: objects.apiName, label: objects.label, sharing: objects.defaultSharing }).from(objects).where(eq(objects.orgId, cu.org.id));
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [api, v] of Object.entries(defaults || {})) {
      if (!(SHARING as readonly string[]).includes(v)) continue;
      await db.update(objects).set({ defaultSharing: v, updatedAt: new Date() }).where(and(eq(objects.orgId, cu.org.id), eq(objects.apiName, api)));
      const o = objs.find((x) => x.api === api);
      if (o) {
        before[o.label] = o.sharing;
        after[o.label] = v;
      }
    }
    const diff = changes(before, after);
    await audit(cu, { category: 'security', action: 'sharing.defaults-saved', summary: diff ? `Changed sharing defaults for ${Object.keys(diff).join(', ')}` : 'Saved sharing defaults (no changes)', href: '/setup/sharing', details: diff });
    revalidatePath('/', 'layout');
    return done('Sharing defaults saved.');
  });
}

export async function saveSharingRule(id: string | null, input: { objectApiName: string; name: string; ownerRoleId: string; shareWithRoleId: string; access: string; isActive?: boolean }): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('customizeApplication');
    const db = await getDb();
    const name = clean(input.name, 80);
    if (name.length < 2) return fail('Name the rule');
    if (!(await describeObject(cu.org.id, input.objectApiName))) return fail('Choose an object');
    const roleIds = new Set((await db.select({ id: roles.id }).from(roles).where(eq(roles.orgId, cu.org.id))).map((r) => r.id));
    if (!roleIds.has(input.ownerRoleId) || !roleIds.has(input.shareWithRoleId)) return fail('Choose both roles');
    const values = { objectApiName: input.objectApiName, name, ownerRoleId: input.ownerRoleId, shareWithRoleId: input.shareWithRoleId, access: input.access === 'edit' ? 'edit' : 'read', isActive: input.isActive !== false };
    if (id) {
      const [old] = await db.select().from(sharingRules).where(and(eq(sharingRules.id, id), eq(sharingRules.orgId, cu.org.id))).limit(1);
      await db.update(sharingRules).set(values).where(and(eq(sharingRules.id, id), eq(sharingRules.orgId, cu.org.id)));
      if (old) await audit(cu, { category: 'security', action: 'sharing-rule.saved', summary: `Updated sharing rule ${name}`, href: '/setup/sharing', details: changes(old, values) });
      return done('Sharing rule saved.', id);
    }
    const [r] = await db.insert(sharingRules).values({ orgId: cu.org.id, ...values }).returning({ id: sharingRules.id });
    await audit(cu, { category: 'security', action: 'sharing-rule.saved', summary: `Added sharing rule ${name}`, href: '/setup/sharing', details: values });
    return done('Sharing rule added.', r.id);
  });
}

export async function deleteSharingRule(id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('customizeApplication');
    const db = await getDb();
    const [gone] = await db.delete(sharingRules).where(and(eq(sharingRules.id, id), eq(sharingRules.orgId, cu.org.id))).returning({ name: sharingRules.name, object: sharingRules.objectApiName });
    if (gone) await audit(cu, { category: 'security', action: 'sharing-rule.deleted', summary: `Deleted sharing rule ${gone.name}`, href: null, details: { object: gone.object } });
    return done('Sharing rule deleted.');
  });
}

/* ------------------------------------------------------------------ */
/* Record sharing (the Share button on a record)                       */
/* ------------------------------------------------------------------ */

/** Whether the user may share a record: its owner, a manager above the owner, or Modify All. */
async function canShare(cu: CU, objectApi: string, recordId: string) {
  const obj = await describeObject(cu.org.id, objectApi);
  if (!obj) return null;
  const db = await getDb();
  const [rec] = await db.select({ id: records.id, ownerId: records.ownerId, name: records.name }).from(records).where(and(eq(records.id, recordId), eq(records.orgId, cu.org.id), eq(records.objectId, obj.id))).limit(1);
  if (!rec) return null;
  const mine = rec.ownerId === cu.user.id || (rec.ownerId && cu.sharing?.below.has(rec.ownerId));
  return mine || objectAccess(cu, objectApi).modifyAll ? { obj, rec } : null;
}

export async function shareRecord(objectApi: string, recordId: string, userId: string, access: string): Promise<Result> {
  return run(async () => {
    const cu = await requireUser();
    const ok = await canShare(cu, objectApi, recordId);
    if (!ok) return fail('Only the owner, their managers or someone with Modify All can share this record');
    const db = await getDb();
    const [u] = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.id, userId), eq(users.orgId, cu.org.id), eq(users.isActive, true))).limit(1);
    if (!u) return fail('Choose a user');
    if (u.id === ok.rec.ownerId) return fail(`${u.name} already owns this record`);
    const level = access === 'edit' ? 'edit' : 'read';
    await db
      .insert(recordShares)
      .values({ orgId: cu.org.id, recordId, userId: u.id, access: level, sharedById: cu.user.id })
      .onConflictDoUpdate({ target: [recordShares.recordId, recordShares.userId], set: { access: level, sharedById: cu.user.id } });
    await audit(cu, { category: 'security', action: 'record.shared', summary: `Shared ${ok.obj.label} ${ok.rec.name || recordId} with ${u.name} (${level === 'edit' ? 'read and edit' : 'read only'})`, href: null, details: { object: objectApi, recordId, userId: u.id, access: level } });
    revalidatePath(`/app`, 'layout');
    return { ok: true, message: `Shared with ${u.name}.` };
  });
}

export async function unshareRecord(objectApi: string, recordId: string, shareId: string): Promise<Result> {
  return run(async () => {
    const cu = await requireUser();
    const ok = await canShare(cu, objectApi, recordId);
    if (!ok) return fail('You can’t change who this record is shared with');
    const db = await getDb();
    const [gone] = await db.delete(recordShares).where(and(eq(recordShares.id, shareId), eq(recordShares.recordId, recordId), eq(recordShares.orgId, cu.org.id))).returning({ userId: recordShares.userId });
    if (gone) {
      const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, gone.userId)).limit(1);
      await audit(cu, { category: 'security', action: 'record.unshared', summary: `Stopped sharing ${ok.obj.label} ${ok.rec.name || recordId} with ${u?.name ?? 'a user'}`, href: null, details: { object: objectApi, recordId, userId: gone.userId } });
    }
    revalidatePath(`/app`, 'layout');
    return { ok: true, message: 'Sharing removed.' };
  });
}

/** Who a record is shared with and why, for the Share dialog. */
export async function recordSharing(objectApi: string, recordId: string) {
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, objectApi);
  if (!obj) return null;
  const db = await getDb();
  const [rec] = await db.select({ id: records.id, ownerId: records.ownerId }).from(records).where(and(eq(records.id, recordId), eq(records.orgId, cu.org.id))).limit(1);
  if (!rec || !recordAccess(cu, obj, rec).read) return null;
  const shares = await db
    .select({ id: recordShares.id, userId: recordShares.userId, access: recordShares.access, name: users.name })
    .from(recordShares)
    .innerJoin(users, eq(users.id, recordShares.userId))
    .where(eq(recordShares.recordId, recordId));
  const people = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true)));
  return {
    canManage: Boolean(await canShare(cu, objectApi, recordId)),
    defaultSharing: obj.defaultSharing,
    ownerId: rec.ownerId,
    shares,
    people: people.filter((p) => p.id !== rec.ownerId),
  };
}

/* ------------------------------------------------------------------ */
/* Workspace security policy                                           */
/* ------------------------------------------------------------------ */

export async function saveSecurityPolicy(input: SecurityPolicy): Promise<Result> {
  return run(async () => {
    const cu = await requireDevPerm('customizeApplication');
    const min = Math.round(Number(input.passwordMinLength) || 8);
    if (min < 8 || min > 64) return fail('Minimum password length must be between 8 and 64');
    const hours = Math.round(Number(input.sessionHours) || 168);
    if (hours < 1 || hours > 720) return fail('Session length must be between 1 and 720 hours');
    const ips = [...new Set((input.allowedIps || []).map((x) => String(x).trim()).filter(Boolean))];
    const bad = ips.find((x) => !validIpEntry(x));
    if (bad) return fail(`"${bad}" is not an IP address or range (e.g. 203.0.113.7 or 203.0.113.0/24)`);
    const ip = clientIp(await headers());
    if (ips.length && !ipAllowed(ip, ips)) return fail(`Your own address (${ip}) is not in the list; saving would sign you out. Add it first.`);
    const policy: SecurityPolicy = { passwordMinLength: min, passwordNeedsMix: Boolean(input.passwordNeedsMix), sessionHours: hours, allowedIps: ips, hierarchyAccess: input.hierarchyAccess !== false };
    const db = await getDb();
    const [org] = await db.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, cu.org.id)).limit(1);
    await db.update(orgs).set({ settings: { ...(org?.settings ?? {}), security: policy } }).where(eq(orgs.id, cu.org.id));
    await audit(cu, { category: 'security', action: 'policy.saved', summary: 'Changed the workspace security policy', href: '/setup/security', details: changes({ ...(org?.settings?.security ?? {}) }, { ...policy }) });
    return done('Security settings saved.');
  });
}

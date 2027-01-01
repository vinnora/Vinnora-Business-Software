'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { ChevronRight, Lock, Plus, Search, Trash2 } from 'lucide-react';
import type { FieldPermission, ObjectPermission, SecurityPolicy } from '@/lib/db/schema';
import {
  createProfile,
  deleteProfile,
  deleteRole,
  deleteSharingRule,
  resetTwoStep,
  resetUserPassword,
  saveFieldPermissions,
  saveObjectAccessByProfile,
  saveObjectPermissions,
  saveProfileSettings,
  saveRole,
  saveSecurityPolicy,
  saveSharingDefaults,
  saveSharingRule,
  saveUser,
  type Result,
} from '@/lib/security/actions';

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<Result>, after?: (r: Extract<Result, { ok: true }>) => void) =>
    start(async () => {
      const r = await fn();
      setStatus(r.ok ? { ok: true, text: r.message || 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) {
        after?.(r);
        router.refresh();
      }
    });
  return { pending, status, run, clear: () => setStatus(null) };
}

function Status({ status }: { status: { ok: boolean; text: string } | null }) {
  if (!status) return null;
  return (
    <span role={status.ok ? 'status' : 'alert'} className={`text-sm ${status.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {status.text}
    </span>
  );
}

function ReadOnlyNote({ canEdit, perm }: { canEdit: boolean; perm: string }) {
  if (canEdit) return null;
  return (
    <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <Lock className="h-4 w-4" /> You can view this page. Changing it needs the &quot;{perm}&quot; permission.
    </p>
  );
}

const Check = ({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) => (
  <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)] disabled:opacity-40" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
);

/* ------------------------------------------------------------------ */
/* Security policy (overall)                                           */
/* ------------------------------------------------------------------ */

export function SecurityPolicyForm({ initial, canEdit, currentIp }: { initial: SecurityPolicy; canEdit: boolean; currentIp: string | null }) {
  const [p, setP] = useState({
    passwordMinLength: initial.passwordMinLength ?? 8,
    passwordNeedsMix: Boolean(initial.passwordNeedsMix),
    sessionHours: initial.sessionHours ?? 168,
    allowedIps: (initial.allowedIps || []).join('\n'),
    hierarchyAccess: initial.hierarchyAccess !== false,
  });
  const s = useSave();
  const set = (patch: Partial<typeof p>) => (s.clear(), setP({ ...p, ...patch }));
  return (
    <div className="space-y-4">
      <ReadOnlyNote canEdit={canEdit} perm="Customise Application" />
      <fieldset disabled={!canEdit} className="space-y-4">
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Passwords</h2>
          <label className="block max-w-xs">
            <span className="mb-1 block text-sm font-medium">Minimum length</span>
            <input type="number" min={8} max={64} className="field-input" value={p.passwordMinLength} onChange={(e) => set({ passwordMinLength: Number(e.target.value) })} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Check checked={p.passwordNeedsMix} onChange={(v) => set({ passwordNeedsMix: v })} label="Require letters and numbers" /> Must contain both letters and numbers
          </label>
          <p className="text-xs text-muted">Applies to new users, password resets and password changes. Existing passwords keep working.</p>
        </section>
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Sessions</h2>
          <label className="block max-w-xs">
            <span className="mb-1 block text-sm font-medium">Sign users out after (hours)</span>
            <input type="number" min={1} max={720} className="field-input" value={p.sessionHours} onChange={(e) => set({ sessionHours: Number(e.target.value) })} />
            <span className="mt-1 block text-xs text-muted">168 hours = 7 days. Users sign in again after this.</span>
          </label>
        </section>
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Allowed sign-in addresses</h2>
          <p className="text-sm text-muted">Leave empty to allow sign-in from anywhere. One IP address or range per line, e.g. 203.0.113.7 or 203.0.113.0/24.</p>
          <textarea rows={4} className="field-input font-mono" value={p.allowedIps} onChange={(e) => set({ allowedIps: e.target.value })} placeholder="203.0.113.0/24" />
          {currentIp && <p className="text-xs text-muted">Your address now: <span className="font-mono">{currentIp}</span></p>}
        </section>
        <section className="card space-y-2 p-5">
          <h2 className="font-semibold">Role hierarchy</h2>
          <label className="flex items-center gap-2 text-sm">
            <Check checked={p.hierarchyAccess} onChange={(v) => set({ hierarchyAccess: v })} label="Managers reach records below them" /> Managers see and edit the records owned by the roles below them
          </label>
        </section>
      </fieldset>
      {canEdit && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={s.pending} onClick={() => s.run(() => saveSecurityPolicy({ ...p, allowedIps: p.allowedIps.split(/[\n,]+/) }))}>
            {s.pending ? 'Saving…' : 'Save'}
          </button>
          <Status status={s.status} />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Users                                                               */
/* ------------------------------------------------------------------ */

export interface UserRow {
  id: string;
  name: string;
  email: string;
  title: string | null;
  phone: string | null;
  profileId: string | null;
  roleId: string | null;
  managerId: string | null;
  isActive: boolean;
}
type Opt = { id: string; name: string };

export function UserForm({ user, profiles, roles, people, canEdit }: { user: UserRow | null; profiles: Opt[]; roles: Opt[]; people: Opt[]; canEdit: boolean }) {
  const router = useRouter();
  const [u, setU] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    title: user?.title ?? '',
    phone: user?.phone ?? '',
    profileId: user?.profileId ?? profiles.find((p) => p.name === 'Standard User')?.id ?? profiles[0]?.id ?? '',
    roleId: user?.roleId ?? '',
    managerId: user?.managerId ?? '',
    isActive: user?.isActive ?? true,
    password: '',
  });
  const s = useSave();
  const set = (patch: Partial<typeof u>) => (s.clear(), setU({ ...u, ...patch }));
  const field = (label: string, el: React.ReactNode, hint?: string) => (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {el}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
  return (
    <div className="space-y-4">
      <ReadOnlyNote canEdit={canEdit} perm="Manage Users" />
      <fieldset disabled={!canEdit} className="card grid gap-4 p-5 md:grid-cols-2">
        {field('Name', <input className="field-input" value={u.name} onChange={(e) => set({ name: e.target.value })} />)}
        {field('Email (sign-in)', <input type="email" className="field-input" value={u.email} onChange={(e) => set({ email: e.target.value })} />)}
        {field('Title', <input className="field-input" value={u.title} onChange={(e) => set({ title: e.target.value })} />)}
        {field('Mobile', <input className="field-input" value={u.phone} onChange={(e) => set({ phone: e.target.value })} />)}
        {field(
          'Profile',
          <select className="field-input" value={u.profileId} onChange={(e) => set({ profileId: e.target.value })}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>,
          'What the user may do: apps, objects, fields and overall permissions.',
        )}
        {field(
          'Role',
          <select className="field-input" value={u.roleId} onChange={(e) => set({ roleId: e.target.value })}>
            <option value="">— No role —</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>,
          'Whose records the user reaches: their own, and those of the roles below theirs.',
        )}
        {field(
          'Manager',
          <select className="field-input" value={u.managerId} onChange={(e) => set({ managerId: e.target.value })}>
            <option value="">— None —</option>
            {people
              .filter((p) => p.id !== user?.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>,
        )}
        {!user && field('Password', <input type="password" autoComplete="new-password" className="field-input" value={u.password} onChange={(e) => set({ password: e.target.value })} />, 'Share it with the user privately; they can change it under Profile → Sign-in & Security.')}
        {user && (
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <Check checked={u.isActive} onChange={(v) => set({ isActive: v })} label="Active" /> Active (can sign in)
          </label>
        )}
      </fieldset>
      {canEdit && (
        <div className="flex items-center gap-3">
          <button
            className="btn-primary"
            disabled={s.pending}
            onClick={() => s.run(() => saveUser(user?.id ?? null, { ...u, roleId: u.roleId || null, managerId: u.managerId || null }), (r) => !user && r.id && router.push(`/setup/users/${r.id}`))}
          >
            {s.pending ? 'Saving…' : user ? 'Save user' : 'Add user'}
          </button>
          <Status status={s.status} />
        </div>
      )}
    </div>
  );
}

export function ResetPasswordForm({ userId, canEdit }: { userId: string; canEdit: boolean }) {
  const [pw, setPw] = useState('');
  const s = useSave();
  if (!canEdit) return null;
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Reset password</h2>
      <div className="flex flex-wrap items-center gap-2">
        <input type="password" autoComplete="new-password" className="field-input max-w-xs" value={pw} onChange={(e) => (s.clear(), setPw(e.target.value))} placeholder="New password" aria-label="New password" />
        <button className="btn-secondary" disabled={s.pending || !pw} onClick={() => s.run(() => resetUserPassword(userId, pw), () => setPw(''))}>
          Set password
        </button>
        <Status status={s.status} />
      </div>
    </section>
  );
}

export function ResetTwoStepForm({ userId, on, canEdit }: { userId: string; on: boolean; canEdit: boolean }) {
  const s = useSave();
  if (!canEdit) return null;
  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Two-step sign-in</h2>
      <p className="text-sm text-muted">
        {on ? 'On. If they lost their phone and recovery codes, reset it: they are signed out and can set up a new authenticator app. Check first that it is really them asking.' : 'Not set up. Administrators set it up the next time they sign in; others can turn it on in their profile.'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {on && (
          <button className="btn-secondary" disabled={s.pending} onClick={() => window.confirm('Remove their authenticator app and sign them out?') && s.run(() => resetTwoStep(userId))}>
            Reset two-step sign-in
          </button>
        )}
        <Status status={s.status} />
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

export function NewProfileForm({ profiles }: { profiles: Opt[] }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [from, setFrom] = useState(profiles.find((p) => p.name === 'Standard User')?.id ?? '');
  const s = useSave();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input className="field-input w-56" value={name} onChange={(e) => (s.clear(), setName(e.target.value))} placeholder="New profile name" aria-label="New profile name" />
      <select className="field-input w-56" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Copy from">
        <option value="">Start empty</option>
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            Copy of {p.name}
          </option>
        ))}
      </select>
      <button className="btn-primary" disabled={s.pending || !name.trim()} onClick={() => s.run(() => createProfile({ name, cloneFromId: from || undefined }), (r) => r.id && router.push(`/setup/profiles/${r.id}`))}>
        <Plus className="h-4 w-4" /> New Profile
      </button>
      <Status status={s.status} />
    </div>
  );
}

export function ProfileSettingsForm({
  profile,
  permissions,
  apps,
  locked,
  canEdit,
}: {
  profile: { id: string; name: string; description: string | null; isSystem: boolean; systemPermissions: Record<string, boolean>; appAccess: string[] };
  permissions: { key: string; label: string; description: string }[];
  apps: { apiName: string; label: string }[];
  locked: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(profile.name);
  const [description, setDescription] = useState(profile.description ?? '');
  const [sys, setSys] = useState<Record<string, boolean>>(profile.systemPermissions || {});
  const [appAccess, setApps] = useState<string[]>(profile.appAccess || []);
  const s = useSave();
  const del = useSave();
  return (
    <div className="space-y-4">
      <ReadOnlyNote canEdit={canEdit} perm="Manage Profiles & Permission Sets" />
      <fieldset disabled={!canEdit} className="space-y-4">
        <section className="card grid gap-4 p-5 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Name</span>
            <input className="field-input" value={name} disabled={profile.isSystem} onChange={(e) => (s.clear(), setName(e.target.value))} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Description</span>
            <input className="field-input" value={description} onChange={(e) => (s.clear(), setDescription(e.target.value))} />
          </label>
        </section>
        <section className="card">
          <div className="border-b border-line px-5 py-3">
            <h2 className="font-semibold">Apps</h2>
            <p className="text-xs text-muted">The apps users with this profile can open.</p>
          </div>
          <div className="flex flex-wrap gap-4 px-5 py-3">
            {apps.map((a) => (
              <label key={a.apiName} className="flex items-center gap-2 text-sm">
                <Check checked={appAccess.includes(a.apiName)} onChange={(v) => (s.clear(), setApps(v ? [...appAccess, a.apiName] : appAccess.filter((x) => x !== a.apiName)))} label={a.label} />
                {a.label}
              </label>
            ))}
          </div>
        </section>
        <section className="card">
          <div className="border-b border-line px-5 py-3">
            <h2 className="font-semibold">Overall permissions</h2>
            <p className="text-xs text-muted">{locked ? 'The Administrator profile always has every permission.' : 'Workspace-wide rights, beyond any one object.'}</p>
          </div>
          <ul className="divide-y divide-line">
            {permissions.map((p) => (
              <li key={p.key} className="flex items-start gap-3 px-5 py-2.5">
                <span className="pt-0.5">
                  <Check checked={locked || Boolean(sys[p.key])} disabled={locked} onChange={(v) => (s.clear(), setSys({ ...sys, [p.key]: v }))} label={p.label} />
                </span>
                <span>
                  <span className="block text-sm font-medium">{p.label}</span>
                  <span className="block text-xs text-muted">{p.description}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </fieldset>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={s.pending} onClick={() => s.run(() => saveProfileSettings(profile.id, { name, description, systemPermissions: sys, appAccess }))}>
            {s.pending ? 'Saving…' : 'Save'}
          </button>
          <Status status={s.status} />
          {!profile.isSystem && (
            <button className="btn-secondary ml-auto !text-red-600" disabled={del.pending} onClick={() => confirm(`Delete the ${profile.name} profile?`) && del.run(() => deleteProfile(profile.id), () => router.push('/setup/profiles'))}>
              <Trash2 className="h-4 w-4" /> Delete profile
            </button>
          )}
          <Status status={del.status} />
        </div>
      )}
    </div>
  );
}

const PERMS: { key: keyof ObjectPermission; label: string; hint: string }[] = [
  { key: 'read', label: 'Read', hint: 'See records they can reach through sharing' },
  { key: 'create', label: 'Create', hint: 'Add new records' },
  { key: 'edit', label: 'Edit', hint: 'Change records they can reach' },
  { key: 'delete', label: 'Delete', hint: 'Delete records they own or manage' },
  { key: 'viewAll', label: 'View All', hint: 'See every record, ignoring sharing' },
  { key: 'modifyAll', label: 'Modify All', hint: 'Change and delete every record, ignoring sharing' },
];

/** Ticking a permission ticks what it needs; unticking one unticks what needs it. */
function togglePerm(p: ObjectPermission, key: keyof ObjectPermission, v: boolean): ObjectPermission {
  const n = { ...p, [key]: v };
  if (v) {
    if (key === 'modifyAll') Object.assign(n, { read: true, edit: true, delete: true, viewAll: true });
    if (key !== 'read') n.read = true;
    if (key === 'delete') n.edit = true;
  } else {
    if (key === 'read') Object.assign(n, { create: false, edit: false, delete: false, viewAll: false, modifyAll: false });
    if (key === 'edit') Object.assign(n, { delete: false, modifyAll: false });
    if (key === 'viewAll' || key === 'delete') n.modifyAll = false;
  }
  return n;
}

function PermHeader({ first }: { first: string }) {
  return (
    <thead className="sticky top-0 z-10 border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
      <tr>
        <th className="px-4 py-2.5">{first}</th>
        {PERMS.map((p) => (
          <th key={p.key} className="px-2 py-2.5 text-center" title={p.hint}>
            {p.label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** One profile's access to every object (Profiles → Object access). */
export function ObjectPermissionGrid({ profileId, rows, locked, canEdit }: { profileId: string; rows: { api: string; label: string; apps: string; perm: ObjectPermission }[]; locked: boolean; canEdit: boolean }) {
  const [perms, setPerms] = useState<Record<string, ObjectPermission>>(() => Object.fromEntries(rows.map((r) => [r.api, r.perm])));
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const s = useSave();
  const shown = rows.filter((r) => !q || `${r.label} ${r.api} ${r.apps}`.toLowerCase().includes(q.toLowerCase()));
  const off = locked || !canEdit;
  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-semibold">Object access</h2>
          <p className="text-xs text-muted">{locked ? 'The Administrator profile always has full access.' : 'What users with this profile may do with each object’s records.'}</p>
        </div>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input className="field-input !w-56 !py-1.5 pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an object or app" aria-label="Find an object" />
        </div>
        {!off && (
          <>
            <button
              className="btn-primary"
              disabled={s.pending || !changed.size}
              onClick={() => s.run(() => saveObjectPermissions(profileId, Object.fromEntries([...changed].map((k) => [k, perms[k]]))), () => setChanged(new Set()))}
            >
              {s.pending ? 'Saving…' : changed.size ? `Save ${changed.size} change${changed.size > 1 ? 's' : ''}` : 'Saved'}
            </button>
            <Status status={s.status} />
          </>
        )}
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full text-sm">
          <PermHeader first="Object" />
          <tbody>
            {shown.map((r) => (
              <tr key={r.api} className={`border-b border-line last:border-0 ${changed.has(r.api) ? 'bg-amber-50' : ''}`}>
                <td className="px-4 py-1.5">
                  <span className="font-medium">{r.label}</span>
                  <span className="ml-2 text-xs text-muted">{r.apps}</span>
                </td>
                {PERMS.map((p) => (
                  <td key={p.key} className="px-2 py-1.5 text-center">
                    <Check
                      checked={locked || Boolean(perms[r.api]?.[p.key])}
                      disabled={off}
                      label={`${p.label} ${r.label}`}
                      onChange={(v) => {
                        s.clear();
                        setPerms({ ...perms, [r.api]: togglePerm(perms[r.api] || {}, p.key, v) });
                        setChanged(new Set(changed).add(r.api));
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** One object's access for every profile (Object Manager → Access). */
export function ObjectAccessByProfile({ objectApi, rows, canEdit }: { objectApi: string; rows: { id: string; name: string; locked: boolean; perm: ObjectPermission }[]; canEdit: boolean }) {
  const [perms, setPerms] = useState<Record<string, ObjectPermission>>(() => Object.fromEntries(rows.map((r) => [r.id, r.perm])));
  const [dirty, setDirty] = useState(false);
  const s = useSave();
  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-semibold">Who can work with these records</h2>
          <p className="text-xs text-muted">Object permissions by profile. Sharing (below) decides which records they reach.</p>
        </div>
        {canEdit && (
          <div className="ml-auto flex items-center gap-3">
            <Status status={s.status} />
            <button className="btn-primary" disabled={s.pending || !dirty} onClick={() => s.run(() => saveObjectAccessByProfile(objectApi, perms), () => setDirty(false))}>
              {s.pending ? 'Saving…' : 'Save'}
            </button>
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <PermHeader first="Profile" />
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-4 py-1.5 font-medium">
                  {r.name}
                  {r.locked && <Lock className="ml-1 inline h-3 w-3 text-gray-400" aria-label="Always full access" />}
                </td>
                {PERMS.map((p) => (
                  <td key={p.key} className="px-2 py-1.5 text-center">
                    <Check
                      checked={r.locked || Boolean(perms[r.id]?.[p.key])}
                      disabled={r.locked || !canEdit}
                      label={`${p.label} for ${r.name}`}
                      onChange={(v) => (s.clear(), setDirty(true), setPerms({ ...perms, [r.id]: togglePerm(perms[r.id] || {}, p.key, v) }))}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Field-level security of one object: rows are fields, columns are profiles, each with Read and Edit.
 * Required fields are always visible and editable (saving a record needs them).
 */
export function FieldPermissionGrid({
  objectApi,
  profiles,
  fields,
  initial,
  canEdit,
}: {
  objectApi: string;
  profiles: { id: string; name: string; locked: boolean }[];
  fields: { api: string; label: string; locked: boolean; note?: string }[];
  initial: Record<string, Record<string, FieldPermission>>;
  canEdit: boolean;
}) {
  const [fp, setFp] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [q, setQ] = useState('');
  const s = useSave();
  const get = (pid: string, f: string): FieldPermission => fp[pid]?.[f] ?? { read: true, edit: true };
  const set = (pid: string, f: string, v: FieldPermission) => {
    s.clear();
    setDirty(true);
    setFp({ ...fp, [pid]: { ...(fp[pid] || {}), [f]: v } });
  };
  const shown = fields.filter((f) => !q || f.label.toLowerCase().includes(q.toLowerCase()));
  const editable = profiles.filter((p) => !p.locked);
  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-semibold">Field access</h2>
          <p className="text-xs text-muted">Untick Read to hide a field from a profile; untick Edit to make it read only. Required and system fields stay open.</p>
        </div>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input className="field-input !w-48 !py-1.5 pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a field" aria-label="Find a field" />
        </div>
        {canEdit && (
          <>
            <Status status={s.status} />
            <button className="btn-primary" disabled={s.pending || !dirty} onClick={() => s.run(() => saveFieldPermissions(objectApi, Object.fromEntries(editable.map((p) => [p.id, fp[p.id] || {}]))), () => setDirty(false))}>
              {s.pending ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      </div>
      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 border-b border-line bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="px-4 py-2 text-left uppercase tracking-wide">Field</th>
              {profiles.map((p) => (
                <th key={p.id} className="border-l border-line px-2 py-2 text-center font-medium normal-case">
                  {p.name}
                  <div className="flex justify-center gap-3 text-[10px] uppercase tracking-wide">
                    <span>Read</span>
                    <span>Edit</span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((f) => (
              <tr key={f.api} className="border-b border-line last:border-0">
                <td className="px-4 py-1.5">
                  <span className="font-medium">{f.label}</span>
                  {f.note && <span className="ml-2 text-xs text-muted">{f.note}</span>}
                </td>
                {profiles.map((p) => {
                  const v = get(p.id, f.api);
                  const off = !canEdit || p.locked || f.locked;
                  return (
                    <td key={p.id} className="border-l border-line px-2 py-1.5">
                      <div className="flex justify-center gap-5">
                        <Check checked={p.locked || f.locked || v.read} disabled={off} label={`Read ${f.label} for ${p.name}`} onChange={(r) => set(p.id, f.api, { read: r, edit: r && v.edit })} />
                        <Check checked={p.locked || f.locked || (v.read && v.edit)} disabled={off} label={`Edit ${f.label} for ${p.name}`} onChange={(e) => set(p.id, f.api, { read: v.read || e, edit: e })} />
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

export function RoleManager({ roles, members, canEdit }: { roles: { id: string; name: string; description: string | null; parentRoleId: string | null }[]; members: Record<string, string[]>; canEdit: boolean }) {
  const [editing, setEditing] = useState<{ id: string | null; name: string; description: string; parentRoleId: string } | null>(null);
  const s = useSave();
  const children = (pid: string | null) => roles.filter((r) => (r.parentRoleId ?? null) === pid || (pid === null && r.parentRoleId && !roles.some((x) => x.id === r.parentRoleId))).sort((a, b) => a.name.localeCompare(b.name));
  const tree = (pid: string | null, depth: number): React.ReactNode =>
    children(pid).map((r) => (
      <div key={r.id}>
        <div className="group flex items-center gap-2 border-b border-line py-2 pr-4" style={{ paddingLeft: `${1 + depth * 1.5}rem` }}>
          {depth > 0 && <ChevronRight className="h-3.5 w-3.5 text-gray-400" aria-hidden />}
          <span className="font-medium">{r.name}</span>
          <span className="text-xs text-muted">{(members[r.id] || []).join(', ') || 'No users'}</span>
          {canEdit && (
            <span className="ml-auto flex gap-1 opacity-60 group-hover:opacity-100">
              <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => (s.clear(), setEditing({ id: null, name: '', description: '', parentRoleId: r.id }))}>
                <Plus className="h-3.5 w-3.5" /> Add below
              </button>
              <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => (s.clear(), setEditing({ id: r.id, name: r.name, description: r.description ?? '', parentRoleId: r.parentRoleId ?? '' }))}>
                Edit
              </button>
              <button className="btn-ghost !px-2 !py-1 text-xs !text-red-600" onClick={() => confirm(`Delete the ${r.name} role?`) && s.run(() => deleteRole(r.id))} aria-label={`Delete ${r.name}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </span>
          )}
        </div>
        {tree(r.id, depth + 1)}
      </div>
    ));
  return (
    <div className="space-y-4">
      <ReadOnlyNote canEdit={canEdit} perm="Manage Users" />
      <section className="card">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="font-semibold">Role hierarchy</h2>
            <p className="text-xs text-muted">Users see the records owned by the roles below theirs. Peers in the same role don’t see each other’s private records.</p>
          </div>
          {canEdit && (
            <button className="btn-secondary ml-auto" onClick={() => (s.clear(), setEditing({ id: null, name: '', description: '', parentRoleId: '' }))}>
              <Plus className="h-4 w-4" /> Add top role
            </button>
          )}
        </div>
        {roles.length ? tree(null, 0) : <p className="px-4 py-6 text-center text-sm text-muted">No roles yet. Start with the top of your organisation, e.g. Managing Director.</p>}
        <div className="px-4 py-2">
          <Status status={s.status} />
        </div>
      </section>
      {editing && (
        <section className="card grid gap-3 p-5 md:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Role name</span>
            <input className="field-input" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. Regional Sales Manager" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Reports to</span>
            <select className="field-input" value={editing.parentRoleId} onChange={(e) => setEditing({ ...editing, parentRoleId: e.target.value })}>
              <option value="">— Top of the hierarchy —</option>
              {roles
                .filter((r) => r.id !== editing.id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Description</span>
            <input className="field-input" value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
          </label>
          <div className="flex items-center gap-2 md:col-span-3">
            <button className="btn-primary" disabled={s.pending} onClick={() => s.run(() => saveRole(editing.id, { ...editing, parentRoleId: editing.parentRoleId || null }), () => setEditing(null))}>
              {editing.id ? 'Save role' : 'Add role'}
            </button>
            <button className="btn-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sharing                                                             */
/* ------------------------------------------------------------------ */

export const SHARING_LABELS: Record<string, { label: string; hint: string }> = {
  private: { label: 'Private', hint: 'Only the owner, the roles above them and people it is shared with' },
  read: { label: 'Public Read Only', hint: 'Everyone with Read can see; only the owner and above can change' },
  readwrite: { label: 'Public Read/Write', hint: 'Everyone with Edit can see and change' },
};

export function SharingDefaultsForm({ rows, canEdit }: { rows: { api: string; label: string; apps: string; value: string }[]; canEdit: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.api, r.value])));
  const [q, setQ] = useState('');
  const s = useSave();
  const changed = rows.filter((r) => vals[r.api] !== r.value);
  const shown = rows.filter((r) => !q || `${r.label} ${r.api} ${r.apps}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-semibold">Organisation-wide defaults</h2>
          <p className="text-xs text-muted">The baseline: how open each object’s records are. Roles, sharing rules and manual shares only open access further.</p>
        </div>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input className="field-input !w-56 !py-1.5 pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an object or app" aria-label="Find an object" />
        </div>
        {canEdit && (
          <>
            <Status status={s.status} />
            <button className="btn-primary" disabled={s.pending || !changed.length} onClick={() => s.run(() => saveSharingDefaults(Object.fromEntries(changed.map((r) => [r.api, vals[r.api]]))))}>
              {s.pending ? 'Saving…' : changed.length ? `Save ${changed.length} change${changed.length > 1 ? 's' : ''}` : 'Saved'}
            </button>
          </>
        )}
      </div>
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-full text-sm">
          <tbody>
            {shown.map((r) => (
              <tr key={r.api} className={`border-b border-line last:border-0 ${vals[r.api] !== r.value ? 'bg-amber-50' : ''}`}>
                <td className="px-4 py-1.5">
                  <span className="font-medium">{r.label}</span>
                  <span className="ml-2 text-xs text-muted">{r.apps}</span>
                </td>
                <td className="w-64 px-4 py-1.5">
                  <select className="field-input !py-1" value={vals[r.api]} disabled={!canEdit} onChange={(e) => (s.clear(), setVals({ ...vals, [r.api]: e.target.value }))} aria-label={`Default sharing for ${r.label}`} title={SHARING_LABELS[vals[r.api]]?.hint}>
                    {Object.entries(SHARING_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export interface SharingRuleRow {
  id: string;
  objectApiName: string;
  name: string;
  ownerRoleId: string;
  shareWithRoleId: string;
  access: string;
  isActive: boolean;
}

export function SharingRulesManager({ rules, objects, roles, canEdit, fixedObject }: { rules: SharingRuleRow[]; objects: { api: string; label: string }[]; roles: Opt[]; canEdit: boolean; fixedObject?: string }) {
  const blank = { id: null as string | null, objectApiName: fixedObject ?? objects[0]?.api ?? '', name: '', ownerRoleId: roles[0]?.id ?? '', shareWithRoleId: roles[1]?.id ?? roles[0]?.id ?? '', access: 'read', isActive: true };
  const [editing, setEditing] = useState<typeof blank | null>(null);
  const s = useSave();
  const roleName = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles]);
  const objName = useMemo(() => new Map(objects.map((o) => [o.api, o.label])), [objects]);
  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div>
          <h2 className="font-semibold">Sharing rules</h2>
          <p className="text-xs text-muted">Open up records owned by one role (and the roles below it) to another role (and the roles below it).</p>
        </div>
        {canEdit && roles.length > 0 && (
          <button className="btn-secondary ml-auto" onClick={() => (s.clear(), setEditing(blank))}>
            <Plus className="h-4 w-4" /> New rule
          </button>
        )}
      </div>
      {roles.length === 0 && <p className="px-4 py-4 text-sm text-muted">Sharing rules work between roles. Set up roles first (Settings → Roles).</p>}
      {rules.length > 0 && (
        <ul className="divide-y divide-line">
          {rules.map((r) => (
            <li key={r.id} className={`flex flex-wrap items-center gap-2 px-4 py-2 text-sm ${r.isActive ? '' : 'opacity-60'}`}>
              <span className="font-medium">{r.name}</span>
              <span className="text-muted">
                {!fixedObject && `${objName.get(r.objectApiName) ?? r.objectApiName}: `}owned by {roleName.get(r.ownerRoleId) ?? '?'} → {roleName.get(r.shareWithRoleId) ?? '?'} ({r.access === 'edit' ? 'Read/Write' : 'Read Only'})
                {!r.isActive && ' · inactive'}
              </span>
              {canEdit && (
                <span className="ml-auto flex gap-1">
                  <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => (s.clear(), setEditing({ ...r }))}>
                    Edit
                  </button>
                  <button className="btn-ghost !px-2 !py-1 text-xs !text-red-600" onClick={() => confirm(`Delete the rule "${r.name}"?`) && s.run(() => deleteSharingRule(r.id))} aria-label={`Delete ${r.name}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {rules.length === 0 && roles.length > 0 && <p className="px-4 py-4 text-sm text-muted">No sharing rules.</p>}
      {editing && (
        <div className="grid gap-3 border-t border-line p-4 md:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Rule name</span>
            <input className="field-input" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. North team sees South deals" />
          </label>
          {!fixedObject && (
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Object</span>
              <select className="field-input" value={editing.objectApiName} onChange={(e) => setEditing({ ...editing, objectApiName: e.target.value })}>
                {objects.map((o) => (
                  <option key={o.api} value={o.api}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Records owned by</span>
            <select className="field-input" value={editing.ownerRoleId} onChange={(e) => setEditing({ ...editing, ownerRoleId: e.target.value })}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} and below
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Share with</span>
            <select className="field-input" value={editing.shareWithRoleId} onChange={(e) => setEditing({ ...editing, shareWithRoleId: e.target.value })}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} and below
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Access</span>
            <select className="field-input" value={editing.access} onChange={(e) => setEditing({ ...editing, access: e.target.value })}>
              <option value="read">Read Only</option>
              <option value="edit">Read/Write</option>
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <Check checked={editing.isActive} onChange={(v) => setEditing({ ...editing, isActive: v })} label="Active" /> Active
          </label>
          <div className="flex items-center gap-2 md:col-span-3">
            <button className="btn-primary" disabled={s.pending} onClick={() => s.run(() => saveSharingRule(editing.id, editing), () => setEditing(null))}>
              {editing.id ? 'Save rule' : 'Add rule'}
            </button>
            <button className="btn-secondary" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <div className="px-4 pb-2">
        <Status status={s.status} />
      </div>
    </section>
  );
}

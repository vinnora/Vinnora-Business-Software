'use server';

/** Create, open, delete and deploy from sandboxes. Administrators only. */
import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { audit } from '@/lib/audit/log';
import { hasSystemPermission, isDeveloper, requireUser, userContext } from '@/lib/auth/current';
import { createSession, readSession } from '@/lib/auth/session';
import { loadSampleData } from '@/lib/crm/sample-data';
import { getDb } from '@/lib/db';
import { orgs, profiles, users, type DeployedItem } from '@/lib/db/schema';
import { reportError } from '@/lib/ops/report';
import { cloneWorkspace, counterpartUser, findSandbox, isLiveWorkspace, listSandboxes, MAX_SANDBOXES, SANDBOX_NAME_RE, sandboxEmail } from './clone';
import { deployToLive } from './deploy';

export type SandboxResult = { ok: true; message?: string } | { ok: false; error: string };

async function requireAdmin() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'customizeApplication') || !isDeveloper(cu)) throw new SandboxError('Only Vinnora developers can manage sandboxes');
  return cu;
}

/** A problem to show the admin as it is; anything else is logged and shown as a general error. */
class SandboxError extends Error {}

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof SandboxError) return { ok: false, error: e.message };
  reportError('sandbox', e);
  return { ok: false, error: 'Something went wrong. Please try again.' };
}

/** Copy the live workspace's setup into a new sandbox and fill it with sample records. */
export async function createSandbox(rawName: string): Promise<SandboxResult> {
  try {
    const cu = await requireAdmin();
    if (!(await isLiveWorkspace(cu.org.id))) throw new SandboxError('Create sandboxes from the live workspace, not from a sandbox');
    const name = rawName.trim().toLowerCase();
    if (!SANDBOX_NAME_RE.test(name)) throw new SandboxError('Use 2 to 20 lowercase letters and numbers, starting with a letter (e.g. uat or test2)');
    const existing = await listSandboxes(cu.org.id);
    if (existing.some((s) => s.name === name)) throw new SandboxError(`There is already a sandbox called ${name}`);
    if (existing.length >= MAX_SANDBOXES) throw new SandboxError(`You can have up to ${MAX_SANDBOXES} sandboxes. Delete one to make another.`);

    const { orgId, userMap } = await cloneWorkspace(cu.org.id, name);
    // Sample records, created as the administrator's sandbox user.
    const me = userMap.get(cu.user.id);
    const sbx = me ? await userContext(me, orgId) : null;
    let note = '';
    if (sbx) {
      const r = await loadSampleData(sbx);
      note = ` with ${r.created} sample records`;
    }
    await audit(cu, { category: 'settings', action: 'sandbox.created', summary: `Created sandbox ${name}`, href: '/setup/sandboxes', details: { sandboxOrgId: orgId } });
    revalidatePath('/setup/sandboxes');
    return { ok: true, message: `Sandbox ${name} is ready${note}. Sign in to it as ${sandboxEmail(cu.user.email, name)} with your usual password, or use Open.` };
  } catch (e) {
    return fail(e);
  }
}

/** Delete a sandbox and everything in it. The live workspace is not touched. */
export async function deleteSandbox(sandboxOrgId: string): Promise<SandboxResult> {
  try {
    const cu = await requireAdmin();
    const sbx = await findSandbox(cu.org.id, sandboxOrgId);
    if (!sbx) throw new SandboxError('Sandbox not found');
    const db = await getDb();
    await db.transaction(async (tx) => {
      // Users point at profiles without a cascade; clear them first so the workspace deletes cleanly.
      await tx.delete(users).where(eq(users.orgId, sbx.id));
      await tx.delete(profiles).where(eq(profiles.orgId, sbx.id));
      await tx.delete(orgs).where(eq(orgs.id, sbx.id));
    });
    await audit(cu, { category: 'settings', action: 'sandbox.deleted', summary: `Deleted sandbox ${sbx.sandboxName}`, href: null });
    revalidatePath('/setup/sandboxes');
    return { ok: true, message: `Sandbox ${sbx.sandboxName} deleted.` };
  } catch (e) {
    return fail(e);
  }
}

/** Switch the session to the same person's user in the sandbox. */
export async function openSandbox(sandboxOrgId: string): Promise<SandboxResult> {
  let target: { userId: string; orgId: string; twoStep: boolean; liveUserId: string } | null = null;
  let cu: Awaited<ReturnType<typeof requireAdmin>>;
  let sandboxName = '';
  try {
    cu = await requireAdmin();
    const sbx = await findSandbox(cu.org.id, sandboxOrgId);
    if (!sbx?.sandboxName) throw new SandboxError('Sandbox not found');
    const userId = await counterpartUser(sbx.id, sandboxEmail(cu.user.email, sbx.sandboxName));
    if (!userId) throw new SandboxError(`You don't have a user in sandbox ${sbx.sandboxName}`);
    target = { userId, orgId: sbx.id, twoStep: Boolean((await readSession())?.twoStep), liveUserId: cu.user.id };
    sandboxName = sbx.sandboxName;
  } catch (e) {
    return fail(e);
  }
  await createSession(target);
  await audit(cu, { category: 'sign-in', action: 'sandbox.opened', summary: `Opened sandbox ${sandboxName}`, href: '/setup/sandboxes' });
  redirect('/');
}

/**
 * From a sandbox, switch back to the live user who opened it. Someone who signed in to the sandbox
 * itself has shown only its password and code, which open nothing in the live workspace.
 */
export async function backToLive(): Promise<SandboxResult> {
  let target: { userId: string; orgId: string; twoStep: boolean } | null = null;
  let cu: Awaited<ReturnType<typeof requireUser>>;
  try {
    cu = await requireUser();
    if (!cu.org.parentOrgId || !cu.org.sandboxName) throw new SandboxError('You are already in the live workspace');
    const here = await readSession();
    if (!here?.liveUserId) throw new SandboxError('You signed in to this sandbox directly. Sign out, then sign in to the live workspace.');
    const db = await getDb();
    const [live] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, here.liveUserId), eq(users.orgId, cu.org.parentOrgId), eq(users.isActive, true))).limit(1);
    if (!live) throw new SandboxError('You have no active user in the live workspace');
    target = { userId: live.id, orgId: cu.org.parentOrgId, twoStep: here.twoStep };
  } catch (e) {
    return fail(e);
  }
  await createSession(target);
  await audit(cu, { category: 'sign-in', action: 'sandbox.left', summary: `Left sandbox ${cu.org.sandboxName} for the live workspace`, href: null });
  redirect('/setup/sandboxes');
}

export type DeployResult = { ok: true; items: DeployedItem[] } | { ok: false; error: string };

/** From a sandbox: deploy the chosen changes ("kind:key") to the live workspace. */
export async function deploy(chosen: string[]): Promise<DeployResult> {
  try {
    const cu = await requireAdmin();
    if (!cu.org.parentOrgId || !cu.org.sandboxName) throw new SandboxError('Deploy from a sandbox');
    if (!Array.isArray(chosen) || !chosen.length) throw new SandboxError('Choose at least one change to deploy');
    // The person must also be an administrator in the live workspace, and have come from there.
    const liveUserId = (await readSession())?.liveUserId;
    if (!liveUserId) throw new SandboxError('Open this sandbox from the live workspace to deploy from it');
    const live = await userContext(liveUserId, cu.org.parentOrgId);
    if (!live || !hasSystemPermission(live, 'customizeApplication') || !isDeveloper(live)) throw new SandboxError('Only administrators of the live workspace can deploy to it');
    const items = await deployToLive(cu.org, chosen.slice(0, 500).map(String), { liveUserId: live.user.id, name: live.user.name });
    const ok = items.filter((i) => i.result !== 'failed');
    // Recorded in the live workspace, which the deploy changed.
    await audit(live, { category: 'settings', action: 'sandbox.deployed', summary: `Deployed ${ok.length} change${ok.length === 1 ? '' : 's'} from sandbox ${cu.org.sandboxName}`, href: '/setup/sandboxes', details: { deployed: ok.map((i) => `${i.kind}: ${i.label} (${i.result})`), failed: items.filter((i) => i.result === 'failed').map((i) => `${i.kind}: ${i.label}`) } });
    revalidatePath('/', 'layout');
    return { ok: true, items };
  } catch (e) {
    return fail(e);
  }
}

'use server';

/** Profile → Sign-in & Security: the user's own two-step sign-in and devices. */
import { revalidatePath } from 'next/cache';
import { and, eq, or } from 'drizzle-orm';
import { audit } from '@/lib/audit/log';
import { getDb } from '@/lib/db';
import { userSessions } from '@/lib/db/schema';
import { requireUser } from './current';
import { qrOf } from './qr';
import { seal, unseal } from './seal';
import { endSessions, readSession } from './session';
import { newSecret } from './totp';
import { checkCode, enrol, removeTwoStep, replaceRecoveryCodes, tellUser, twoStepOf } from './two-step';
import { twoStepRequired } from './two-step-rule';

export type SecurityResult = { ok: true; message?: string; codes?: string[] } | { ok: false; error: string };
export type SetupStart = { ok: true; secret: string; qr: string; token: string } | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });

export async function startTwoStep(): Promise<SetupStart> {
  const cu = await requireUser({ whileLocked: true });
  if (await twoStepOf(cu.user.id)) return fail('Two-step sign-in is already on.');
  const secret = newSecret();
  return { ok: true, secret, qr: await qrOf(secret, cu.user.email), token: await seal('setup', { userId: cu.user.id, secret }, 15 * 60) };
}

export async function turnOnTwoStep(token: string, code: string): Promise<SecurityResult> {
  const cu = await requireUser({ whileLocked: true });
  const s = await unseal<{ userId: string; secret: string }>('setup', token);
  if (s?.userId !== cu.user.id) return fail('This took too long. Start again.');
  const r = await enrol({ id: cu.user.id, orgId: cu.org.id }, s.secret, code);
  if (!r.ok) return r;
  const here = await readSession();
  // This browser has just given a code; the others haven't.
  if (here) await (await getDb()).update(userSessions).set({ twoStep: true }).where(eq(userSessions.id, here.id));
  await endSessions(cu.user.id, here?.id);
  await audit(cu, { category: 'security', action: 'two-step.on', summary: `${cu.user.name} turned on two-step sign-in`, href: '/profile/security' });
  await tellUser(cu.user, 'Two-step sign-in is on', 'Two-step sign-in was turned on for your Vinnora user. From now on you sign in with your password and a code from your authenticator app.');
  revalidatePath('/profile/security');
  return { ok: true, message: 'Two-step sign-in is on. Your other devices were signed out.', codes: r.codes };
}

export async function makeRecoveryCodes(code: string): Promise<SecurityResult> {
  const cu = await requireUser({ whileLocked: true });
  const r = await checkCode(cu.user.id, code);
  if (!r.ok) return r;
  const codes = await replaceRecoveryCodes(cu.user.id);
  await audit(cu, { category: 'security', action: 'two-step.codes', summary: `${cu.user.name} made new recovery codes`, href: '/profile/security' });
  revalidatePath('/profile/security');
  return { ok: true, message: 'The old recovery codes no longer work.', codes };
}

export async function turnOffTwoStep(code: string): Promise<SecurityResult> {
  const cu = await requireUser({ whileLocked: true });
  if (twoStepRequired(cu.profile?.systemPermissions, cu.org)) return fail('Administrators must use two-step sign-in.');
  const r = await checkCode(cu.user.id, code);
  if (!r.ok) return r;
  await removeTwoStep(cu.user.id);
  await (await getDb()).update(userSessions).set({ twoStep: false }).where(eq(userSessions.userId, cu.user.id));
  await audit(cu, { category: 'security', action: 'two-step.off', summary: `${cu.user.name} turned off two-step sign-in`, href: '/profile/security' });
  await tellUser(cu.user, 'Two-step sign-in is off', 'Two-step sign-in was turned off for your Vinnora user.');
  revalidatePath('/profile/security');
  return { ok: true, message: 'Two-step sign-in is off.' };
}

export async function signOutDevice(id: string): Promise<SecurityResult> {
  const cu = await requireUser({ whileLocked: true });
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return fail('That device is already signed out.');
  const mine = or(eq(userSessions.userId, cu.user.id), eq(userSessions.liveUserId, cu.user.id));
  const [gone] = await (await getDb()).delete(userSessions).where(and(eq(userSessions.id, id), mine)).returning({ id: userSessions.id });
  if (!gone) return fail('That device is already signed out.');
  await audit(cu, { category: 'sign-in', action: 'device.signed-out', summary: `${cu.user.name} signed out one of their devices`, href: '/profile/security' });
  revalidatePath('/profile/security');
  return { ok: true, message: 'Signed out.' };
}

export async function signOutOthers(): Promise<SecurityResult> {
  const cu = await requireUser({ whileLocked: true });
  const here = await readSession();
  const n = await endSessions(cu.user.id, here?.id);
  if (n) await audit(cu, { category: 'sign-in', action: 'device.signed-out', summary: `${cu.user.name} signed out their other devices (${n})`, href: '/profile/security' });
  revalidatePath('/profile/security');
  return { ok: true, message: n ? 'Your other devices are signed out.' : 'You aren’t signed in anywhere else.' };
}

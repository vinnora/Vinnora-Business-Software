'use server';

/** The code page of sign-in (/login/two-step). */
import { redirect } from 'next/navigation';
import { audit } from '@/lib/audit/log';
import { seal, unseal } from './seal';
import { endSecondStep, pendingSecondStep } from './second-step';
import { finishSignIn } from './sign-in';
import { checkCode, enrol, twoStepOf } from './two-step';

export type CodeState = { error?: string; codes?: string[]; proof?: string } | undefined;

const EXPIRED = '/login?error=code-expired';

/** The code of a user who has an authenticator. */
export async function submitCode(_prev: CodeState, form: FormData): Promise<CodeState> {
  const p = await pendingSecondStep();
  if (!p || p.setup) redirect(EXPIRED);
  const r = await checkCode(p.user.id, form.get('code'));
  const who = { orgId: p.user.orgId, userId: p.user.id, name: p.user.name, email: p.user.email };
  if (!r.ok) {
    await audit(who, { category: 'sign-in', action: 'sign-in.failed', summary: 'Sign-in refused: wrong code', details: { method: p.method, reason: 'wrong-code' } });
    return { error: r.error };
  }
  if (r.recovery) await audit(who, { category: 'sign-in', action: 'two-step.recovery-used', summary: `Used a recovery code to sign in; ${r.left} left`, href: '/profile/security' });
  await finishSignIn(p.user, p.method, true);
  await endSecondStep();
  redirect(r.recovery && r.left < 3 ? '/profile/security' : p.next);
}

/** First time: the app shows the right code. The recovery codes are shown before going on. */
export async function confirmFirstCode(_prev: CodeState, form: FormData): Promise<CodeState> {
  const p = await pendingSecondStep();
  if (!p?.setup) redirect(EXPIRED);
  const r = await enrol(p.user, p.setup, form.get('code'));
  if (!r.ok) return { error: r.error };
  await audit({ orgId: p.user.orgId, userId: p.user.id, name: p.user.name, email: p.user.email }, { category: 'security', action: 'two-step.on', summary: `${p.user.name} set up two-step sign-in`, href: '/profile/security' });
  return { codes: r.codes, proof: await seal('first-code', { userId: p.user.id, since: (await twoStepOf(p.user.id))?.since.getTime() }, 15 * 60) };
}

export async function goOn(form: FormData) {
  const p = await pendingSecondStep();
  const proof = await unseal<{ userId: string; since: number }>('first-code', form.get('proof'));
  // The authenticator must still be the one the code was given for.
  if (!p || proof?.userId !== p.user.id || (await twoStepOf(p.user.id))?.since.getTime() !== proof.since) redirect(EXPIRED);
  await finishSignIn(p.user, p.method, true);
  await endSecondStep();
  redirect(p.next);
}

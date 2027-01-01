/**
 * Between the password (or Google) and the code: who is signing in is kept in a sealed cookie for 15
 * minutes. There is no session until the code is right. Server-only.
 */
import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { seal, unseal } from './seal';
import type { SignInMethod, UserRow } from './sign-in';

const COOKIE = 'vinnora_second_step';
const MAX_AGE = 15 * 60;

interface Pending {
  userId: string;
  method: SignInMethod;
  next: string;
  /** Changes with the password, which ends the sign-in. */
  mark: string;
  /** Set when the user has no authenticator yet and must set one up: its new secret. */
  setup?: string;
}

const markOf = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 22);

export async function startSecondStep(user: UserRow, p: Pick<Pending, 'method' | 'next' | 'setup'>) {
  const token = await seal('second-step', { ...p, userId: user.id, mark: markOf(user.passwordHash) }, MAX_AGE);
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/login', maxAge: MAX_AGE });
}

/** The sign-in waiting for a code, or null when there is none or it ran out. */
export async function pendingSecondStep(): Promise<(Omit<Pending, 'mark' | 'userId'> & { user: UserRow }) | null> {
  const p = await unseal<Pending>('second-step', (await cookies()).get(COOKIE)?.value);
  if (!p) return null;
  const [user] = await (await getDb()).select().from(users).where(eq(users.id, p.userId)).limit(1);
  if (!user?.isActive || markOf(user.passwordHash) !== p.mark) return null;
  return { user, method: p.method, next: p.next, setup: p.setup };
}

export async function endSecondStep() {
  (await cookies()).delete({ name: COOKIE, path: '/login' });
}

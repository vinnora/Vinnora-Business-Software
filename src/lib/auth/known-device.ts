/**
 * Browsers a user has signed in from before. Their wrong passwords are counted apart from strangers',
 * so someone guessing at an account can't keep its owner out. It proves nothing else. Server-only.
 */
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { seal, unseal } from './seal';

const COOKIE = 'vinnora_device';
const MAX_AGE = 180 * 24 * 3600;

export async function rememberDevice(userId: string) {
  if (await knownDevice(userId)) return;
  (await cookies()).set(COOKIE, await seal('device', { userId, id: randomUUID() }, MAX_AGE), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/login', maxAge: MAX_AGE });
}

export async function knownDevice(userId: string): Promise<string | null> {
  const d = await unseal<{ userId: string; id: string }>('device', (await cookies()).get(COOKIE)?.value);
  return d?.userId === userId ? d.id : null;
}

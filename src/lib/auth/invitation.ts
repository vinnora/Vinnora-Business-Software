/** Sign-up by invitation: while SIGNUP_INVITE_CODES is set, only people with one of its codes can create a workspace. Server-only. */
import { createHash, timingSafeEqual } from 'node:crypto';

const codes = () => (process.env.SIGNUP_INVITE_CODES ?? '').split(',').map((c) => c.trim()).filter(Boolean);
const digest = (s: string) => createHash('sha256').update(s).digest();

export const byInvitation = () => codes().length > 0;

export function mayCreateWorkspace(code: string): boolean {
  const all = codes();
  const got = digest(code.trim());
  return !all.length || all.some((c) => timingSafeEqual(digest(c), got));
}

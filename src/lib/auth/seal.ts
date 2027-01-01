/** Small encrypted notes the browser carries during sign-in. Nobody else can read or make one. Server-only. */
import { createHash } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { getSecret } from './session';

const key = () => createHash('sha256').update(`vinnora-sign-in:${getSecret()}`).digest();

export async function seal(purpose: string, data: Record<string, unknown>, seconds: number): Promise<string> {
  return new EncryptJWT({ data, purpose }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setIssuedAt().setExpirationTime(`${seconds}s`).encrypt(key());
}

export async function unseal<T>(purpose: string, token: unknown): Promise<T | null> {
  if (typeof token !== 'string' || !token) return null;
  try {
    const { payload } = await jwtDecrypt(token, key(), { keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] });
    return payload.purpose === purpose ? (payload.data as T) : null;
  } catch {
    return null;
  }
}

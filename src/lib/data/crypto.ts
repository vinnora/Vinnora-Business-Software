/** AES-256-GCM for Encrypted Text fields. Server-only. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getSecret } from '@/lib/auth/session';

const PREFIX = 'enc:v1:';

function key() {
  return createHash('sha256').update(`vinnora-field-encryption:${process.env.FIELD_ENCRYPTION_KEY || getSecret()}`).digest();
}

export function encryptValue(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}

export function decryptValue(stored: unknown): string {
  if (typeof stored !== 'string' || !stored.startsWith(PREFIX)) return stored == null ? '' : String(stored);
  try {
    const buf = Buffer.from(stored.slice(PREFIX.length), 'base64');
    const d = createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/** ••••••1234 */
export function maskValue(plain: string, maskChar = '•'): string {
  if (!plain) return '';
  return maskChar.repeat(Math.max(plain.length - 4, 4)) + plain.slice(-4);
}

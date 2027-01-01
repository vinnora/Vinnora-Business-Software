/** Codes from an authenticator app (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds) and recovery codes. */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

/** A new 160-bit secret, as authenticator apps take it. */
export const newSecret = () => Array.from(randomBytes(32), (b) => BASE32[b & 31]).join('');

function bytesOf(secret: string): Buffer {
  let bits = 0;
  let held = 0;
  const out: number[] = [];
  for (const c of secret) {
    const v = BASE32.indexOf(c);
    if (v < 0) throw new Error('Not a base32 secret');
    held = ((held << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((held >> bits) & 255);
    }
  }
  return Buffer.from(out);
}

export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', bytesOf(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * The time step a code belongs to, or null. Takes the code before and after too, for clocks that are a
 * little off. Steps up to `after` were used already.
 */
export function matchStep(secret: string, code: string, after = 0): number | null {
  // A secret that can't be read must never match.
  if (secret.length < 16 || !/^\d{6}$/.test(code)) return null;
  const now = stepAt();
  for (const step of [now, now - 1, now + 1]) {
    if (step > after && timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** What the QR code says. */
export const setupLink = (secret: string, email: string) => `otpauth://totp/${encodeURIComponent(`Vinnora:${email}`)}?secret=${secret}&issuer=Vinnora`;

/** No letters or digits that look alike. */
const CLEAR = 'abcdefghjkmnpqrstuvwxyz23456789';
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => Array.from({ length: 10 }, (_, i) => (i === 5 ? '-' : '') + CLEAR[randomInt(CLEAR.length)]).join(''));

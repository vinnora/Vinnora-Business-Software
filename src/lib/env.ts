/**
 * Server settings, checked once when the production server starts (see src/instrumentation.ts). A
 * missing one used to go unnoticed: the app then kept its data in a local folder, or put whatever
 * address a request claimed into password-reset emails.
 */
import { z } from 'zod';

const required = (why: string) => z.string({ error: why }).trim().min(1, why);
const both = (env: NodeJS.ProcessEnv, keys: string[]) => keys.some((k) => env[k]?.trim()) && keys.some((k) => !env[k]?.trim());

const schema = z.object({
  AUTH_SECRET: required('signs sign-in sessions and private links; use a long random string').min(32, 'must be at least 32 characters'),
  FIELD_ENCRYPTION_KEY: required('encrypts bank, ID and password fields. If this server already has data, set it to the current AUTH_SECRET first, or saved encrypted values become unreadable'),
  APP_URL: required('the public address for links in emails, e.g. https://crm.example.com').refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname);
    } catch {
      return false;
    }
  }, 'must be a full https:// address'),
  CRON_SECRET: required('protects the scheduled jobs address'),
});

/** Settings that only work together: a feature that is half set up fails when a customer uses it. */
const TOGETHER: [string, string[]][] = [
  ['Email', ['RESEND_API_KEY', 'EMAIL_FROM']],
  ['Payments', ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']],
  ['Sign in with Google', ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']],
  ['WhatsApp', ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']],
];

/** What is wrong with the settings, one line each; never includes a value. Empty: all good. */
export function envProblems(env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  const r = schema.safeParse(env);
  if (!r.success) for (const i of r.error.issues) out.push(`${String(i.path[0])}: ${i.message}`);
  if (!env.DATABASE_URL?.trim() && env.ALLOW_EMBEDDED_DB !== '1') out.push('DATABASE_URL: the Postgres database. Without it data would be kept in ./data on this machine (set ALLOW_EMBEDDED_DB=1 only to try a production build on your own computer)');
  for (const [name, keys] of TOGETHER) if (both(env, keys)) out.push(`${keys.filter((k) => !env[k]?.trim()).join(', ')}: ${name} is only partly set up; set ${keys.join(', ')} or none of them`);
  const hook = env.ALERT_WEBHOOK_URL?.trim();
  if (hook && !/^(https:\/\/\S+|http:\/\/(localhost|127\.0\.0\.1)[:/]\S*)$/.test(hook)) out.push('ALERT_WEBHOOK_URL: must be a full https:// address');
  return [...new Set(out)];
}

/** APP_URL without a trailing slash, or null. */
export const appUrl = (): string | null => process.env.APP_URL?.trim().replace(/\/+$/, '') || null;

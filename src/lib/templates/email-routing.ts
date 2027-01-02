/**
 * Who an email template's message comes from and goes to, for one record. Server-only.
 *
 * Send To on the template (EmailTemplate.sendTo):
 * - Record Contact (default): the record's contact, else its customer, else its own email field
 * - Customer: the customer's email
 * - Record Owner: the owner's email
 * - Fixed Address: only the template's To Addresses
 * To Addresses are added in every case; CC and BCC take merge fields.
 */
import { eq } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { emailOn } from '@/lib/data/record-guard';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { str, type RawRecord } from '@/lib/finance/system';
import type { ObjectDef } from '@/lib/metadata/describe';

type CU = NonNullable<CurrentUser>;

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export const splitEmails = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter((x) => EMAIL_RE.test(x));

export interface RoutedEmail {
  subject: string;
  body: string;
  to: string;
  cc: string;
  bcc: string;
  fromName: string;
  replyTo: string;
}

async function recipient(cu: CU, sendTo: string, values: Record<string, unknown>): Promise<string> {
  if (sendTo === 'Fixed Address') return '';
  if (sendTo === 'Record Owner') {
    if (typeof values.ownerId !== 'string') return '';
    const db = await getDb();
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, values.ownerId)).limit(1);
    return u?.email ?? '';
  }
  if (sendTo === 'Customer') return emailOn(cu, 'Customer', values.customer);
  // The record's own person: contact, customer, or an email on the record (employees, applicants).
  const linked = (await emailOn(cu, 'Contact', values.contact ?? values.primaryContact ?? values.convertedContact)) || (await emailOn(cu, 'Customer', values.customer));
  return linked || [values.workEmail, values.email, values.personalEmail].map(str).find((e) => EMAIL_RE.test(e)) || '';
}

/** The template filled in for the record, with its recipients and sender. */
export async function routeTemplate(cu: CU, obj: ObjectDef, recordId: string, values: Record<string, unknown>, t: RawRecord): Promise<RoutedEmail> {
  const { renderTemplate } = await import('@/lib/automation/engine');
  const render = (s: unknown) => (str(s) ? renderTemplate(cu, obj, recordId, values, str(s)) : Promise.resolve(''));
  const [subject, body, extra, cc, bcc, fromName] = await Promise.all([render(t.data.subject), render(t.data.body), render(t.data.toAddress), render(t.data.cc), render(t.data.bcc), render(t.data.fromName)]);
  const main = await recipient(cu, str(t.data.sendTo) || 'Record Contact', values);
  const to = [...new Set([main, ...splitEmails(extra)].filter(Boolean))].join(', ');
  return { subject, body, to, cc: splitEmails(cc).join(', '), bcc: splitEmails(bcc).join(', '), fromName: fromName || cu.user.name || cu.org.name, replyTo: str(t.data.replyTo) || cu.user.email };
}

/** The template's Send From, when it is one of the workspace's sending addresses. */
export function allowedFrom(cu: CU, address: unknown): string | undefined {
  const a = str(address).toLowerCase();
  if (!a) return undefined;
  return (cu.org.settings?.marketing?.aliases ?? []).find((x) => x.email.toLowerCase() === a)?.email;
}

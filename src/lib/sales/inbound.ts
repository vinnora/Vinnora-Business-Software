/**
 * Enquiries from outside: lead forms of social networks and event or ticketing tools, the mail
 * gateway, phone calls and website chat. Every one is checked against open enquiries and contacts
 * first (same email or mobile), so a returning person is logged on what is already there instead of
 * becoming a duplicate. New enquiries go through the usual assignment rules. Server-only.
 */
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, recordFiles, records } from '@/lib/db/schema';
import { cleanFileName, MAX_FILE_BYTES } from '@/lib/data/collab';
import { saveRecord } from '@/lib/data/records';
import { isoDay, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { NEW_LEAD_SOURCES } from '@/lib/metadata/sales-objects';

export const LEAD_SOURCES = ['Website', 'Referral', 'Walk-in', 'Trade Show', 'IndiaMART', 'JustDial', 'TradeIndia', 'Cold Call', 'WhatsApp', 'Social Media', 'Campaign', 'Partner', ...NEW_LEAD_SOURCES, 'Other'];

const OPEN = sql`coalesce(${records.data}->>'status', 'New') not in ('Converted', 'Not Interested')`;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Last 10 digits, the part that identifies an Indian mobile however it is written. */
export const mobileKey = (v: unknown) => str(v).replace(/\D/g, '').slice(-10);

export interface LeadInput {
  firstName?: string;
  lastName?: string;
  company?: string;
  email?: string;
  mobile?: string;
  designation?: string;
  source?: string;
  city?: string;
  state?: string;
  country?: string;
  requirement?: string;
  message?: string;
  expectedValue?: number;
  industry?: string;
  visitorId?: string;
  team?: string;
}

export interface Match {
  object: 'Enquiry' | 'Contact' | 'Customer';
  record: RawRecord;
}

/** An open enquiry, else a contact, else a customer with this email or mobile. */
export async function findPerson(orgId: string, email: string, mobile: string): Promise<Match | null> {
  const e = email.trim().toLowerCase();
  const m = mobileKey(mobile);
  if (!e && m.length < 10) return null;
  const byEmail = (field: string) => (e ? sql`lower(${records.data}->>${field}) = ${e}` : sql`false`);
  const byMobile = (field: string) => (m.length === 10 ? sql`right(regexp_replace(coalesce(${records.data}->>${field}, ''), '[^0-9]', '', 'g'), 10) = ${m}` : sql`false`);
  const [enq] = await rawRecords(orgId, 'Enquiry', sql`(${byEmail('email')} or ${byMobile('mobile')} or ${byMobile('whatsapp')}) and ${OPEN}`, 1);
  if (enq) return { object: 'Enquiry', record: enq };
  const [contact] = await rawRecords(orgId, 'Contact', sql`${byEmail('email')} or ${byMobile('mobile')} or ${byMobile('phone')} or ${byMobile('whatsapp')}`, 1);
  if (contact) return { object: 'Contact', record: contact };
  const [customer] = await rawRecords(orgId, 'Customer', sql`${byEmail('email')} or ${byMobile('phone')}`, 1);
  return customer ? { object: 'Customer', record: customer } : null;
}

/** Where to log an email or call for a known person: their open deal if they have one, else the record itself. */
export async function logTarget(orgId: string, match: Match): Promise<{ object: string; id: string; name: string; contact?: string }> {
  if (match.object === 'Enquiry') return { object: 'Enquiry', id: match.record.id, name: match.record.name };
  const customer = match.object === 'Customer' ? match.record.id : str(match.record.data.customer);
  const contact = match.object === 'Contact' ? match.record.id : undefined;
  if (customer) {
    const [deal] = await rawRecords(
      orgId,
      'Deal',
      sql`${records.data}->>'customer' = ${customer} and coalesce(${records.data}->>'stage', '') not in ('Won', 'Lost') ${contact ? sql`and coalesce(${records.data}->>'primaryContact', ${contact}) = ${contact}` : sql``}`,
      1,
    );
    if (deal) return { object: 'Deal', id: deal.id, name: deal.name, contact };
  }
  return { object: match.object, id: match.record.id, name: match.record.name, contact };
}

/** A completed activity on a record (email received, call taken, chat), as a follow-up in its timeline. */
export async function logOn(cu: CU, target: { object: string; id: string; contact?: string }, entry: { type: 'Email' | 'Call' | 'WhatsApp' | 'To-do'; subject: string; notes?: string; outcome?: string }) {
  const { id } = await saveRecord(
    cu,
    'FollowUp',
    null,
    {
      name: entry.subject.slice(0, 255),
      type: entry.type,
      status: 'Completed',
      callOutcome: entry.outcome,
      dueDate: isoDay(),
      relatedObject: target.object,
      relatedId: target.id,
      contact: target.contact,
      comments: entry.notes?.slice(0, 5000) || undefined,
    },
    { quiet: true, skipDuplicateCheck: true },
  );
  return id;
}

/** A call-back or reply to do, for the record's owner. */
export async function queueCall(cu: CU, target: { object: string; id: string; name: string; contact?: string }, ownerId: string | null, subject: string) {
  await saveRecord(
    cu,
    'FollowUp',
    null,
    { name: subject.slice(0, 255), type: 'Call', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: target.object, relatedId: target.id, contact: target.contact, ...(ownerId ? { ownerId } : {}) },
    { quiet: true, skipDuplicateCheck: true },
  );
}

/** Files on a record (email attachments), as if uploaded to it. */
export async function attachFiles(cu: CU, objectApi: string, recordId: string, files: { name: string; type: string; bytes: Buffer }[]) {
  const db = await getDb();
  const [obj] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, cu.org.id), eq(objects.apiName, objectApi))).limit(1);
  if (!obj) return 0;
  let n = 0;
  for (const f of files.slice(0, 10)) {
    if (!f.bytes.length || f.bytes.length > MAX_FILE_BYTES) continue;
    await db.insert(recordFiles).values({ orgId: cu.org.id, objectId: obj.id, recordId, fileName: cleanFileName(f.name || 'attachment'), contentType: f.type || 'application/octet-stream', size: f.bytes.length, content: f.bytes, uploadedById: cu.user.id });
    n++;
  }
  return n;
}

const clip = (v: unknown, n = 255) => {
  const s = str(v).slice(0, n);
  return s || undefined;
};

/**
 * A lead from outside: logged on the open enquiry or contact it matches, else a new enquiry (which the
 * assignment rules route). Returns what it did.
 */
export async function receiveLead(cu: CU, input: LeadInput): Promise<{ action: 'created' | 'logged'; object: string; id: string; name: string }> {
  const email = EMAIL_RE.test(str(input.email)) ? str(input.email).toLowerCase() : '';
  const source = LEAD_SOURCES.includes(str(input.source)) ? str(input.source) : 'Other';
  const note = [input.requirement && `Requirement: ${input.requirement}`, input.message].filter(Boolean).join('\n\n');
  const match = await findPerson(cu.org.id, email, str(input.mobile));
  if (match) {
    const target = await logTarget(cu.org.id, match);
    await logOn(cu, target, { type: source === 'Phone Call' ? 'Call' : 'Email', subject: `New enquiry via ${source}`, notes: note || undefined });
    return { action: 'logged', object: target.object, id: target.id, name: target.name };
  }
  const domain = email.split('@')[1];
  const data: Record<string, unknown> = {
    firstName: clip(input.firstName),
    lastName: clip(input.lastName) || clip(email.split('@')[0]) || `Lead ${mobileKey(input.mobile) || isoDay()}`,
    company: clip(input.company) || (domain && !/gmail|yahoo|hotmail|outlook|rediff|icloud/.test(domain) ? domain : 'Not given'),
    email: email || undefined,
    mobile: clip(input.mobile, 40),
    designation: clip(input.designation),
    source,
    city: clip(input.city),
    country: clip(input.country),
    requirement: clip(input.requirement),
    expectedValue: Number.isFinite(input.expectedValue) ? input.expectedValue : undefined,
    industry: clip(input.industry),
    visitorId: clip(input.visitorId, 64),
    team: clip(input.team, 36),
    description: clip(input.message, 5000),
    status: 'New',
  };
  data.name = [data.firstName, data.lastName].filter(Boolean).join(' ').slice(0, 255);
  // States are a fixed list: keep the value only when it is one of them.
  if (input.state) data.state = input.state;
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== ''));
  let saved;
  try {
    saved = await saveRecord(cu, 'Enquiry', null, clean, { channel: 'api', allowDuplicates: true });
  } catch (e) {
    // A state not on the list (or another bad value): try once more without the optional details.
    const { RecordError } = await import('@/lib/data/records');
    if (!(e instanceof RecordError) || !Object.keys(e.fieldErrors).length) throw e;
    for (const k of Object.keys(e.fieldErrors)) delete clean[k];
    saved = await saveRecord(cu, 'Enquiry', null, clean, { channel: 'api', allowDuplicates: true });
  }
  const [row] = await rawRecords(cu.org.id, 'Enquiry', sql`${records.id} = ${saved.id}`, 1);
  return { action: 'created', object: 'Enquiry', id: saved.id, name: row?.name ?? '' };
}

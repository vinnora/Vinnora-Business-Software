'use server';

/**
 * Convert a qualified enquiry: a customer (new or existing), a contact (new or existing) and,
 * optionally, a deal, all owned by the enquiry's owner. The enquiry is marked Converted and linked
 * to what was created, and its follow-ups move to the new contact's history too.
 */
import { and, eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { requireUser, type CurrentUser } from '@/lib/auth/current';
import { getRecord, RecordError, saveRecord } from '@/lib/data/records';
import { getDb, inTransaction } from '@/lib/db';
import { objects, records } from '@/lib/db/schema';
import { describeObject, type ObjectDef } from '@/lib/metadata/describe';

const UUID_RE = /^[0-9a-f-]{36}$/i;

export interface ConvertInput {
  /** 'new' or the id of an existing customer. */
  customer: string;
  /** 'new' or the id of an existing contact. */
  contact: string;
  createDeal: boolean;
  dealName: string;
  amount: string;
  closeDate: string;
}

export type ConvertResult = { ok: true; href: string } | { ok: false; error: string };

/** Values the target object can take: unknown fields and dropdown values it doesn't offer are left out. */
function fit(obj: ObjectDef, values: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const f = obj.byApi[k];
    if (!f || v === undefined || v === null || v === '') continue;
    if (f.type === 'picklist' && !f.settings.values?.some((x) => x.value === v && x.isActive !== false)) continue;
    out[k] = v;
  }
  return out;
}

export async function convertEnquiry(appHref: string, enquiryId: string, input: ConvertInput): Promise<ConvertResult> {
  const cu = await requireUser();
  if (!UUID_RE.test(enquiryId)) return { ok: false, error: 'Invalid request' };
  try {
    // Converted as a whole, or not at all.
    return await inTransaction(() => convertNow(cu, appHref, enquiryId, input));
  } catch (err) {
    if (err instanceof RecordError) {
      const fields = Object.values(err.fieldErrors);
      return { ok: false, error: fields.length ? `${err.message}: ${fields.join('; ')}` : err.message };
    }
    throw err;
  }
}

async function convertNow(cu: NonNullable<CurrentUser>, appHref: string, enquiryId: string, input: ConvertInput): Promise<ConvertResult> {
  const { record } = await getRecord(cu, 'Enquiry', enquiryId);
  const e = record.values;
  if (!record.access.edit) return { ok: false, error: 'You can’t convert this enquiry' };
  if (e.isConverted === true) return { ok: false, error: 'This enquiry has already been converted' };
  const [customerObj, contactObj, dealObj] = await Promise.all([describeObject(cu.org.id, 'Customer'), describeObject(cu.org.id, 'Contact'), describeObject(cu.org.id, 'Deal')]);
  if (!customerObj || !contactObj) return { ok: false, error: 'Customers and Contacts are needed to convert' };
  const ownerId = typeof e.ownerId === 'string' ? e.ownerId : cu.user.id;

  // 1. Customer
  let customerId = input.customer;
  if (customerId === 'new') {
    customerId = (
      await saveRecord(
        cu,
        'Customer',
        null,
        fit(customerObj, {
          name: e.company || e.name,
          customerType: 'Customer',
          phone: e.mobile,
          email: e.email,
          linkedin: e.linkedin,
          gstin: e.gstin,
          industry: e.industry,
          rating: e.rating,
          source: e.source,
          billingCity: e.city,
          billingState: e.state,
          billingPincode: e.pincode,
          ownerId,
        }),
        { allowDuplicates: true },
      )
    ).id;
  } else if (!UUID_RE.test(customerId)) {
    throw new RecordError('Choose a customer');
  } else {
    await getRecord(cu, 'Customer', customerId);
  }

  // 2. Contact
  let contactId = input.contact;
  if (contactId === 'new') {
    contactId = (
      await saveRecord(
        cu,
        'Contact',
        null,
        fit(contactObj, {
          name: e.name,
          salutation: e.salutation,
          firstName: e.firstName,
          lastName: e.lastName || e.name,
          customer: customerId,
          designation: e.designation,
          mobile: e.mobile,
          email: e.email,
          linkedin: e.linkedin,
          whatsappOptIn: e.whatsappOptIn,
          emailOptOut: e.emailOptOut,
          mailingCity: e.city,
          mailingState: e.state,
          mailingPincode: e.pincode,
          ownerId,
        }),
        { allowDuplicates: true },
      )
    ).id;
  } else if (!UUID_RE.test(contactId)) {
    throw new RecordError('Choose a contact');
  } else {
    await getRecord(cu, 'Contact', contactId);
  }

  // 3. Deal
  let dealId: string | null = null;
  if (input.createDeal && dealObj) {
    dealId = (
      await saveRecord(
        cu,
        'Deal',
        null,
        fit(dealObj, {
          name: input.dealName.trim() || `${e.company || e.name} – New deal`,
          customer: customerId,
          primaryContact: contactId,
          amount: input.amount,
          closeDate: input.closeDate,
          source: e.source,
          description: e.requirement,
          ownerId,
        }),
      )
    ).id;
  }

  // 4. The enquiry itself.
  await saveRecord(cu, 'Enquiry', enquiryId, { status: 'Converted', isConverted: true, convertedCustomer: customerId, convertedContact: contactId, ...(dealId ? { convertedDeal: dealId } : {}) });

  // 5. Its follow-ups and meetings show on the contact's history as well.
  const db = await getDb();
  await db
    .update(records)
    .set({ data: sql`${records.data} || ${JSON.stringify({ contact: contactId })}::jsonb` })
    .where(
      and(
        eq(records.orgId, cu.org.id),
        sql`${records.objectId} in (select ${objects.id} from ${objects} where ${objects.orgId} = ${cu.org.id} and ${objects.apiName} in ('FollowUp', 'Meeting'))`,
        sql`${records.data}->>'relatedId' = ${enquiryId}`,
        sql`coalesce(${records.data}->>'contact', '') = ''`,
      ),
    );

  revalidatePath(appHref, 'layout');
  return { ok: true, href: dealId ? `${appHref}/Deal/${dealId}` : `${appHref}/Customer/${customerId}` };
}

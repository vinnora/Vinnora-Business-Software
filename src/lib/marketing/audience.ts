/**
 * Who a campaign reaches. Recipient filters are conditions on any stored field of the people, and
 * can follow links (contact → customer → city, applicant → job opening → department). The standard
 * audiences (all contacts, open enquiries…), mailing lists and filters all end as one list of people
 * with an email or a mobile, without opt-outs and duplicates. Server-only.
 */
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, records, type FilterCondition } from '@/lib/db/schema';
import { matchCondition } from '@/lib/data/conditions';
import { describeObject } from '@/lib/metadata/describe';
import { normalizeMobile } from '@/lib/automation/senders';
import { isId, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { byIds, personOf, type Person } from './common';
import { filterPathProblem, isAudienceObject } from './privacy';

export type Channel = 'Email' | 'SMS' | 'WhatsApp';
export interface Cond {
  field: string;
  operator: FilterCondition['operator'];
  value: string;
}
const OPERATORS: FilterCondition['operator'][] = ['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'greaterThan', 'lessThan', 'greaterOrEqual', 'lessOrEqual', 'isBlank', 'isNotBlank', 'in'];

export function parseConditions(raw: unknown): Cond[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw || '[]');
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((c) => ({ field: str((c as Cond)?.field), operator: (c as Cond)?.operator, value: str((c as Cond)?.value) }))
    .filter((c) => /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*){0,3}$/.test(c.field) && OPERATORS.includes(c.operator))
    .slice(0, 30);
}

/** Every live record of an object with its stored data, name, owner and creation time. */
async function rowsOf(orgId: string, api: string, limit = 50000): Promise<(RawRecord & { createdAt: Date })[]> {
  const db = await getDb();
  return db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, createdAt: records.createdAt })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(records.orgId, orgId), eq(objects.apiName, api), eq(records.isDeleted, false)))
    .limit(limit);
}

const SYSTEM = (r: RawRecord & { createdAt?: Date }, k: string): unknown => (k === 'name' ? r.name : k === 'ownerId' ? r.ownerId : k === 'createdAt' ? r.createdAt?.toISOString() : r.data[k]);

/** Values of dotted paths for many records: each hop loads the linked records once. */
async function pathValues(orgId: string, api: string, rows: (RawRecord & { createdAt?: Date })[], path: string): Promise<Map<string, unknown>> {
  const parts = path.split('.');
  const out = new Map<string, unknown>();
  let current = new Map(rows.map((r) => [r.id, r as RawRecord & { createdAt?: Date }]));
  let owners = new Map(rows.map((r) => [r.id, r.id]));
  let obj = api;
  for (let i = 0; i < parts.length; i++) {
    const k = parts[i];
    if (i === parts.length - 1) {
      for (const [id, r] of current) out.set(owners.get(id)!, SYSTEM(r, k));
      break;
    }
    const def = await describeObject(orgId, obj);
    const f = def?.byApi[k];
    const target = f?.settings.referenceTo;
    if (!f || !target || !['lookup', 'masterdetail'].includes(f.type)) break;
    const linked = await byIds(orgId, target, [...current.values()].map((r) => str(r.data[k])));
    const next = new Map<string, RawRecord>();
    const nextOwners = new Map<string, string>();
    for (const [id, r] of current) {
      const to = linked.get(str(r.data[k]));
      if (!to) continue;
      // Several people can point to the same record: key by the person.
      const key = `${owners.get(id)}>${to.id}`;
      next.set(key, to);
      nextOwners.set(key, owners.get(id)!);
    }
    current = next;
    owners = nextOwners;
    obj = target;
  }
  return out;
}

/** The records of an object that match the conditions (all, or any). */
export async function matchFilter(orgId: string, api: string, conds: Cond[], mode: 'all' | 'any' = 'all', limit = 50000): Promise<RawRecord[]> {
  if (!isAudienceObject(api)) return [];
  // A saved filter on a private or missing field matches nobody: dropping the condition would widen it.
  for (const c of conds) if (await filterPathProblem(orgId, api, c.field)) return [];
  const rows = await rowsOf(orgId, api, limit);
  if (!conds.length) return rows;
  const values = new Map<string, Map<string, unknown>>();
  for (const c of conds) if (c.field.includes('.') && !values.has(c.field)) values.set(c.field, await pathValues(orgId, api, rows, c.field));
  return rows.filter((r) => {
    const test = (c: Cond) => matchCondition(c.field.includes('.') ? values.get(c.field)!.get(r.id) : SYSTEM(r, c.field), { field: c.field, operator: c.operator, value: c.value });
    return mode === 'any' ? conds.some(test) : conds.every(test);
  });
}

export interface FilterField {
  path: string;
  label: string;
  type: string;
  options?: string[];
}

/** Fields the filter editor offers this user: the object's own, and one hop through each link. */
export async function filterFields(cu: CU, api: string): Promise<FilterField[]> {
  const orgId = cu.org.id;
  const def = isAudienceObject(api) ? await describeObject(orgId, api) : null;
  if (!def) return [];
  const usable = (t: string) => !['formula', 'rollup', 'encrypted', 'richtext', 'longtext', 'file', 'image'].includes(t);
  const out: FilterField[] = [];
  for (const f of def.fields) {
    if (!usable(f.type) || ['updatedAt', 'createdById', 'updatedById'].includes(f.apiName) || (await filterPathProblem(orgId, api, f.apiName, cu))) continue;
    out.push({ path: f.apiName, label: f.label, type: f.type, options: f.settings.values?.map((v) => v.value) });
  }
  for (const f of def.fields.filter((x) => ['lookup', 'masterdetail'].includes(x.type) && x.settings.referenceTo && x.settings.referenceTo !== 'User')) {
    const sub = await describeObject(orgId, f.settings.referenceTo!);
    for (const g of sub?.fields ?? []) {
      if (!usable(g.type) || (g.isSystem && g.apiName !== 'name') || (await filterPathProblem(orgId, api, `${f.apiName}.${g.apiName}`, cu))) continue;
      out.push({ path: `${f.apiName}.${g.apiName}`, label: `${f.label} → ${g.label}`, type: g.type, options: g.settings.values?.map((v) => v.value) });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Opt-outs                                                            */
/* ------------------------------------------------------------------ */

export const mobileKey = (m: string) => normalizeMobile(m) ?? '';

export async function optOuts(orgId: string): Promise<{ email: Set<string>; mobile: Set<string>; whatsapp: Set<string> }> {
  const out = { email: new Set<string>(), mobile: new Set<string>(), whatsapp: new Set<string>() };
  for (const o of await rawRecords(orgId, 'MarketingOptOut', undefined, 200000)) {
    const v = str(o.name).toLowerCase();
    const ch = str(o.data.channel);
    if (v.includes('@')) {
      if (ch === 'Email' || ch === 'All') out.email.add(v);
    } else {
      const m = mobileKey(v);
      if (!m) continue;
      if (ch === 'SMS' || ch === 'All') out.mobile.add(m);
      if (ch === 'WhatsApp' || ch === 'All') out.whatsapp.add(m);
    }
  }
  return out;
}

export async function isOptedOut(orgId: string, channel: Channel, address: string) {
  const o = await optOuts(orgId);
  return channel === 'Email' ? o.email.has(address.toLowerCase()) : channel === 'SMS' ? o.mobile.has(mobileKey(address)) : o.whatsapp.has(mobileKey(address));
}

/* ------------------------------------------------------------------ */
/* Audiences                                                           */
/* ------------------------------------------------------------------ */

const OPEN_ENQUIRY = (r: RawRecord) => r.data.isConverted !== true && !['Converted', 'Not Interested'].includes(str(r.data.status));

/** The people behind a campaign's "Send To", before opt-outs. */
export async function audiencePeople(orgId: string, c: RawRecord): Promise<Person[]> {
  const audience = str(c.data.audience);
  const people = (api: string, rows: RawRecord[]) => rows.map((r) => personOf(api, r));
  switch (audience) {
    case 'All Contacts':
      return people('Contact', await rawRecords(orgId, 'Contact', undefined, 100000));
    case 'All Customers': {
      const customers = (await rawRecords(orgId, 'Customer', undefined, 100000)).filter((x) => !['Prospect', 'Competitor'].includes(str(x.data.customerType)));
      return withContacts(orgId, customers);
    }
    case 'Dealers & Distributors': {
      const customers = (await rawRecords(orgId, 'Customer', undefined, 100000)).filter((x) => ['Dealer', 'Distributor', 'Partner'].includes(str(x.data.customerType)));
      return withContacts(orgId, customers);
    }
    case 'Open Enquiries':
      return people('Enquiry', (await rawRecords(orgId, 'Enquiry', undefined, 100000)).filter(OPEN_ENQUIRY));
    case 'Customers with an AMC': {
      const ids = new Set((await rawRecords(orgId, 'ServiceContract', eqData('status', 'Active'), 100000)).map((s) => str(s.data.customer)));
      return withContacts(orgId, [...(await byIds(orgId, 'Customer', [...ids])).values()]);
    }
    case 'Mailing List':
    case 'Custom List':
      return listPeople(orgId, str(c.data.mailingList));
    case 'Recipient Filter': {
      const f = await rawRecord(orgId, 'MarketingFilter', c.data.recipientFilter);
      return f ? filterPeople(orgId, f) : [];
    }
    default:
      return [];
  }
}

export async function listPeople(orgId: string, listId: string): Promise<Person[]> {
  if (!isId(listId)) return [];
  return (await rawRecords(orgId, 'MailingContact', eqData('mailingList', listId), 200000)).filter((m) => m.data.optedOut !== true).map((m) => personOf('MailingContact', m));
}

export async function filterPeople(orgId: string, f: RawRecord, limit = 50000): Promise<Person[]> {
  const api = str(f.data.targetObject) || 'Contact';
  return (await matchFilter(orgId, api, parseConditions(f.data.conditions), f.data.matchMode === 'Any condition' ? 'any' : 'all', limit)).map((r) => personOf(api, r));
}

/** Customers, and their contacts: the contacts' own email or mobile first. */
async function withContacts(orgId: string, customers: RawRecord[]): Promise<Person[]> {
  const ids = new Set(customers.map((c) => c.id));
  const contacts = (await rawRecords(orgId, 'Contact', undefined, 100000)).filter((x) => ids.has(str(x.data.customer)));
  const covered = new Set(contacts.map((x) => str(x.data.customer)));
  return [...contacts.map((x) => personOf('Contact', x)), ...customers.filter((c) => !covered.has(c.id)).map((c) => personOf('Customer', c))];
}

export interface Reach {
  people: Person[];
  optedOut: number;
  duplicates: number;
  missing: number;
}

/** People a channel can reach: with an address, not opted out, each address once. */
export async function reachable(orgId: string, people: Person[], channel: Channel, opts: { optedInOnly?: boolean } = {}): Promise<Reach> {
  const o = await optOuts(orgId);
  const seen = new Set<string>();
  const out: Reach = { people: [], optedOut: 0, duplicates: 0, missing: 0 };
  for (const p of people) {
    const key = channel === 'Email' ? p.email : mobileKey(p.mobile);
    if (!key || (channel === 'Email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key))) {
      out.missing++;
      continue;
    }
    const blocked =
      channel === 'Email' ? o.email.has(key) || p.data.emailOptOut === true : channel === 'SMS' ? o.mobile.has(key) : o.whatsapp.has(key) || (opts.optedInOnly && p.data.whatsappOptIn !== true && p.object !== 'MailingContact');
    if (blocked) {
      out.optedOut++;
      continue;
    }
    if (seen.has(key)) {
      out.duplicates++;
      continue;
    }
    seen.add(key);
    out.people.push(channel === 'Email' ? p : { ...p, mobile: key });
  }
  return out;
}

/** Counts for the campaign page: how many the campaign would reach now. */
export async function audiencePreview(cu: CU, object: 'EmailCampaign' | 'SmsCampaign' | 'WhatsappCampaign', id: string) {
  const c = await rawRecord(cu.org.id, object, id);
  if (!c) return null;
  const channel: Channel = object === 'EmailCampaign' ? 'Email' : object === 'SmsCampaign' ? 'SMS' : 'WhatsApp';
  const all = await audiencePeople(cu.org.id, c);
  const r = await reachable(cu.org.id, all, channel, { optedInOnly: object === 'WhatsappCampaign' && c.data.optedInOnly !== false });
  return { total: all.length, reach: r.people.length, optedOut: r.optedOut, duplicates: r.duplicates, missing: r.missing, sample: r.people.slice(0, 5).map((p) => `${p.name} <${channel === 'Email' ? p.email : p.mobile}>`) };
}

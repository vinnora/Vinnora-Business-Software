import { and, eq } from 'drizzle-orm';
import { userContext } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { orgs, profiles, users } from '@/lib/db/schema';
import { getRecord, saveRecord, type SaveOptions } from '@/lib/data/records';
import { rawRecord, rawRecords, type CU } from '@/lib/finance/system';
import { seedWorkspace } from '@/lib/metadata/seed';

/** A workspace with every app, and a way to sign in people with any standard profile. */
export async function workspace() {
  const db = await getDb();
  const orgId = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(orgs)
      .values({ name: 'Test Co', legalName: 'Test Co', stateCode: '29', industry: 'other', subscription: { plan: 'standard', apps: ['crm', 'finance', 'hr', 'inventory', 'marketing'], months: 12, users: 50, status: 'active', paidUntil: '2099-01-01T00:00:00Z', startedAt: '2026-01-01T00:00:00Z' } as never })
      .returning({ id: orgs.id });
    await seedWorkspace(tx as never, org.id, 'other');
    return org.id;
  });
  const person = async (profile: string, name = profile): Promise<CU> => {
    const [p] = await db.select({ id: profiles.id }).from(profiles).where(and(eq(profiles.orgId, orgId), eq(profiles.name, profile)));
    const [u] = await db.insert(users).values({ orgId, name, email: `${crypto.randomUUID()}@example.test`, passwordHash: 'x', profileId: p.id }).returning({ id: users.id });
    return (await userContext(u.id, orgId))!;
  };
  return { orgId, db, person, admin: await person('Administrator', 'Admin') };
}

export const save = async (cu: CU, object: string, id: string | null, values: Record<string, unknown>, opts: SaveOptions = {}) => (await saveRecord(cu, object, id, values, { skipDuplicateCheck: true, ...opts })).id;
export const values = async (cu: CU, object: string, id: string) => (await getRecord(cu, object, id)).record.values;
export const stored = async (orgId: string, object: string, id: string) => (await rawRecord(orgId, object, id))!.data;
/** The field errors of a save that must fail. */
export async function errorsOf(p: Promise<unknown>): Promise<Record<string, string>> {
  try {
    await p;
  } catch (e) {
    return (e as { fieldErrors?: Record<string, string> }).fieldErrors ?? { '': String(e) };
  }
  throw new Error('The save should have been refused');
}

/** What the ledgers say about a document: the live entry's total and its lines by account code. */
export async function ledgerOf(orgId: string, object: string, id: string) {
  const [e] = (await rawRecords(orgId, 'JournalEntry')).filter((x) => x.data.source === `${object}:${id}` && x.data.status === 'Posted');
  const by: Record<string, number> = {};
  let total = 0;
  if (!e) return { entries: 0, total, by };
  const codes = new Map((await rawRecords(orgId, 'LedgerAccount')).map((a) => [a.id, String(a.data.code)]));
  for (const l of (await rawRecords(orgId, 'JournalLine')).filter((x) => x.data.journalEntry === e.id && x.data.isPosted === true)) {
    const code = codes.get(String(l.data.account))!;
    by[code] = Math.round(((by[code] ?? 0) + Number(l.data.debit ?? 0) - Number(l.data.credit ?? 0)) * 100) / 100;
    total += Number(l.data.debit ?? 0);
  }
  const entries = (await rawRecords(orgId, 'JournalEntry')).filter((x) => x.data.source === `${object}:${id}` && x.data.status === 'Posted').length;
  return { entries, total: Math.round(total * 100) / 100, by };
}

/** An issued invoice with one line (₹10,000 + 18% unless told otherwise). */
export async function issuedInvoice(cu: CU, customer: string, product: string, header: Record<string, unknown> = {}, line: Record<string, unknown> = {}) {
  const id = await save(cu, 'Invoice', null, { customer, invoiceDate: '2026-12-01', status: 'Draft', placeOfSupply: 'Karnataka', ...header });
  await save(cu, 'InvoiceLine', null, { invoice: id, product, quantity: 1, unitPrice: 10000, gstRate: '18', ...line });
  await save(cu, 'Invoice', id, { status: 'Issued' });
  return id;
}

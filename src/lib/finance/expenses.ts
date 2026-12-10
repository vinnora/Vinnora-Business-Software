/**
 * Expense reports: who may review a claim, its totals, and the receipt files behind its expenses.
 * Server-only.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { hasSystemPermission } from '@/lib/auth/current';
import { getRecord, RecordError } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { recordFiles } from '@/lib/db/schema';
import { isId, num, rawRecord, round2, str, type CU, type RawRecord } from './system';

/** Finance managers review, pay and invoice every claim. */
export const managesExpenses = (cu: CU) => hasSystemPermission(cu, 'manageAccounting') || hasSystemPermission(cu, 'modifyAllData');

/** Whether the user approves this claim: its approver, the employee's manager, or a finance manager. */
export async function reviewsClaim(cu: CU, claim: RawRecord) {
  if (managesExpenses(cu)) return true;
  if (claim.data.approver === cu.user.id) return true;
  const emp = isId(claim.data.employee) ? await rawRecord(cu.org.id, 'Employee', claim.data.employee) : null;
  const manager = isId(emp?.data.manager) ? await rawRecord(cu.org.id, 'Employee', emp.data.manager) : null;
  return manager?.data.user === cu.user.id;
}

/** Whether the user may see an expense and its receipt: by record access, or as the claim's reviewer. */
export async function seesExpense(cu: CU, expenseId: unknown): Promise<boolean> {
  if (!isId(expenseId)) return false;
  try {
    await getRecord(cu, 'Expense', expenseId);
    return true;
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
  }
  const exp = await rawRecord(cu.org.id, 'Expense', expenseId);
  const claim = isId(exp?.data.claim) ? await rawRecord(cu.org.id, 'ExpenseClaim', exp.data.claim) : null;
  return claim ? reviewsClaim(cu, claim) : managesExpenses(cu);
}

export function claimTotals(expenses: RawRecord[]) {
  const total = round2(expenses.reduce((s, e) => s + num(e.data.amount), 0));
  const toReimburse = round2(expenses.filter((e) => str(e.data.paidBy || 'Employee').startsWith('Employee')).reduce((s, e) => s + num(e.data.amount), 0));
  return { total, toReimburse, count: expenses.length };
}

export interface ReceiptFile {
  id: string;
  contentType: string;
  fileName: string;
}

/** The receipt of each expense: a file on the expense, else the file its Bill Copy link points to. */
export async function receiptFiles(orgId: string, expenses: RawRecord[]): Promise<Map<string, ReceiptFile>> {
  const out = new Map<string, ReceiptFile>();
  if (!expenses.length) return out;
  const db = await getDb();
  const linked = new Map<string, string>();
  for (const e of expenses) {
    const m = /\/api\/files\/([0-9a-f-]{36})/i.exec(str(e.data.billCopy));
    if (m) linked.set(m[1], e.id);
  }
  const cols = { id: recordFiles.id, recordId: recordFiles.recordId, contentType: recordFiles.contentType, fileName: recordFiles.fileName };
  const own = await db
    .select(cols)
    .from(recordFiles)
    .where(and(eq(recordFiles.orgId, orgId), inArray(recordFiles.recordId, expenses.map((e) => e.id))));
  for (const f of own) if (!out.has(f.recordId)) out.set(f.recordId, f);
  if (linked.size) {
    const files = await db
      .select(cols)
      .from(recordFiles)
      .where(and(eq(recordFiles.orgId, orgId), inArray(recordFiles.id, [...linked.keys()])));
    for (const f of files) {
      const exp = linked.get(f.id)!;
      if (!out.has(exp)) out.set(exp, f);
    }
  }
  return out;
}

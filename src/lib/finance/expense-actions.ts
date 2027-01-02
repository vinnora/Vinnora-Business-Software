'use server';

/**
 * Expense Review page: add receipts, group expenses into a report and submit it, approve or refuse a
 * report with a comment, record its reimbursement, and invoice re-billable expenses to customers.
 */
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { DuplicateError, getRecord, RecordError, saveRecord } from '@/lib/data/records';
import { kickBillQueue } from './capture/process';
import { BillFileError, storeBillFile } from './capture/store';
import { draftInvoiceFrom } from './draft-invoice';
import { managesExpenses, reviewsClaim } from './expenses';
import { employeeOf } from './rules';
import { adminContext, isId, isoDay, rawRecord, str, type CU } from './system';

export type ExpenseResult = { ok: true; message: string; href?: string } | { ok: false; error: string };

const fail = (e: unknown): ExpenseResult => {
  if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors ?? {}).join(' ') || e.message };
  if (e instanceof DuplicateError || e instanceof BillFileError) return { ok: false, error: e.message };
  throw e;
};

/** One receipt per call; read in the background into an expense of the person uploading it. */
export async function captureReceipt(form: FormData): Promise<ExpenseResult> {
  try {
    const cu = await requireUser();
    if (!objectAccess(cu, 'Expense').create) return { ok: false, error: "You can't add expenses" };
    const file = form.get('file');
    if (!(file instanceof File)) return { ok: false, error: 'Choose a file' };
    const me = await employeeOf(cu.org.id, cu.user.id);
    const actor = (await adminContext(cu.org.id)) ?? cu;
    const doc = await storeBillFile(
      actor,
      { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) },
      { source: form.get('source') === 'Camera Scan' ? 'Camera Scan' : 'Upload', kind: 'Expense Receipt', employee: me?.id, ownerId: cu.user.id },
    );
    const origin = await siteOrigin();
    const orgId = cu.org.id;
    after(() => kickBillQueue(orgId, origin));
    return { ok: true, message: `${file.name} added as ${doc.name}` };
  } catch (e) {
    return fail(e);
  }
}

/** Groups the chosen expenses into a new expense report, and submits it if asked. */
export async function createExpenseReport(ids: string[], purpose: string, submit: boolean, appHref: string): Promise<ExpenseResult> {
  try {
    const cu = await requireUser();
    if (!objectAccess(cu, 'ExpenseClaim').create) return { ok: false, error: "You can't create expense reports" };
    if (!str(purpose)) return { ok: false, error: 'Give the report a purpose, e.g. "Pune client visit, March".' };
    const list = [...new Set(ids.filter(isId))].slice(0, 200);
    if (!list.length) return { ok: false, error: 'Choose at least one expense.' };
    let employee: string | null = null;
    for (const id of list) {
      const { record } = await getRecord(cu, 'Expense', id);
      if (!record.access.edit) return { ok: false, error: `You can't change ${record.values.name}` };
      if (isId(record.values.claim)) return { ok: false, error: `${record.values.name} is already in a report.` };
      const emp = isId(record.values.employee) ? record.values.employee : null;
      if (employee && emp && emp !== employee) return { ok: false, error: 'All expenses in a report must be for the same employee.' };
      employee ??= emp;
    }
    employee ??= (await employeeOf(cu.org.id, cu.user.id))?.id ?? null;
    if (!employee) return { ok: false, error: 'Your user is not linked to an employee record. Ask HR to set "Vinnora User" on your employee record.' };
    const { id: claim } = await saveRecord(cu, 'ExpenseClaim', null, { employee, purpose: str(purpose).slice(0, 250), status: 'Draft' });
    for (const id of list) await saveRecord(cu, 'Expense', id, { claim, employee }, { quiet: true, skipDuplicateCheck: true });
    // Submitted after the expenses are in, so the approver's email shows the total.
    if (submit) await saveRecord(cu, 'ExpenseClaim', claim, { status: 'Submitted' });
    revalidatePath(`${appHref}/expenses`);
    // eslint-disable-next-line no-restricted-syntax -- The report just made above.
    const name = (await rawRecord(cu.org.id, 'ExpenseClaim', claim))?.name ?? 'Report';
    return { ok: true, message: `${name} ${submit ? 'submitted for approval' : 'saved as a draft'}.`, href: `${appHref}/ExpenseClaim/${claim}` };
  } catch (e) {
    return fail(e);
  }
}

export async function submitExpenseReport(id: string, appHref: string): Promise<ExpenseResult> {
  try {
    const cu = await requireUser();
    const { record } = await getRecord(cu, 'ExpenseClaim', id);
    if (!record.access.edit) return { ok: false, error: "You can't submit this report" };
    if (record.values.status !== 'Draft' && record.values.status !== 'Rejected') return { ok: false, error: `This report is ${String(record.values.status).toLowerCase()}.` };
    await saveRecord(cu, 'ExpenseClaim', id, { status: 'Submitted', approverComments: record.values.status === 'Rejected' ? null : record.values.approverComments });
    revalidatePath(`${appHref}/expenses`);
    return { ok: true, message: `${record.values.name} submitted for approval.` };
  } catch (e) {
    return fail(e);
  }
}

/** Approve or refuse a submitted report; refusing needs a comment for the employee. */
export async function reviewExpenseReport(id: string, decision: 'Approved' | 'Rejected', comment: string, appHref: string): Promise<ExpenseResult> {
  try {
    const cu = await requireUser();
    // eslint-disable-next-line no-restricted-syntax -- Approvers need no sharing: managesExpenses or reviewsClaim checks them.
    const claim = await rawRecord(cu.org.id, 'ExpenseClaim', id);
    if (!claim) return { ok: false, error: 'Report not found' };
    if (!(await reviewsClaim(cu, claim))) return { ok: false, error: "You don't approve this report." };
    if (claim.data.status !== 'Submitted') return { ok: false, error: `This report is ${str(claim.data.status).toLowerCase()}, not waiting for approval.` };
    // eslint-disable-next-line no-restricted-syntax -- The report was checked above; this only says whose it is.
    const emp = isId(claim.data.employee) ? await rawRecord(cu.org.id, 'Employee', claim.data.employee) : null;
    if (emp?.data.user === cu.user.id && !managesExpenses(cu)) return { ok: false, error: 'You can’t approve or refuse your own report.' };
    if (decision === 'Rejected' && !str(comment)) return { ok: false, error: 'Say why the report is refused.' };
    const actor = await asReviewer(cu);
    const note = str(comment) ? `${str(comment)} (${cu.user.name ?? 'Approver'}, ${isoDay()})` : null;
    await saveRecord(actor, 'ExpenseClaim', id, { status: decision, approverComments: note ?? claim.data.approverComments ?? null, approver: isId(claim.data.approver) ? claim.data.approver : cu.user.id });
    revalidatePath(`${appHref}/expenses`);
    return { ok: true, message: `${claim.name} ${decision === 'Approved' ? 'approved' : 'refused'}.` };
  } catch (e) {
    return fail(e);
  }
}

/** Finance records that an approved report has been paid to the employee. */
export async function reimburseExpenseReport(id: string, reference: string, appHref: string): Promise<ExpenseResult> {
  try {
    const cu = await requireUser();
    if (!managesExpenses(cu)) return { ok: false, error: 'Only finance can record reimbursements.' };
    // eslint-disable-next-line no-restricted-syntax -- Approvers need no sharing: managesExpenses or reviewsClaim checks them.
    const claim = await rawRecord(cu.org.id, 'ExpenseClaim', id);
    if (!claim) return { ok: false, error: 'Report not found' };
    if (claim.data.status !== 'Approved') return { ok: false, error: 'Only approved reports can be reimbursed.' };
    await saveRecord(cu, 'ExpenseClaim', id, { status: 'Reimbursed', reimbursedOn: isoDay(), paymentReference: str(reference).slice(0, 80) || null });
    revalidatePath(`${appHref}/expenses`);
    return { ok: true, message: `${claim.name} marked as reimbursed.` };
  } catch (e) {
    return fail(e);
  }
}

/** Draft invoices for the report's expenses marked to re-bill to a customer. */
export async function invoiceReportExpenses(id: string, appHref: string): Promise<ExpenseResult> {
  try {
    const cu = await requireUser();
    if (!objectAccess(cu, 'Invoice').create) return { ok: false, error: "You can't create invoices" };
    // eslint-disable-next-line no-restricted-syntax -- Approvers need no sharing: managesExpenses or reviewsClaim checks them.
    const claim = await rawRecord(cu.org.id, 'ExpenseClaim', id);
    if (!claim) return { ok: false, error: 'Report not found' };
    if (!(await reviewsClaim(cu, claim))) return { ok: false, error: "You can't invoice this report's expenses." };
    const r = await draftInvoiceFrom(cu, 'ExpenseClaim', id, claim.data);
    if (!r.ok) return { ok: false, error: r.reason };
    revalidatePath(`${appHref}/expenses`);
    return { ok: true, message: `Draft invoice ${r.name} created with ${r.lines} line${r.lines === 1 ? '' : 's'}.`, href: `${appHref}/Invoice/${r.id}` };
  } catch (e) {
    return fail(e);
  }
}

/** The reviewer may not have edit access to someone else's report; the change is made as the workspace admin. */
async function asReviewer(cu: CU) {
  return (await adminContext(cu.org.id)) ?? cu;
}

'use server';

/**
 * Purchase actions from record pages: invite vendors to a call for tenders and choose the winning
 * offer, draft a vendor bill from a purchase order, and score vendors now.
 */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { notFor } from '@/lib/data/record-guard';
import { RecordError } from '@/lib/data/records';
import { isId, str } from '@/lib/finance/system';
import type { ActionResult } from '@/lib/sales/actions';
import { billFromPo, chooseBid, inviteVendors, scoreVendors } from './purchase';

const APP = /^\/app\/[A-Za-z0-9_-]+$/;

async function run(appHref: string, fn: () => Promise<{ ok: true; message: string; id?: string } | { ok: false; error: string }>, href?: (id: string) => string): Promise<ActionResult> {
  try {
    const r = await fn();
    if (!r.ok) return r;
    revalidatePath(appHref, 'layout');
    return r.id && href ? { ok: true, message: r.message, href: href(r.id) } : { ok: true, message: r.message };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    throw e;
  }
}

/** Vendors ticked in the form come as { vendors: { <id>: 'yes' } }. */
export async function inviteTenderVendors(appHref: string, tenderId: string, input: { vendors?: Record<string, string> }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(tenderId) || !objectAccess(cu, 'PurchaseOrder').create) return { ok: false, error: "You can't create purchase orders" };
  const no = await notFor(cu, 'read', ['PurchaseTender', tenderId]);
  if (no) return no;
  const ids = Object.entries(input?.vendors ?? {})
    .filter(([k, v]) => isId(k) && v === 'yes')
    .map(([k]) => k);
  if (!ids.length) return { ok: false, error: 'Tick at least one vendor' };
  return run(appHref, () => inviteVendors(cu, tenderId, ids));
}

export async function chooseTenderBid(appHref: string, tenderId: string, poId: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(tenderId) || !isId(poId) || !objectAccess(cu, 'PurchaseOrder').edit) return { ok: false, error: "You can't change purchase orders" };
  const no = (await notFor(cu, 'read', ['PurchaseTender', tenderId])) ?? (await notFor(cu, 'edit', ['PurchaseOrder', poId]));
  if (no) return no;
  return run(appHref, () => chooseBid(cu, tenderId, poId), (id) => `${appHref}/PurchaseOrder/${id}`);
}

export async function billPurchaseOrder(appHref: string, poId: string, input: { vendorInvoiceNo?: string; billDate?: string }): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !isId(poId) || !objectAccess(cu, 'VendorBill').create) return { ok: false, error: "You can't create vendor bills" };
  const no = await notFor(cu, 'read', ['PurchaseOrder', poId]);
  if (no) return no;
  return run(appHref, () => billFromPo(cu, poId, { vendorInvoiceNo: str(input?.vendorInvoiceNo), billDate: str(input?.billDate) }), (id) => `${appHref}/VendorBill/${id}`);
}

export async function rescoreVendors(appHref: string): Promise<ActionResult> {
  const cu = await requireUser();
  if (!APP.test(appHref) || !objectAccess(cu, 'Vendor').edit) return { ok: false, error: "You can't change vendors" };
  return run(appHref, async () => {
    const n = await scoreVendors(cu.org.id);
    return { ok: true, message: `${n} vendor${n === 1 ? '' : 's'} scored` };
  });
}

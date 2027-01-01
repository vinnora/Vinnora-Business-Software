/**
 * Order fulfilment: units of sale, kits, partial dispatch from a warehouse (stock movements per line,
 * kits as their components), the dispatched quantity on each order line worked out again from the
 * movements, intercompany order mirroring and gift cards issued when a gift card invoice is paid.
 * Server-only.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { after } from 'next/server';
import { withLock } from '@/lib/db/lock';
import { records } from '@/lib/db/schema';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';

type Values = Record<string, unknown>;

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ------------------------------------------------------------------ */
/* Units of sale                                                       */
/* ------------------------------------------------------------------ */

/** Base units in one line unit, and the unit's own price if it has one. */
export async function unitInfo(orgId: string, product: RawRecord, unit: unknown): Promise<{ per: number; price: number | null }> {
  if (blank(unit) || unit === product.data.unit) return { per: 1, price: null };
  const [u] = await rawRecords(orgId, 'ProductUnit', sql`${records.data}->>'product' = ${product.id} and ${records.data}->>'unit' = ${str(unit)}`, 1);
  if (u && num(u.data.unitsPer) > 0) return { per: num(u.data.unitsPer), price: blank(u.data.unitPrice) ? null : num(u.data.unitPrice) };
  if (unit === product.data.packUnit && num(product.data.unitsPerPack) > 0) return { per: num(product.data.unitsPerPack), price: null };
  return { per: 1, price: null };
}

/* ------------------------------------------------------------------ */
/* Kits                                                                */
/* ------------------------------------------------------------------ */

/** A product sold as a kit: its active "Kit / Assembly" bill of materials, components per one kit. */
export async function kitOf(orgId: string, productId: unknown): Promise<{ component: string; perKit: number }[] | null> {
  if (!isId(productId)) return null;
  const [bom] = (await rawRecords(orgId, 'BillOfMaterials', sql`${records.data}->>'product' = ${productId} and ${records.data}->>'bomType' = 'Kit / Assembly'`, 5)).filter((b) => b.data.isActive !== false);
  if (!bom) return null;
  const batch = num(bom.data.batchQty) || 1;
  const parts = (await rawRecords(orgId, 'BomLine', sql`${records.data}->>'bom' = ${bom.id}`, 200)).filter((l) => isId(l.data.component) && num(l.data.quantity) > 0);
  return parts.length ? parts.map((l) => ({ component: l.data.component as string, perKit: num(l.data.quantity) / batch })) : null;
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

const OPEN_FOR_DISPATCH = ['Confirmed', 'In Production', 'Ready to Dispatch', 'Partially Dispatched'];
const FOLLOWS_DISPATCH = [...OPEN_FOR_DISPATCH, 'Dispatched'];

const orderLines = async (orgId: string, orderId: string) =>
  (await rawRecords(orgId, 'SalesOrderLine', sql`${records.data}->>'salesOrder' = ${orderId}`, 1000)).sort((a, b) => a.name.localeCompare(b.name));

/**
 * Dispatched quantity of each order line from its Done deliveries (less customer returns). Movements
 * made by Dispatch carry the line number; others count for lines of the same product. A kit counts as
 * dispatched once all its components are. The order moves to Partially Dispatched or Dispatched.
 */
export async function recountDispatched(cu: CU, orderId: string) {
  const orgId = cu.org.id;
  const order = await rawRecord(orgId, 'SalesOrder', orderId);
  if (!order) return;
  const lines = await orderLines(orgId, orderId);
  const moves = (await rawRecords(orgId, 'StockMove', sql`${records.data}->>'salesOrder' = ${orderId} and ${records.data}->>'status' = 'Done'`, 5000)).filter(
    (m) => m.data.moveType === 'Delivery' || m.data.moveType === 'Customer Return',
  );
  const lineNames = new Set(lines.map((l) => l.name));
  const tagged = new Map<string, Map<string, number>>(); // line name → product → base qty
  const pool = new Map<string, number>(); // product → base qty not tied to a line
  for (const m of moves) {
    const q = (m.data.moveType === 'Customer Return' ? -1 : 1) * Math.abs(num(m.data.quantity));
    const product = str(m.data.product);
    const ref = str(m.data.reference);
    if (lineNames.has(ref)) {
      const t = tagged.get(ref) ?? new Map<string, number>();
      t.set(product, (t.get(product) ?? 0) + q);
      tagged.set(ref, t);
    } else pool.set(product, (pool.get(product) ?? 0) + q);
  }
  let all = lines.length > 0;
  let some = false;
  for (const l of lines) {
    const product = isId(l.data.product) ? await rawRecord(orgId, 'Product', l.data.product) : null;
    if (!product) continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    const orderedBase = num(l.data.quantity) * per;
    const mine = tagged.get(l.name) ?? new Map<string, number>();
    const kit = await kitOf(orgId, product.id);
    let base: number;
    if (kit) {
      base = Math.min(...kit.map((k) => Math.floor(((mine.get(k.component) ?? 0) + 1e-9) / k.perKit)));
    } else {
      base = mine.get(product.id) ?? 0;
      const free = Math.max(0, pool.get(product.id) ?? 0);
      const take = Math.min(free, Math.max(0, orderedBase - base));
      if (take > 0) pool.set(product.id, free - take);
      base += take;
    }
    const dispatched = round3(Math.max(0, base) / per);
    if (num(l.data.dispatchedQty) !== dispatched) await patchData(orgId, l.id, { dispatchedQty: dispatched });
    if (dispatched > 0) some = true;
    if (dispatched + 1e-9 < num(l.data.quantity)) all = false;
  }
  const status = all && some ? 'Dispatched' : some ? 'Partially Dispatched' : null;
  if (status && status !== order.data.status && FOLLOWS_DISPATCH.includes(str(order.data.status))) {
    const { saveRecord } = await import('@/lib/data/records');
    try {
      await saveRecord(cu, 'SalesOrder', orderId, { status });
    } catch {
      // Whoever moved the stock may not be able to edit the order: the status still follows.
      await patchData(orgId, orderId, { status });
    }
  }
}

export interface DispatchInput {
  warehouse: string;
  quantities: Record<string, number>;
  trackingNumber?: string;
  packages?: number;
  pickBatch?: string;
}

/** Dispatches what was entered for each line (all or part of what is left) from a warehouse. Kits go out as their components. */
export async function dispatchOrder(cu: CU, orderId: string, input: DispatchInput): Promise<{ ok: true; moves: number } | { ok: false; error: string }> {
  // One at a time, so the same line is never dispatched twice.
  return withLock(`dispatch:${cu.org.id}:${orderId}`, () => dispatchNow(cu, orderId, input));
}

async function dispatchNow(cu: CU, orderId: string, input: DispatchInput): Promise<{ ok: true; moves: number } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const { getRecord, saveRecord } = await import('@/lib/data/records');
  const { record: order } = await getRecord(cu, 'SalesOrder', orderId);
  if (!OPEN_FOR_DISPATCH.includes(str(order.values.status))) return { ok: false, error: `A ${str(order.values.status).toLowerCase() || 'draft'} order can't be dispatched; confirm it first` };
  const warehouse = await rawRecord(orgId, 'Warehouse', input.warehouse);
  if (!warehouse) return { ok: false, error: 'Choose the warehouse it goes from' };
  const lines = await orderLines(orgId, orderId);
  const picked = lines.map((l) => ({ l, q: num(input.quantities[l.id]) })).filter((x) => x.q > 0);
  if (!picked.length) return { ok: false, error: 'Enter a quantity to dispatch on at least one line' };
  const plan: Values[] = [];
  for (const { l, q } of picked) {
    const left = round3(num(l.data.quantity) - num(l.data.dispatchedQty));
    if (q > left + 1e-9) return { ok: false, error: `Only ${left} left to dispatch on line ${l.name}` };
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (!product) continue;
    if (product.data.productType === 'Service' || product.data.productType === 'Digital Product') continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    const kit = await kitOf(orgId, product.id);
    const parts = kit ?? [{ component: product.id, perKit: 1 }];
    for (const p of parts) {
      const comp = p.component === product.id ? product : await rawRecord(orgId, 'Product', p.component);
      plan.push({
        product: p.component,
        warehouse: warehouse.id,
        moveType: 'Delivery',
        quantity: round3(q * per * p.perKit),
        unit: comp?.data.unit || undefined,
        unitCost: comp?.data.costPrice || undefined,
        moveDate: isoDay(),
        status: 'Done',
        salesOrder: orderId,
        reference: l.name,
        pickBatch: isId(input.pickBatch) ? input.pickBatch : undefined,
      });
    }
  }
  const made: string[] = [];
  const { refuseShort, withStock } = await import('@/lib/inventory/stock');
  // All of it is there, or nothing leaves.
  const short = await withStock(orgId, plan.map((m) => m.product), async () => {
    const missing = await refuseShort(cu, plan.map((m) => ({ product: m.product, warehouse: m.warehouse, qty: num(m.quantity) })));
    if (missing) return missing;
    for (const m of plan) made.push((await saveRecord(cu, 'StockMove', null, Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)), { skipDuplicateCheck: true })).id);
    return null;
  });
  if (short) return { ok: false, error: short };
  if (num(input.packages) > 0) {
    const { packDispatch } = await import('@/lib/inventory/operations');
    await packDispatch(cu, orderId, made, Math.round(num(input.packages)), warehouse.id);
  }
  const patch: Values = {};
  if (!blank(input.trackingNumber)) patch.trackingNumber = str(input.trackingNumber).slice(0, 100);
  if (num(input.packages) > 0) patch.packages = Math.round(num(input.packages));
  if (order.values.warehouse !== warehouse.id) patch.warehouse = warehouse.id;
  if (Object.keys(patch).length) await saveRecord(cu, 'SalesOrder', orderId, patch);
  await recountDispatched(cu, orderId);
  return { ok: true, moves: plan.length };
}

/* ------------------------------------------------------------------ */
/* Intercompany orders                                                 */
/* ------------------------------------------------------------------ */

const LINE_FIELDS = ['product', 'description', 'quantity', 'unit', 'unitPrice', 'discount', 'gstRate', 'hsnCode'];

async function copyLines(cu: CU, fromApi: string, fromField: string, fromId: string, toApi: string, toField: string, toId: string) {
  const { saveRecord } = await import('@/lib/data/records');
  const lines = (await rawRecords(cu.org.id, fromApi, sql`${records.data}->>${fromField} = ${fromId}`, 1000)).sort((a, b) => a.name.localeCompare(b.name));
  for (const l of lines) {
    if (l.data.isOptional === true) continue;
    const data: Values = { [toField]: toId };
    for (const k of LINE_FIELDS) if (!blank(l.data[k])) data[k] = l.data[k];
    await saveRecord(cu, toApi, null, data, { quiet: true, skipDuplicateCheck: true });
  }
}

const groupCompany = async (orgId: string, field: 'asCustomer' | 'asVendor', id: unknown) =>
  isId(id) ? ((await rawRecords(orgId, 'Company', sql`${records.data}->>${field} = ${id}`, 1))[0] ?? null) : null;

/** A note for the order's owner when a mirror could not be made. */
async function mirrorNote(cu: CU, object: string, id: string, owner: unknown, text: string) {
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(cu, 'FollowUp', null, { name: text.slice(0, 255), type: 'To-do', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: object, relatedId: id, ownerId: isId(owner) ? owner : undefined }, { quiet: true, skipDuplicateCheck: true });
}

/**
 * A purchase order sent to a group company becomes that company's sales order (the other way round,
 * sales order → purchase order, is done by the finance rules). The buying company is the order's own,
 * else the group's top company.
 */
export async function mirrorPurchaseOrder(cu0: CU, poId: string, po: Values) {
  const orgId = cu0.org.id;
  if (isId(po.intercompanyOrder)) return;
  const seller = await groupCompany(orgId, 'asVendor', po.vendor);
  if (!seller || seller.data.mirrorDocuments === false) return;
  const cu = (await adminContext(orgId)) ?? cu0;
  const buyer = isId(po.company)
    ? await rawRecord(orgId, 'Company', po.company)
    : ((await rawRecords(orgId, 'Company', sql`coalesce(${records.data}->>'parentCompany', '') = ''`, 5)).find((c) => c.id !== seller.id) ?? null);
  if (buyer?.id === seller.id) return;
  if (!buyer || !isId(buyer.data.asCustomer)) {
    await mirrorNote(cu, 'PurchaseOrder', poId, po.ownerId, `Intercompany order not mirrored: pick the buying company (with its customer record) on ${str(po.name)}`);
    return;
  }
  const { saveRecord } = await import('@/lib/data/records');
  const { id } = await saveRecord(cu, 'SalesOrder', null, { customer: buyer.data.asCustomer, company: seller.id, orderDate: str(po.orderDate) || isoDay(), status: 'Draft', customerPoNumber: str(po.name) || undefined, notes: `Mirrors purchase order ${str(po.name)} of ${buyer.name}.` }, { skipDuplicateCheck: true });
  await copyLines(cu, 'PurchaseOrderLine', 'purchaseOrder', poId, 'SalesOrderLine', 'salesOrder', id);
  await patchData(orgId, id, { intercompanyOrder: poId });
  await patchData(orgId, poId, { intercompanyOrder: id });
  try {
    await saveRecord(cu, 'SalesOrder', id, { status: 'Confirmed' });
  } catch {
    // Left as a draft (e.g. a blocked customer); it is still linked.
  }
}

/* ------------------------------------------------------------------ */
/* Gift cards sold                                                     */
/* ------------------------------------------------------------------ */

export const cardCode = (prefix = 'GC') => {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = randomBytes(12);
  const s = Array.from(b, (x) => a[x % a.length]).join('');
  return `${prefix}-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
};

/** Once an invoice with gift card products is paid: one card per unit bought, emailed to the customer. */
export async function issueGiftCards(cu0: CU, invoiceId: string) {
  const orgId = cu0.org.id;
  const inv = await rawRecord(orgId, 'Invoice', invoiceId);
  if (!inv || !isId(inv.data.customer)) return;
  if ((await rawRecords(orgId, 'GiftCard', sql`${records.data}->>'invoice' = ${invoiceId}`, 1)).length) return;
  const lines = await rawRecords(orgId, 'InvoiceLine', sql`${records.data}->>'invoice' = ${invoiceId}`, 500);
  const cu = (await adminContext(orgId)) ?? cu0;
  const { saveRecord } = await import('@/lib/data/records');
  const issued: { code: string; value: number; expires: string | null }[] = [];
  for (const l of lines) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (product?.data.productType !== 'Gift Card') continue;
    const value = round2(num(l.data.unitPrice) * (1 - num(l.data.discount) / 100));
    if (value <= 0) continue;
    const months = num(product.data.giftCardMonths);
    let expires: string | null = null;
    if (months > 0) {
      const d = new Date(`${isoDay()}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + months);
      expires = d.toISOString().slice(0, 10);
    }
    for (let i = 0; i < Math.min(100, Math.floor(num(l.data.quantity))); i++) {
      const code = cardCode();
      await saveRecord(cu, 'GiftCard', null, { code, kind: 'Gift Card', initialValue: value, status: 'Active', expiresOn: expires ?? undefined, invoice: invoiceId }, { quiet: true, skipDuplicateCheck: true });
      issued.push({ code, value, expires });
    }
  }
  if (!issued.length) return;
  const { documentEmail } = await import('./rules');
  const to = await documentEmail(orgId, inv.data);
  const { formatDateIN, formatINR } = await import('@/lib/india');
  const text = `Thank you for your purchase (invoice ${inv.name}). Your gift card${issued.length === 1 ? '' : 's'}:\n\n${issued
    .map((c) => `${c.code}: ${formatINR(c.value)}${c.expires ? `, valid until ${formatDateIN(c.expires)}` : ''}`)
    .join('\n')}\n\nQuote the code when you pay to use it.\n\n${cu.org.name}`;
  await saveRecord(
    cu,
    'FollowUp',
    null,
    { name: `Gift cards issued: ${issued.length}`, type: 'Email', status: 'Completed', dueDate: isoDay(), relatedObject: 'Invoice', relatedId: invoiceId, comments: `${to ? `To ${to}` : 'No email address on file'}\n\n${text}`.slice(0, 5000) },
    { quiet: true, skipDuplicateCheck: true },
  );
  if (to) {
    const { sendEmail } = await import('@/lib/automation/senders');
    after(() => sendEmail({ fromName: cu.org.name, to: [to], subject: `Your gift card${issued.length === 1 ? '' : 's'} from ${cu.org.name}`, text }).then((r) => r.status === 'failed' && console.error('[gift card email]', r.message)));
  }
}
